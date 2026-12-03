import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import { creerApplication } from './serveur-fixture.mjs';
import { creerAcces } from '../server/prive/acces.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerXboxNatif } from '../server/prive/sources/xbox-native.js';

const CLE = 'XBOX_LIAISON_REFRESH_TOKEN';
const INITIAL = 'jeton-liaison-initial-fictif';
const ROTATION = 'jeton-liaison-tourne-fictif';
const ACCES = 'jeton-acces-fictif';
const XBL = 'jeton-live-fictif';
const XSTS = 'jeton-xsts-fictif';
const ADRESSE = 'https://account-link.nabucasa.com/refresh_token/xbox';

function dossierEssai(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'xbox-liaison-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  return dossier;
}

function reponseLiaison(refresh_token = ROTATION, expires_in = 3600) {
  return Response.json({ access_token: ACCES, expires_in, refresh_token, scope: 'XboxLive.signin', token_type: 'Bearer' });
}

function xboxLive(u, options, titre = 'Jeu de démonstration') {
  switch (u.hostname) {
    case 'user.auth.xboxlive.com':
      assert.equal(JSON.parse(options.body).Properties.RpsTicket, 'd=' + ACCES);
      return Response.json({ Token: XBL });
    case 'xsts.auth.xboxlive.com':
      assert.deepEqual(JSON.parse(options.body).Properties.UserTokens, [XBL]);
      return Response.json({ Token: XSTS, DisplayClaims: { xui: [{ uhs: '123' }] } });
    case 'profile.xboxlive.com':
      assert.equal(options.headers.Authorization, 'XBL3.0 x=123;' + XSTS);
      return Response.json({ profileUsers: [{ id: '42', settings: [{ id: 'Gamerscore', value: '201' }] }] });
    case 'userpresence.xboxlive.com':
      return Response.json({ state: 'Online', devices: [{ titles: [{ name: titre, state: 'Active', placement: 'Full' }] }] });
    case 'social.xboxlive.com': return Response.json({ targetFriendCount: 3 });
    case 'peoplehub.xboxlive.com': return Response.json({ people: [] });
    default: assert.fail(u.href);
  }
}

function verifierRequeteLiaison(u, options, jeton) {
  assert.equal(u.href, ADRESSE);
  assert.equal(options.method, 'POST');
  assert.deepEqual(options.headers, { 'Content-Type': 'application/json' });
  assert.deepEqual(JSON.parse(options.body), { refresh_token: jeton });
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
}

function verifierErreur(e) {
  assert.equal(e.statut, 503);
  assert.equal(e.message, 'Session Xbox indisponible');
  assert.equal(e.cause, undefined);
  assert.doesNotMatch(e.stack, new RegExp(INITIAL + '|' + ACCES + '|' + ROTATION));
  return true;
}

test('la liaison alimente les widgets sans Home Assistant et chiffre le jeton renouvelé', async (t) => {
  const dossier = dossierEssai(t);
  const coffre = creerCoffre({ dossier, env: {} });
  const journaux = [];
  let renouvellements = 0;
  const sources = creerSourcesPrivees({
    env: { HOME_ASSISTANT_DESACTIVE: '1', [CLE]: INITIAL }, coffre,
    journal: (message) => journaux.push(message),
    appelerHttp: async (u, options) => {
      if (u.href !== ADRESSE) return xboxLive(u, options);
      renouvellements++;
      verifierRequeteLiaison(u, options, INITIAL);
      return reponseLiaison();
    },
  });
  const widget = await sources.lire('service', 'xbox');
  assert.equal(widget.demo, false);
  assert.ok(widget.valeurs.some(({ libelle, valeur }) => libelle === 'Gamerscore' && valeur === 201));
  assert.equal(creerCoffre({ dossier, env: {} }).lire(CLE), ROTATION);
  assert.ok(!readFileSync(join(dossier, 'coffre.json'), 'utf8').includes(ROTATION));
  assert.deepEqual(await sources.lire('service', 'xbox'), widget);
  assert.deepEqual(await sources.verifierAccesNatif('xbox'), { ok: true });
  assert.equal(renouvellements, 1, 'la rotation au coffre doit préserver le cache');
  assert.doesNotMatch(JSON.stringify({ widget, journaux }), new RegExp([INITIAL, ROTATION, ACCES, XBL, XSTS].join('|')));
});

