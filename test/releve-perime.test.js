import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cacheSource } from '../server/sources/commun.js';
import { avecReleves, entetesReleve } from '../server/releve.js';
import { installerDom } from './dom-minimal.mjs';
import { RELEVE, lireEnteteReleve, sansDonnees } from '../web/public/dom.js';
import { dureeDepuis, etatReleve, infoReleveDepuisDate, qualifierReleve, texteReleve } from '../web/public/releve.js';
import { creerOrdonnanceur } from '../web/public/rafraichissement.js';

// Relevés périmés (#493, suite de #496) : âge et échec de collecte remontent jusqu'au widget,
// qui n'affiche jamais un état « ok » périmé. Données et délais fictifs.

test('la date métier produit un âge sans dépendre des en-têtes HTTP', () => {
  const maintenant = Date.parse('2026-12-03T12:05:00Z');
  assert.deepEqual(infoReleveDepuisDate(maintenant - 60_000, 300_000, maintenant),
    { age: 60_000, recu: maintenant, cycle: 300_000, etat: 'frais' });
  assert.deepEqual(infoReleveDepuisDate('2026-12-03T12:04:00Z', 300_000, maintenant),
    { age: 60_000, recu: maintenant, cycle: 300_000, etat: 'frais' });
  assert.equal(infoReleveDepuisDate(maintenant - 11 * 60_000, 300_000, maintenant).etat, 'perime');
  assert.equal(infoReleveDepuisDate(maintenant - 60_000, 300_000, maintenant,
    { age: 12 * 60_000, cycle: 300_000, etat: 'echec', echec: true, recu: maintenant }).etat, 'echec',
  'une collecte en échec n’est pas écrasée par une date métier récente');
  assert.equal(infoReleveDepuisDate(maintenant - 60_000, 300_000, maintenant,
    { age: 12 * 60_000, cycle: 300_000, etat: 'perime', recu: maintenant }).etat, 'perime',
  'un état de fraîcheur explicite de la source est conservé');
  assert.deepEqual(infoReleveDepuisDate(null, 300_000, maintenant), { etat: 'inconnu' });
});

test('hors requête, une source servie ne produit aucun en-tête', async () => {
  const lire = cacheSource(async () => ({ etat: 'ok' }), null, { duree: 1_000 });
  await lire();
  assert.deepEqual(entetesReleve(), {});
});

test('chaque requête reçoit l’âge et le cycle du relevé le plus en retard, et l’échec de collecte', async () => {
  let t = 0, panne = false;
  const horloge = () => t;
  const lente = cacheSource(async () => { if (panne) throw new Error('hors ligne'); return { etat: 'ok' }; }, null,
    { duree: 10_000, horloge });
  const rapide = cacheSource(async () => ({ n: 1 }), null, { duree: 60_000, horloge });
  await avecReleves(async () => { await lente(); await rapide(); });
  t = 25_000;
  await avecReleves(async () => {
    await rapide();
    await lente(); // Sert le relevé de t = 0 pendant le renouvellement.
    assert.deepEqual(entetesReleve(), { 'X-Releve-Age': '25', 'X-Releve-Cycle': '10', 'X-Releve-Actualisation': '1' });
  });
  await new Promise((r) => setImmediate(r));
  panne = true;
  t = 40_000;
  await avecReleves(async () => {
    await lente(); // Relevé de t = 25 s servi, collecte lancée.
    await lente.attendre();
    await lente(); // La collecte a échoué : le dernier relevé reste servi, l'échec est signalé tout de suite.
    assert.equal(entetesReleve()['X-Releve-Echec'], '1');
  });
});

