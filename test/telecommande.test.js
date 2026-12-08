import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { acces, simuler } from './appletv-simulation.js';

test('Télécommande privée, capacités projetées et cadence indépendante par appareil', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'telecommande-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const { connecter, commandes } = simuler();
  const appels = [], journaux = [];
  let horloge = 0;
  const env = { ...acces, DEV: '1', EXIGER_2FA: '0' };
  const adressePlayer = '192.168.99.32', codePlayer = '01234567';
  const app = creerApplication({ modulesActifs: ['appletv'], dossierDonnees, env, connecterAppleTv: connecter, horlogeTelecommande: () => horloge,
    fetchFreeboxPlayer: async (url, options) => {
      appels.push([url, options]);
      return url.searchParams.has('key') ? new Response(null) : new Response(null, { status: 400 });
    },
    journal: (ligne) => journaux.push(ligne) });
  const route = '/admin/api/prive/telecommande';
  const appeler = (url, corps, headers = {}, serveur = app.admin) => viaMemoire(serveur, url, corps === undefined ? { headers }
    : { headers: { 'Content-Type': 'application/json', ...headers }, method: 'POST', body: JSON.stringify(corps) });
  const apple = { appareil: 'appletv', touche: 'retour' };
  const freebox = { appareil: 'freebox-player', touche: 'selection-longue' };
  assert.equal((await appeler(route, apple)).statut, 401);
  assert.equal((await appeler(route, undefined)).statut, 401);
  assert.equal((await appeler(route, apple, {}, app.publique)).statut, 405);
  assert.equal((await appeler(route, undefined, {}, app.publique)).statut, 404);
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  const compte = { utilisateur: 'recette', motDePasse: 'mot-de-passe-factice-135' };
  assert.equal((await appeler('/admin/api/installer', { ...compte, code, confirmationMotDePasse: compte.motDePasse })).statut, 200);
  const session = await appeler('/admin/api/connexion', compte);
  const cookie = session.entetes['set-cookie'][0].split(';')[0];
  const headers = { cookie, 'x-csrf': JSON.parse(session.corps).csrf };
  assert.equal((await appeler(route, apple, { cookie })).statut, 403);
  assert.equal((await appeler(route, apple, { ...headers, origin: 'https://autre.invalid' })).statut, 403);
  for (const corps of [{ ...apple, adresse: '192.168.1.1' }, { ...apple, touche: '__proto__' },
    { ...apple, appareil: 'xbox' }, { ...apple, touche: 'texte', texte: 'a'.repeat(65) }, { ...freebox, touche: 'texte', texte: 'test' }]) {
    assert.equal((await appeler(route, corps, headers)).statut, 400);
  }
  assert.equal((await appeler(route + '?adresse=autre', apple, headers)).statut, 400);
  const coffre = await appeler('/admin/api/prive/acces/freebox', { champs: { 'adresse-player': adressePlayer, 'code-player': codePlayer }, motDePasse: compte.motDePasse }, headers);
  assert.equal(coffre.statut, 200);
  const champs = JSON.parse(coffre.corps).champs;
  assert.equal(champs.find(({ id }) => id === 'code-player').etat, 'coffre');
  const liste = await appeler(route, undefined, headers);
  assert.equal(liste.statut, 200);
  assert.deepEqual(JSON.parse(liste.corps).appareils.map(({ id, etat }) => [id, etat]), [['appletv', 'allumee'], ['freebox-player', 'inconnu']]);
  assert.equal((await appeler(route, apple, headers)).statut, 200);
  assert.equal((await appeler(route, freebox, headers)).statut, 200);
  assert.equal((await appeler(route, apple, headers)).statut, 429);
  assert.equal((await appeler(route, freebox, headers)).statut, 429);
  horloge = 249;
  assert.equal((await appeler(route, apple, headers)).statut, 429);
  horloge = 250;
  assert.equal((await appeler(route, { ...apple, touche: 'veille' }, headers)).statut, 200);
  assert.deepEqual(commandes.filter(([nom]) => nom === '_hidC').map(([, c]) => [c._hBtS, c._hidC]), [[1, 5], [2, 5], [2, 12]]);
  assert.equal(appels.at(-1)[0].searchParams.get('long'), 'true');
  assert.equal(appels.at(-1)[0].searchParams.get('key'), 'ok');
  assert.equal(appels.at(-1)[1].redirect, 'manual');
  assert.equal(appels.at(-1)[0].searchParams.get('code'), codePlayer);
  assert.equal(appels.at(-1)[0].hostname, adressePlayer);
  for (const valeur of [codePlayer, adressePlayer, ...Object.values(acces)]) {
    assert.ok(!coffre.corps.toString().includes(valeur));
    assert.ok(!liste.corps.toString().includes(valeur));
    assert.ok(!journaux.join('\n').includes(valeur));
  }
});

