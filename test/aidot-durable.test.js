import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { creerAiDot } from '../server/prive/sources/aidot.js';
import { creerSondesEcheances } from '../server/prive/sources/echeances.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerAcces } from '../server/prive/acces.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerCentreNotifications, presenterNotifications } from '../server/supervision/centre-notifications.js';

const compte = { AIDOT_USERNAME: 'compte-fictif', AIDOT_PASSWORD: 'mot-de-passe-fictif', AIDOT_REGION: 'eu' };
const lampe = { id: 'test-lampe', type: 'light', name: 'Lampe', aesKey: ['cle-locale-test!'], password: 'mdp-lampe-test' };

function scenario(t) {
  const dossier = mkdtempSync(join(process.cwd(), '.aidot-test-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const appels = [], tcp = [];
  let heure = 1_800_000_000_000;
  const contexte = { panne: false, reponses: {}, enCours: 0, maximum: 0, local: true };
  const appelerHttp = async (url, options) => {
    contexte.enCours++;
    contexte.maximum = Math.max(contexte.maximum, contexte.enCours);
    try {
      await Promise.resolve();
      const chemin = url.pathname.split('/').at(-1);
      appels.push({ chemin, corps: options.body && JSON.parse(options.body), jeton: options.headers.Token });
      if (contexte.panne) throw new Error('Erreur confidentielle fictive');
      const defauts = {
        loginWithFreeVerification: { id: 'utilisateur-test', accessToken: 'acces-test', refreshToken: 'renouvellement-initial' },
        refreshToken: { accessToken: 'acces-tourne', refreshToken: 'renouvellement-tourne' },
        houses: [{ id: 'maison-test' }],
        devices: [lampe],
      };
      const [donnees, statut = 200] = contexte.reponses[chemin]?.shift() ?? [defauts[chemin]];
      return Response.json(donnees, { status: statut });
    } finally { contexte.enCours--; }
  };
  function pilote(coffre = creerCoffre({ dossier, env: {} }), env = compte) {
    const environnement = new Proxy(env, { get: (cible, cle) =>
      (typeof cle === 'string' ? coffre.lire(cle) : undefined) ?? cible[cle] });
    return creerAiDot(environnement, {
      appelerHttp, maintenant: () => heure,
      decouvrirUdp: async () => new Map([[lampe.id, '192.168.1.45']]),
      echangeTcp: async (ip, device, uid, action) => {
        tcp.push({ ip, device, uid, action });
        if (!contexte.local) throw new Error('Lampe absente');
        return { OnOff: 1 };
      },
    });
  }
  const notifications = () => {
    const db = new DatabaseSync(join(dossier, 'supervision.sqlite'));
    try { return presenterNotifications(creerCentreNotifications(db).lire(heure), {}, heure); }
    finally { db.close(); }
  };
  return { dossier, pilote, appelerHttp, appels, tcp, contexte, notifications, avancer: (ms) => { heure += ms; } };
}

test('AiDot conserve le terminal et reprend le dernier jeton tourné après redémarrage', async (t) => {
  const s = scenario(t);
  let p = s.pilote();
  await p.verifierAcces();
  const terminal = s.appels[0].corps.terminalId;
  assert.match(terminal, /^[a-f0-9]{32}$/);
  p = s.pilote();
  await p.verifierAcces();
  assert.equal(s.appels.at(-2).corps.refreshToken, 'renouvellement-initial');
  p = s.pilote();
  s.contexte.reponses.refreshToken = [[{ code: 21025 }, 400]];
  await p.verifierAcces();
  assert.equal(s.appels.at(-3).corps.refreshToken, 'renouvellement-tourne');
  assert.equal(s.appels.at(-2).corps.terminalId, terminal);
  const chiffre = readFileSync(join(s.dossier, 'coffre.json'), 'utf8');
  for (const valeur of [terminal, 'renouvellement-tourne', 'renouvellement-initial']) assert.ok(!chiffre.includes(valeur));
});

test('21026 renouvelle et rejoue la requête une seule fois, même si le rejeu échoue', async (t) => {
  const s = scenario(t);
  s.contexte.reponses.houses = [[{ code: '21026' }, 401], [{ code: 21026 }]];
  await assert.rejects(s.pilote().verifierAcces());
  assert.deepEqual(s.appels.map((a) => a.chemin), ['loginWithFreeVerification', 'houses', 'refreshToken', 'houses']);
  assert.equal(s.appels.at(-1).jeton, 'acces-tourne');
});

for (const code of [21025, 21027, 21041]) {
  test(`${code} déclenche une reconnexion puis un seul rejeu`, async (t) => {
    const s = scenario(t);
    s.contexte.reponses.houses = [[{ code }, code === 21041 ? 200 : 401]];
    await s.pilote().verifierAcces();
    assert.deepEqual(s.appels.map((a) => a.chemin), ['loginWithFreeVerification', 'houses', 'loginWithFreeVerification', 'houses']);
  });
}

test('le refus du mot de passe bloque les tentatives après redémarrage et produit une seule alerte', async (t) => {
  const s = scenario(t);
  s.contexte.reponses.loginWithFreeVerification = [[{ code: 560080 }, 400]];
  await assert.rejects(s.pilote().verifierAcces());
  s.avancer(7_200_000);
  await assert.rejects(s.pilote().verifierAcces());
  assert.equal(s.appels.length, 1);
  assert.deepEqual(s.notifications().map((n) => n.titre), ['Mot de passe AiDot refusé']);
  await s.pilote(undefined, { ...compte, AIDOT_PASSWORD: 'mot-de-passe-corrige' }).verifierAcces();
});

test('les pilotes et sondes partagent une authentification et un plafond de trois tentatives par heure', async (t) => {
  const s = scenario(t);
  const coffre = creerCoffre({ dossier: s.dossier, env: {} });
  const pilotes = [s.pilote(coffre), s.pilote(coffre)];
  await Promise.all(pilotes.map((p) => p.verifierAcces()));
  assert.equal(s.contexte.maximum, 1);
  assert.equal(s.appels.filter((a) => a.chemin === 'loginWithFreeVerification').length, 1);
  s.contexte.reponses.loginWithFreeVerification = [[{ code: 21025 }, 400], [{ code: 21025 }, 400]];
  s.contexte.reponses.houses = [[{ code: 21025 }, 401]];
  await assert.rejects(pilotes[0].verifierAcces());
  await assert.rejects(pilotes[1].verifierAcces());
  assert.equal(s.appels.filter((a) => a.chemin === 'loginWithFreeVerification').length, 2);
  s.avancer(60_000);
  await assert.rejects(s.pilote().verifierAcces());
  s.avancer(120_000);
  await assert.rejects(s.pilote().verifierAcces());
  assert.equal(s.appels.filter((a) => a.chemin === 'loginWithFreeVerification').length, 3);
  s.avancer(3_600_000);
  await s.pilote().verifierAcces();
});

test('l’état et les commandes LAN survivent au redémarrage pendant une panne cloud', async (t) => {
  const s = scenario(t);
  await s.pilote().lampes();
  const chiffre = readFileSync(join(s.dossier, 'coffre.json'), 'utf8');
  for (const valeur of [...lampe.aesKey, lampe.password, '192.168.1.45']) assert.ok(!chiffre.includes(valeur));
  s.contexte.panne = true;
  const p = s.pilote();
  await assert.rejects(p.verifierAcces());
  const [l] = await p.lampes();
  assert.equal(l.etat, 'on');
  assert.equal(l.sourceEtat, 'local');
  await p.commander(`aidot:${lampe.id}`, 'eteindre');
  assert.equal(s.tcp.at(-1).ip, '192.168.1.45');
  assert.deepEqual(s.tcp.at(-1).action.attr, { OnOff: 0 });
  assert.ok(s.notifications().some((n) => n.titre === 'Cloud indisponible : mode local' && !n.banniere));
  s.contexte.local = false;
  assert.equal((await p.lampes())[0].etat, 'indisponible');
});

test('le parcours privé et la sonde d’échéances partagent le coffre et la même connexion', async (t) => {
  const s = scenario(t);
  const env = { AIDOT_REGION: 'eu', AIDOT_COUNTRY: 'FR', HOME_ASSISTANT_DESACTIVE: '1' };
  const coffre = creerCoffre({ dossier: s.dossier, env });
  const acces = creerAcces({ coffre, env });
  acces.ecrire('aidot', { utilisateur: compte.AIDOT_USERNAME, motdepasse: compte.AIDOT_PASSWORD });
  const privees = creerSourcesPrivees({ env, coffre, appelerHttp: s.appelerHttp });
  const envSondes = new Proxy(env, { get: (cible, cle) =>
    (typeof cle === 'string' ? coffre.lire(cle) : undefined) ?? cible[cle] });
  const sondes = creerSondesEcheances({ env: envSondes, privees, coffre, appeler: s.appelerHttp });
  const version = coffre.version();
  const [inventaire, accesSonde] = await Promise.all([privees.lire('aidot-inventaire'), sondes().aidot()]);
  assert.deepEqual(accesSonde, { ok: true });
  assert.deepEqual(inventaire, [{ id: lampe.id, nom: 'Lampe', produit: '', adresseRenseignee: false, piece: '' }]);
  assert.equal(s.appels.filter((a) => a.chemin === 'loginWithFreeVerification').length, 1);
  assert.equal(coffre.version(), version);
  assert.deepEqual(coffre.noms().sort(), ['AIDOT_PASSWORD', 'AIDOT_USERNAME']);
  assert.ok(acces.etat().aidot.every((champ) => champ.secret && !Object.hasOwn(champ, 'valeur')));
});

test('le cache LAN reste lié au compte et ne conserve aucun état cloud allumé', async (t) => {
  const s = scenario(t);
  s.contexte.reponses.devices = [[[{
    ...lampe, online: true, attr: { OnOff: 1, lastUpdate: 1_800_000_000_000 },
  }]]];
  assert.equal((await s.pilote().lampes())[0].etat, 'on');
  s.contexte.panne = true;
  s.contexte.local = false;
  const [relue] = await s.pilote().lampes();
  assert.equal(relue.etat, 'indisponible');
  const avant = s.tcp.length;
  await assert.rejects(s.pilote(undefined, { ...compte, AIDOT_USERNAME: 'autre-compte' }).lampes());
  assert.equal(s.tcp.length, avant);
});