test('la route d’un widget transmet l’état du relevé au navigateur', async (t) => {
  const { creerApplication } = await import('../server/index.js');
  const dossier = await mkdtemp(join(tmpdir(), 'portail-releve-'));
  let instant = 0, panne = false;
  const disques = cacheSource(async () => {
    if (panne) throw new Error('hors ligne');
    return { demo: false, nom: 'Serveur', baies: [{ numero: 1, etat: 'ok' }] };
  }, null, { duree: 30_000, horloge: () => instant });
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', journal() {},
    sources: { lire: () => disques() } });
  await new Promise((r) => app.publique.listen(0, '127.0.0.1', r));
  t.after(async () => {
    app.publique.closeAllConnections();
    await new Promise((r) => app.publique.close(r));
    await app.arreterModules?.();
    await rm(dossier, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + app.publique.address().port + '/api/widget/disques/nexus';
  let r = await fetch(url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-releve-age'), '0');
  assert.equal(r.headers.get('x-releve-echec'), null);
  instant = 100_000;
  panne = true;
  r = await fetch(url); // Sert le relevé de 100 s pendant la collecte (qui échouera).
  assert.equal(r.headers.get('x-releve-age'), '100');
  await disques.attendre();
  r = await fetch(url);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-releve-echec'), '1');
  const info = lireEnteteReleve(r.headers, 0);
  assert.deepEqual(info, { age: 100_000, cycle: 30_000, echec: true, recu: 0 });
  assert.equal((await r.json()).baies[0].etat, 'ok', 'le serveur ne modifie pas la donnée ; le navigateur la qualifie');
});

test('les widgets privés signalent les collectes en cours sans compter la réponse comme une panne', async (t) => {
  const { creerApplication } = await import('../server/index.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-widget-preparation-'));
  const nomInterne = 'secret-fictif-service-de-test';
  const journaux = [];
  const preparer = async () => { throw Object.assign(new Error(nomInterne), { preparation: true, statut: 503 }); };
  const app = creerApplication({ role: 'prive', dossierDonnees: dossier, env: { SUPERVISION_ACTIVE: '0', IPORTAIL_LOG_DETAIL: '1' },
    sourcesPrivees: { lire: preparer }, journal: (ligne) => journaux.push(ligne) });
  t.after(async () => {
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await app.arreterModules();
    await rm(dossier, { recursive: true, force: true });
  });
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  const origine = `http://127.0.0.1:${app.admin.address().port}`;
  const headers = { cookie: app.auth.nomCookie + '=' + app.auth.creerSession().jeton };
  for (const chemin of ['service/tautulli', 'service/qbittorrent', 'serveur/synology/baies', 'conteneurs']) {
    const r = await fetch(origine + '/admin/api/prive/' + chemin, { headers });
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('x-source-preparation'), '1', chemin);
    assert.equal(r.headers.get('retry-after'), '5');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await r.text(), new RegExp(nomInterne));
  }
  assert.ok(journaux.some(ligne => /widget_lecture · tautulli · \d+ ms · collecte-en-cours/.test(ligne)));
  assert.ok(journaux.every(ligne => !ligne.includes(nomInterne)));
});

test('frais jusqu’à 2 cycles, « relevé de il y a X » au-delà, inconnu au-delà de 3, échec tout de suite', () => {
  const info = (age, echec = false) => ({ age, cycle: 30_000, echec, recu: 0 });
  assert.equal(etatReleve(null), 'frais');
  assert.equal(etatReleve(info(60_000)), 'frais');
  assert.equal(etatReleve(info(61_000)), 'perime');
  assert.equal(etatReleve(info(91_000)), 'inconnu');
  assert.equal(etatReleve(info(0, true)), 'echec');
  // Un navigateur réglé sur 60 s ne voit pas un relevé de 110 s comme périmé (2 cycles de 60 s).
  assert.equal(etatReleve(info(110_000), 60_000), 'frais');
  assert.equal(etatReleve(info(110_000), 0), 'inconnu');
});

test('un état « ok » périmé, inconnu ou en échec n’atteint jamais le widget', () => {
  const avec = (donnee, info) => Object.defineProperty(donnee, RELEVE, { value: info, configurable: true });
  const frais = qualifierReleve(avec({ etat: 'ok', v: 1 }, { age: 60_000, cycle: 30_000, echec: false, recu: 0 }));
  assert.equal(frais.etat, 'ok', 'jusqu’à 2 cycles, l’état « ok » est transmis');
  const perime = qualifierReleve(avec({ etat: 'ok', v: 1 }, { age: 70_000, cycle: 30_000, echec: false, recu: 0 }));
  assert.deepEqual({ ...perime }, { etat: 'perime', v: 1 }, 'entre 2 et 3 cycles : état « périmé », jamais « ok »');
  assert.equal(perime[RELEVE].etat, 'perime');
  const inconnu = qualifierReleve(avec({ etat: 'ok', v: 1 }, { age: 100_000, cycle: 30_000, echec: false, recu: 0 }));
  assert.deepEqual({ ...inconnu }, { etat: 'inconnu', v: 1 });
  assert.equal(inconnu[RELEVE].etat, 'inconnu');
  const echec = qualifierReleve(avec({ etat: 'ok' }, { age: 5_000, cycle: 30_000, echec: true, recu: 0 }));
  assert.equal(echec.etat, 'inconnu');
  const autre = qualifierReleve(avec({ etat: 'attention' }, { age: 5_000, cycle: 30_000, echec: true, recu: 0 }));
  assert.equal(autre.etat, 'attention', 'un état d’alerte reste affiché');
  assert.deepEqual(Object.keys(qualifierReleve({ etat: 'ok' })), ['etat'], 'sans en-tête, la donnée passe telle quelle');
});