test('le cache survit au renouvellement XSTS et expire à 60 secondes de la fin du jeton', async () => {
  const envoyes = [];
  let temps = 0;
  const lire = creerXboxNatif({ [CLE]: INITIAL }, null, async (u, options) => {
    if (u.href !== ADRESSE) return xboxLive(u, options);
    envoyes.push(JSON.parse(options.body).refresh_token);
    return reponseLiaison();
  }, () => temps);
  await Promise.all([lire(), lire()]);
  for (const instant of [20 * 60_000, 40 * 60_000, 59 * 60_000 - 1]) {
    temps = instant;
    await lire();
  }
  assert.deepEqual(envoyes, [INITIAL]);
  temps++;
  await lire();
  assert.deepEqual(envoyes, [INITIAL], 'la présence est encore en cache');
  temps += 60_000;
  await lire();
  assert.deepEqual(envoyes, [INITIAL, ROTATION]);
});

test('une modification manuelle pendant le renouvellement reste dans le coffre', async (t) => {
  const coffre = creerCoffre({ dossier: dossierEssai(t), env: {} });
  coffre.ecrire(CLE, INITIAL);
  const remplace = 'jeton-manuel-fictif';
  const envoyes = [];
  const sources = creerSourcesPrivees({ env: {}, coffre, appelerHttp: async (u, options) => {
    if (u.href !== ADRESSE) return xboxLive(u, options);
    envoyes.push(JSON.parse(options.body).refresh_token);
    if (envoyes.length === 1) coffre.ecrire(CLE, remplace);
    return reponseLiaison();
  } });
  await sources.verifierAccesNatif('xbox');
  assert.equal(coffre.lire(CLE), remplace);
  await sources.verifierAccesNatif('xbox');
  assert.deepEqual(envoyes, [INITIAL, remplace]);
});

test('un jeton long reste utilisable après rotation malgré un premier échec Xbox Live', async (t) => {
  const dossier = dossierEssai(t);
  const coffre = creerCoffre({ dossier, env: {} });
  coffre.ecrire(CLE, INITIAL);
  const jetonLong = ROTATION.repeat(200);
  let appelsXbox = 0, renouvellements = 0;
  const lire = creerXboxNatif({}, coffre, async (u, options) => {
    if (u.href === ADRESSE) {
      renouvellements++;
      return reponseLiaison(jetonLong);
    }
    if (u.hostname === 'user.auth.xboxlive.com' && ++appelsXbox === 1) return new Response(null, { status: 503 });
    return xboxLive(u, options);
  });
  await assert.rejects(lire, verifierErreur);
  assert.ok(creerCoffre({ dossier, env: {} }).lire(CLE) === jetonLong);
  assert.equal((await lire())[0][1], 201);
  assert.equal(renouvellements, 1);
});

for (const [cas, repondre] of [
  ['4xx', () => Response.json({ error: INITIAL }, { status: 401 })],
  ['5xx', () => Response.json({ error: INITIAL }, { status: 503 })],
  ['type non JSON', () => new Response(JSON.stringify({ access_token: ACCES, expires_in: 3600 }))],
  ['JSON malformé', () => new Response(INITIAL, { headers: { 'Content-Type': 'application/json' } })],
  ['jeton manquant', () => Response.json({ refresh_token: ROTATION, expires_in: 3600 })],
  ['durée invalide', () => reponseLiaison(ROTATION, 'invalide')],
  ['taille annoncée trop grande', () => new Response(null, { headers: { 'Content-Type': 'application/json', 'Content-Length': '1048577' } })],
  ['flux trop volumineux', () => Response.json({ access_token: ACCES, expires_in: 3600, extra: INITIAL.repeat(65_536) })],
  ['redirection', () => Response.redirect('https://destination.invalid/', 307)],
  ['exception réseau', () => { throw new Error(INITIAL); }],
]) {
  test('la liaison renvoie une erreur 503 sans secret pour le cas « ' + cas + ' »', async () => {
    let appels = 0;
    const lire = creerXboxNatif({ [CLE]: INITIAL }, null, async (u, options) => {
      appels++;
      verifierRequeteLiaison(u, options, INITIAL);
      return repondre();
    });
    await assert.rejects(lire, verifierErreur);
    assert.equal(appels, 1);
  });
}

test('le renouvellement transmet un délai de quatre secondes au transport', async (t) => {
  let delai;
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    delai = ms;
    return AbortSignal.abort(new Error(INITIAL));
  });
  const lire = creerXboxNatif({ [CLE]: INITIAL }, null, async (_u, { signal }) => {
    signal.throwIfAborted();
    assert.fail('La requête devait être interrompue');
  });
  await assert.rejects(lire, verifierErreur);
  assert.equal(delai, 4000);
});

test('les journaux privés excluent le contenu d’un renouvellement refusé', async () => {
  const journaux = [];
  const sources = creerSourcesPrivees({
    env: { [CLE]: INITIAL }, journal: (m) => journaux.push(m),
    appelerHttp: async () => { throw new Error(INITIAL); },
  });
  await assert.rejects(sources.lire('service', 'xbox'), verifierErreur);
  assert.ok(journaux.some((m) => m.includes('Xbox') || m.includes('xbox')));
  assert.ok(journaux.every((m) => !m.includes(INITIAL)));
});