test('sans le module Apple TV, la télécommande ne la liste plus et refuse ses touches', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'telecommande-sans-appletv-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const { connecter, commandes } = simuler();
  const app = creerApplication({ dossierDonnees, env: { ...acces, DEV: '1', EXIGER_2FA: '0', MODULES_DESACTIVES: 'appletv' },
    connecterAppleTv: connecter, journal() {} });
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const headers = { cookie, 'x-csrf': app.auth.session({ headers: { cookie } }).csrf };
  const route = '/admin/api/prive/telecommande';
  const liste = await viaMemoire(app.admin, route, { headers });
  assert.deepEqual(JSON.parse(liste.corps).appareils.filter(({ id }) => id === 'appletv'), []);
  const ordre = await viaMemoire(app.admin, route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ appareil: 'appletv', touche: 'retour' }) });
  assert.equal(ordre.statut, 400);
  assert.deepEqual(commandes, []);
});

test('le clavier Companion exige un champ actif et insère du texte Unicode sans le renvoyer', async () => {
  const { creerAppleTvCompanion } = await import('../server/prive/sources/appletv-native.js');
  const sansClavier = simuler();
  const saisie = { telecommande: true, texte: 'Été 🎬' };
  assert.equal(await creerAppleTvCompanion(acces, sansClavier).commander('texte', saisie), 409);
  assert.ok(!sansClavier.commandes.some(([nom]) => nom === '_tiC'));
  const avecClavier = simuler({ clavier: true });
  assert.equal(await creerAppleTvCompanion(acces, avecClavier).commander('texte', saisie), 200);
  const clavier = avecClavier.commandes.filter(([nom]) => nom.startsWith('_ti'));
  assert.deepEqual(clavier.map(([nom]) => nom), ['_tiStart', '_tiC', '_tiStop']);
  assert.equal(clavier[1][1]._tiD.subarray(0, 8).toString(), 'bplist00');
  assert.ok(clavier[1][1]._tiD.includes(Buffer.from(saisie.texte, 'utf16le').swap16()));
  assert.ok(clavier[1][1]._tiD.includes(Buffer.from(Array.from({ length: 16 }, (_, i) => i))));
});

test('la sonde Freebox ne presse aucune touche et ignore les redirections et les réponses trop longues', async () => {
  const { creerFreeboxPlayer } = await import('../server/prive/sources/freebox-player.js');
  const basique = { FREEBOX_PLAYER_ADRESSE: '192.168.99.32', FREEBOX_PLAYER_CODE: '01234567' };
  for (const fournir of [
    () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } }),
    () => new Response('A'.repeat(1025)),
    () => new Response(null, { status: 404 }),
  ]) {
    let nombre = 0;
    const player = creerFreeboxPlayer(basique, { appeler: async (url, opts) => {
      assert.equal(url.hostname, basique.FREEBOX_PLAYER_ADRESSE);
      assert.equal(url.pathname, '/pub/remote_control');
      assert.equal(opts.redirect, 'manual');
      assert.ok(opts.signal instanceof AbortSignal);
      nombre++;
      assert.ok(!url.searchParams.has('key'));
      return fournir();
    } });
    const etats = await Promise.all([player.etat(), player.etat()]);
    assert.deepEqual(etats, Array(2).fill({ appareils: [], freebox: 'incompatible' }));
    assert.equal(nombre, 1);
  }

  const interdit = creerFreeboxPlayer({ ...basique, FREEBOX_PLAYER_ADRESSE: '127.0.0.1' }, {
    appeler: () => assert.fail('Adresse hors LAN contactée'),
  });
  assert.deepEqual(await interdit.etat(), { appareils: [] });
  assert.equal(await interdit.commander('haut'), 503);
});

test('Freebox distingue le refus du code et une absence de réponse', async () => {
  const { creerFreeboxPlayer } = await import('../server/prive/sources/freebox-player.js');
  const env = { FREEBOX_PLAYER_ADRESSE: '192.168.99.32', FREEBOX_PLAYER_CODE: '01234567' };
  const refuse = creerFreeboxPlayer(env, { appeler: async () => new Response(null, { status: 403 }) });
  const absent = creerFreeboxPlayer(env, { appeler: async () => { throw new Error('connexion simulée interrompue'); } });
  assert.deepEqual(await refuse.etat(), { appareils: [], freebox: 'code-refuse' });
  assert.deepEqual(await absent.etat(), { appareils: [], freebox: 'indisponible' });
  assert.equal(await refuse.commander('haut'), 409);
  assert.equal(await absent.commander('haut'), 503);
});