test('la mention indique l’âge du relevé, vieilli jusqu’à l’affichage', () => {
  assert.equal(dureeDepuis(40_000), '40 s');
  assert.equal(dureeDepuis(185_000), '3 min');
  assert.equal(dureeDepuis(3 * 3_600_000), '3 h');
  const base = { age: 70_000, cycle: 30_000, recu: 1_000 };
  assert.equal(texteReleve({ ...base, etat: 'frais' }, 1_000), 'Dernier relevé il y a 1 min');
  assert.equal(texteReleve({ ...base, etat: 'frais' }, 121_000), 'Dernier relevé il y a 3 min');
  assert.equal(dureeDepuis(0), '0 s');
  assert.equal(dureeDepuis(300_000), '5 min');
  assert.equal(texteReleve({ ...base, age: 30 * 24 * 3_600_000, etat: 'echec' }, 0), 'Échec de collecte · Dernier relevé il y a 30 j');
  assert.equal(texteReleve(null), '');
  assert.equal(texteReleve({ ...base, etat: 'perime' }, 1_000), 'Relevé périmé · Dernier relevé il y a 1 min');
  assert.equal(texteReleve({ ...base, etat: 'inconnu' }, 121_000), 'État inconnu · Dernier relevé il y a 3 min');
  assert.equal(texteReleve({ ...base, etat: 'echec', age: 40_000 }, 1_000), 'Échec de collecte · Dernier relevé il y a 40 s');
  assert.equal(texteReleve({ ...base, etat: 'inconnu' }, 1_000), 'État inconnu · Dernier relevé il y a 1 min');
  assert.equal(texteReleve({ etat: 'echec' }), 'Indisponible');
});

test('l’ordonnanceur qualifie le relevé selon le rythme des widgets abonnés', async () => {
  let t = 0;
  const o = creerOrdonnanceur({ maintenant: () => t, reveiller() {}, minimum: () => 5_000 });
  o.regler(5);
  const donnee = () => Object.defineProperty({ etat: 'ok' }, RELEVE, { value: { age: 130_000, cycle: 30_000, echec: false, recu: 0 }, configurable: true });
  const recus = [];
  const abonne = o.abonner('/api/widget/x', async () => donnee(), async (lecture) => recus.push(await lecture));
  abonne.visible(true);
  await o.verifier();
  assert.equal(recus[0].etat, 'inconnu');
  o.regler(60);
  t = 1_000_000;
  await o.verifier();
  assert.equal(recus.at(-1)[RELEVE].etat, 'perime', 'cycle de 60 s : 130 s dépasse 2 cycles, pas 3');
});

test('première panne du widget : un statut unique, retiré dès la première lecture réussie', (t) => {
  const original = globalThis.document;
  installerDom();
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
  const messages = [], classes = new Set();
  const carte = {
    dataset: {}, classList: { add: c => classes.add(c), remove: c => classes.delete(c) },
    querySelector: () => messages[0],
    append(message) { messages.push(message); message.remove = () => messages.shift(); },
  };
  sansDonnees(carte, true);
  sansDonnees(carte, true);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].getAttribute('role'), 'status');
  assert.equal(messages[0].textContent, 'Indisponible');
  assert.ok(classes.has('sans-donnees'));
  sansDonnees(carte, false);
  assert.equal(messages.length, 0);
  sansDonnees(carte, true);
  assert.equal(messages.length, 0, 'la dernière mesure reste visible');
  assert.equal(classes.has('sans-donnees'), false);
});