async function lireRoute(app, chemin, cookie) {
  const octets = [];
  const socket = new Duplex({ read() {}, write(morceau, _encodage, suivant) { octets.push(morceau); suivant(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  app.admin.emit('connection', socket);
  socket.push(Buffer.from(['GET ' + chemin + ' HTTP/1.1', 'Host: localhost', 'Cookie: ' + cookie, 'Connection: close', '', ''].join('\r\n')));
  await fin;
  socket.destroy();
  const [entetes, corps] = Buffer.concat(octets).toString('utf8').split('\r\n\r\n');
  return { statut: Number(entetes.split(' ')[1]), json: JSON.parse(corps) };
}

test('les routes privées présentent le mode configuré et l’erreur 503 sans jeton', async (t) => {
  const journaux = [];
  const env = { DEV: '1', HOME_ASSISTANT_DESACTIVE: '1', [CLE]: INITIAL };
  const amont = async (url) => new Response(null, { status: String(url) === ADRESSE ? 401 : 503 });
  const dossier = dossierEssai(t);
  const coffre = creerCoffre({ dossier, env: {} });
  const journal = (m) => journaux.push(m);
  const sourcesPrivees = creerSourcesPrivees({ env, coffre, appelerHttp: amont, journal });
  const app = creerApplication({ dossierDonnees: dossier, env, sourcesPrivees, appelerHttp: amont, journal, role: 'prive' });
  t.after(() => app.supervision.arreter());
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const fiche = await lireRoute(app, '/admin/api/prive/boutique/fiche/xbox', cookie);
  assert.equal(fiche.statut, 200);
  assert.equal(fiche.json.configure, true);
  assert.doesNotMatch(JSON.stringify(fiche.json), new RegExp(INITIAL));
  for (const route of ['service/xbox', 'boutique/service/xbox']) {
    const reponse = await lireRoute(app, '/admin/api/prive/' + route, cookie);
    assert.deepEqual(reponse, { statut: 503, json: { erreur: 'Session Xbox indisponible' } });
  }
  assert.doesNotMatch(journaux.join('\n'), new RegExp(INITIAL));
});

test('un jeton d’accès renvoyé comme titre est écarté des données Xbox', async () => {
  const lire = creerXboxNatif({ [CLE]: INITIAL }, null, async (u, options) =>
    u.href === ADRESSE ? reponseLiaison() : xboxLive(u, options, 'Titre ' + ACCES));
  assert.ok(!(await lire()).some(([nom]) => nom === 'En cours'));
});

test('la présence de XBOX_CLIENT_ID donne la priorité exclusive à Azure', async () => {
  const client = 'application-fictive';
  const azure = 'renouvellement-azure-fictif';
  const env = { XBOX_CLIENT_ID: client, XBOX_REFRESH_TOKEN: azure, [CLE]: INITIAL };
  const lire = creerXboxNatif(env, null, async (u, options) => {
    if (u.hostname !== 'login.microsoftonline.com') return xboxLive(u, options);
    assert.equal(u.pathname, '/consumers/oauth2/v2.0/token');
    assert.equal(options.body.get('grant_type'), 'refresh_token');
    assert.equal(options.body.get('client_id'), client);
    assert.equal(options.body.get('refresh_token'), azure);
    return Response.json({ access_token: ACCES });
  });
  assert.equal((await lire())[0][1], 201);
  assert.equal(creerXboxNatif({ ...env, XBOX_REFRESH_TOKEN: '' }, null), null);
});

test('les réglages reconnaissent les deux modes et masquent le secret de liaison', (t) => {
  const coffre = creerCoffre({ dossier: dossierEssai(t), env: {} });
  const env = {};
  const acces = creerAcces({ coffre, env });
  assert.equal(acces.xboxConfigure(), false);
  env[CLE] = INITIAL;
  assert.equal(acces.xboxConfigure(), true);
  assert.equal(acces.etat().xbox.find((c) => c.id === 'liaison').etat, 'serveur');
  delete env[CLE];
  acces.ecrire('xbox', { liaison: ROTATION });
  assert.equal(acces.xboxConfigure(), true);
  const liaison = acces.etat().xbox.find((c) => c.id === 'liaison');
  assert.equal(liaison.secret, true);
  assert.equal(liaison.facultatif, true);
  assert.equal(liaison.etat, 'coffre');
  assert.equal(Object.hasOwn(liaison, 'valeur'), false);
  env.XBOX_CLIENT_ID = 'application-fictive';
  assert.equal(acces.xboxConfigure(), false);
  coffre.ecrire('XBOX_REFRESH_TOKEN', 'renouvellement-azure-fictif');
  assert.equal(acces.xboxConfigure(), true);
});
