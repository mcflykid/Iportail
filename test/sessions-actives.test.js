// Sessions actives (#594) : liste sans secret ni adresse, identifiants opaques, révocation d'une autre session ou de toutes
// les autres avec mot de passe redemandé hors de la fenêtre de 15 minutes, refus sans session, en mode local sans mot de
// passe, sans origine exacte, sans CSRF, sous verrou (423) et en rôle public. Données fictives uniquement.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAuth } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

const SESSIONS = '/admin/api/prive/securite/sessions';
const REVOQUER = SESSIONS + '/revoquer';
const AUTRES = SESSIONS + '/revoquer-autres';
const VERROU = '/admin/api/prive/securite/verrouiller';
const OUVRIR = '/admin/api/prive/securite/deverrouiller';
const UTILISATEUR = 'administrateur-fictif';
const MOT_DE_PASSE = 'mot-de-passe-fictif-sessions';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) Version/18.2 Mobile Safari/604.1';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36';
const IPAD_FICTIF = { appareil: 'iPad', navigateur: 'Safari 18', origine: 'local', ip: '192.168.1.20' };

async function montage(t, { role = 'prive', dossierDonnees, env = {}, ...options } = {}) {
  const dossier = dossierDonnees ?? await mkdtemp(join(tmpdir(), 'iportail-sessions-actives-'));
  let code;
  const app = creerApplication({ role, dossierDonnees: dossier, modulesActifs: ['notifications'], ...options, env: { EXIGER_2FA: '0', ...env },
    journal(message) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(message)?.[1]; } });
  const serveur = role === 'public' ? app.publique : app.admin;
  await new Promise(resolve => serveur.listen(0, '127.0.0.1', resolve));
  const fermer = async () => {
    if (!serveur.listening) return;
    await new Promise(resolve => { serveur.close(resolve); serveur.closeAllConnections(); });
    await app.supervision?.arreter();
    await app.arreterModules?.();
  };
  t.after(async () => {
    await fermer();
    if (!dossierDonnees) await rm(dossier, { recursive: true, force: true });
  });
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  if (role !== 'public' && code) assert.equal((await app.auth.installer(code, MOT_DE_PASSE, UTILISATEUR)).ok, true);
  // Session créée directement, avec une description d'appareil fictive.
  // fenetre : comme après une saisie du mot de passe, la fenêtre de confirmation de 15 minutes est ouverte.
  const session = (contexte = {}, { fenetre = false } = {}) => {
    const { jeton, csrf } = app.auth.creerSession(contexte, { motDePasseSaisi: fenetre });
    return { cookie: app.auth.nomCookie + '=' + jeton, csrf, jeton };
  };
  const envoyer = (chemin, { method = 'GET', cookie, csrf, origin, agent, signal, corps } = {}) => fetch(origine + chemin, {
    method, signal, body: corps === undefined ? undefined : JSON.stringify(corps),
    headers: { ...(cookie && { cookie }), ...(csrf && { 'X-CSRF': csrf }), ...(origin && { origin }), ...(agent && { 'user-agent': agent }),
      ...(corps !== undefined && { 'Content-Type': 'application/json' }) },
  });
  // Révocation complète (origine, CSRF, mot de passe) d'une session désignée par son identifiant opaque.
  const revoquer = (admin, id, options = {}) => envoyer(REVOQUER, { ...admin, method: 'POST', origin: origine,
    corps: { session: id, motDePasse: MOT_DE_PASSE }, ...options });
  const revoquerAutres = (admin, options = {}) => envoyer(AUTRES, { ...admin, method: 'POST', origin: origine,
    corps: { motDePasse: MOT_DE_PASSE }, ...options });
  const lister = async (admin) => {
    const reponse = await envoyer(SESSIONS, admin);
    assert.equal(reponse.status, 200);
    return (await reponse.json()).sessions;
  };
  return { app, dossier, origine, fermer, session, envoyer, lister, revoquer, revoquerAutres };
}

// Connexion complète par l'API, pour vérifier la description enregistrée depuis l'en-tête User-Agent.
async function connecter(origine, agent) {
  const reponse = await fetch(origine + '/admin/api/connexion', { method: 'POST',
    headers: { origin: origine, 'Content-Type': 'application/json', 'user-agent': agent },
    body: JSON.stringify({ utilisateur: UTILISATEUR, motDePasse: MOT_DE_PASSE }) });
  assert.equal(reponse.status, 200);
  const { csrf } = await reponse.json();
  return { cookie: reponse.headers.getSetCookie()[0].split(';')[0], csrf };
}

test('la liste décrit chaque session sans adresse, sans secret ni identifiant réel', async t => {
  const { dossier, origine, envoyer, lister } = await montage(t);
  const ipad = await connecter(origine, IPAD);
  const windows = await connecter(origine, WINDOWS);
  const reponse = await envoyer(SESSIONS, ipad);
  assert.equal(reponse.headers.get('cache-control'), 'private, no-store');
  const texte = await reponse.text();
  // Ni CSRF, ni jeton, ni empreinte de jeton, ni identifiant interne, ni adresse (même abrégée).
  const fichier = JSON.parse(await readFile(join(dossier, 'sessions.json'), 'utf8'));
  const internes = Object.values(fichier).map(s => s.id);
  assert.equal(internes.length, 2);
  for (const secret of [ipad.csrf, windows.csrf, ipad.cookie.split('=')[1], windows.cookie.split('=')[1], ...Object.keys(fichier), ...internes])
    assert.equal(texte.includes(secret), false);
  assert.doesNotMatch(texte, /127\.0|"ip"|•/);
  assert.equal(JSON.stringify(fichier).includes('127.0'), false, 'aucune adresse enregistrée avec la session');
  const sessions = JSON.parse(texte).sessions;
  assert.equal(sessions.length, 2);
  const [courante] = sessions.filter(s => s.courante);
  assert.equal(sessions.filter(s => s.courante).length, 1);
  assert.equal(courante.appareil, 'iPad');
  assert.equal(courante.navigateur, 'Safari', 'famille du navigateur seulement');
  assert.equal(courante.origine, 'local');
  assert.equal(courante.verrouillee, false);
  assert.ok(Math.abs(courante.dernier - Date.now()) < 60_000);
  const autre = sessions.find(s => !s.courante);
  assert.equal(autre.appareil, 'Ordinateur Windows');
  assert.equal(autre.navigateur, 'Chrome');
  assert.deepEqual(Object.keys(courante).sort(), ['appareil', 'courante', 'depuis', 'dernier', 'id', 'navigateur', 'origine', 'verrouillee']);
  for (const s of sessions) assert.match(s.id, /^[A-Za-z0-9_-]{16}$/);
  // Vue depuis Windows : Windows devient « Cet appareil », et les identifiants opaques diffèrent de ceux vus depuis l'iPad.
  const depuisWindows = await lister(windows);
  assert.equal(depuisWindows.find(s => s.courante).appareil, 'Ordinateur Windows');
  for (const s of depuisWindows) assert.equal(sessions.some(v => v.id === s.id), false);
});

test('une seule session : la liste ne contient que « Cet appareil »', async t => {
  const { session, lister } = await montage(t);
  const sessions = await lister(session(IPAD_FICTIF));
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].courante, true);
});

test('la révocation refuse l’absence de session, une origine inexacte, un CSRF absent et une méthode inattendue', async t => {
  const { origine, session, envoyer, lister, revoquer, revoquerAutres } = await montage(t);
  const admin = session(IPAD_FICTIF, { fenetre: true }), autre = session();
  const cible = (await lister(admin)).find(s => !s.courante).id;
  assert.equal((await envoyer(SESSIONS)).status, 401);
  for (const [options, statut] of [[{ cookie: '' }, 401], [{ cookie: 'nexus_session=inconnu' }, 401], [{ origin: '' }, 403],
    [{ origin: 'https://ailleurs.example' }, 403], [{ csrf: '' }, 403], [{ csrf: 'fictif' }, 403]]) {
    assert.equal((await revoquer(admin, cible, options)).status, statut, JSON.stringify(options));
    assert.equal((await revoquerAutres(admin, options)).status, statut, JSON.stringify(options));
  }
  assert.equal((await envoyer(AUTRES, admin)).status, 405);
  assert.equal((await envoyer(REVOQUER, admin)).status, 405);
  assert.equal((await envoyer(SESSIONS, { ...admin, method: 'POST', origin: origine, corps: {} })).status, 405);
  // L'ancienne forme (identifiant dans l'adresse, DELETE) n'existe pas.
  assert.equal((await envoyer(SESSIONS + '/' + cible, { ...admin, method: 'DELETE', origin: origine })).status, 404);
  assert.equal((await revoquer(admin, 'court')).status, 400);
  assert.equal((await revoquer(admin, 42)).status, 400);
  assert.equal((await revoquer(admin, cible, { corps: [cible] })).status, 400);
  assert.equal((await revoquer(admin, 'A'.repeat(16))).status, 404);
  // Rien n'a été révoqué par les tentatives refusées.
  assert.equal((await lister(admin)).length, 2);
  assert.equal((await envoyer(SESSIONS, autre)).status, 200);
});

test('le mode local sans mot de passe ne lit ni ne révoque les sessions', async t => {
  const { origine, envoyer, app } = await montage(t, { env: { AUTH_DESACTIVEE: '1' } });
  app.auth.creerSession(IPAD_FICTIF);
  const etat = await (await envoyer('/admin/api/etat')).json();
  const csrf = etat.csrf || 'essai';
  assert.equal(etat.sansAuth, true, 'le mode local sans mot de passe est bien actif');
  assert.equal((await envoyer(SESSIONS)).status, 401);
  for (const [chemin, corps] of [[REVOQUER, { session: 'A'.repeat(16), motDePasse: MOT_DE_PASSE }], [AUTRES, { motDePasse: MOT_DE_PASSE }]])
    assert.equal((await envoyer(chemin, { method: 'POST', origin: origine, csrf, corps })).status, 401, chemin);
  assert.equal(app.auth.nombreSessions(), 1);
});

test('hors de la fenêtre de 15 minutes, le mot de passe est redemandé ; une saisie réussie ouvre la fenêtre', async t => {
  const { session, lister, revoquer, revoquerAutres } = await montage(t);
  const admin = session(IPAD_FICTIF);
  session(); session();
  const ids = (await lister(admin)).filter(s => !s.courante).map(s => s.id);
  for (const motDePasse of [undefined, '', 'mauvais-mot-de-passe-fictif']) {
    const reponse = await revoquer(admin, ids[0], { corps: { session: ids[0], ...(motDePasse !== undefined && { motDePasse }) } });
    assert.equal(reponse.status, 400);
    assert.deepEqual(await reponse.json(), { erreur: 'Mot de passe incorrect.', motDePasseRequis: true });
  }
  assert.equal((await revoquerAutres(admin, { corps: {} })).status, 400);
  assert.equal((await lister(admin)).length, 3, 'rien n’est révoqué sans mot de passe');
  assert.equal((await revoquer(admin, ids[0])).status, 200);
  // Fenêtre ouverte par la saisie : la révocation suivante ne redemande pas le mot de passe.
  assert.equal((await revoquer(admin, ids[1], { corps: { session: ids[1] } })).status, 200);
  assert.equal((await lister(admin)).length, 1);
});

test('les mots de passe refusés sont plafonnés', async t => {
  const { session, lister, revoquer } = await montage(t);
  const admin = session(IPAD_FICTIF);
  session();
  const cible = (await lister(admin)).find(s => !s.courante).id;
  for (let i = 0; i < 5; i++) assert.equal((await revoquer(admin, cible, { corps: { session: cible, motDePasse: 'faux-fictif-' + i } })).status, 400);
  assert.equal((await revoquer(admin, cible)).status, 429);
  assert.equal((await lister(admin)).length, 2);
});

test('révoquer une autre session la ferme aussitôt et préserve la session courante', async t => {
  const { app, session, envoyer, lister, revoquer } = await montage(t);
  const admin = session(IPAD_FICTIF), autre = session({ appareil: 'Mac', navigateur: 'Firefox 133', origine: 'tunnel', ip: '203.0.113.9' });
  const sessions = await lister(admin);
  const moi = sessions.find(s => s.courante), cible = sessions.find(s => !s.courante);
  assert.equal(cible.navigateur, 'Firefox');
  assert.equal((await revoquer(admin, moi.id)).status, 400);
  assert.equal((await envoyer(SESSIONS, admin)).status, 200, 'la session courante reste ouverte');
  assert.equal((await envoyer('/admin/api/prive/modules', autre)).status, 200, 'l’autre session fonctionne avant révocation');
  const revocation = await revoquer(admin, cible.id);
  assert.equal(revocation.status, 200);
  assert.equal(revocation.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await revocation.json(), { revoquees: 1 });
  assert.equal(revocation.headers.get('set-cookie'), null);
  // La session révoquée n'accède plus à aucune API privée.
  for (const chemin of [SESSIONS, '/admin/api/prive/modules', '/admin/api/prive/notifications/non-lues', '/admin/api/prive/journal-connexions'])
    assert.equal((await envoyer(chemin, autre)).status, 401, chemin);
  assert.equal((await (await envoyer('/admin/api/etat', autre)).json()).connecte, false);
  assert.equal((await revoquer(admin, cible.id)).status, 404);
  assert.deepEqual((await lister(admin)).map(s => s.id), [moi.id]);
  assert.equal(app.auth.nombreSessions(), 1);
  // La révocation est consignée dans le journal inaltérable, sans adresse ni identifiant dans le libellé.
  const journal = await (await envoyer('/admin/api/prive/journal-connexions?type=reglage', admin)).json();
  assert.ok(journal.lignes.some(l => l.entree === 'Session révoquée : Mac, Firefox 133'), JSON.stringify(journal.lignes));
  assert.equal(JSON.stringify(journal.lignes).includes(cible.id), false);
});

test('révoquer toutes les autres sessions garde seulement la session courante', async t => {
  const { session, envoyer, lister, revoquerAutres } = await montage(t);
  const admin = session(IPAD_FICTIF), autres = [session(), session(), session()];
  const reponse = await revoquerAutres(admin);
  assert.equal(reponse.status, 200);
  assert.deepEqual(await reponse.json(), { revoquees: 3 });
  for (const autre of autres) assert.equal((await envoyer('/admin/api/prive/modules', autre)).status, 401);
  const restantes = await lister(admin);
  assert.equal(restantes.length, 1);
  assert.equal(restantes[0].courante, true);
  assert.deepEqual(await (await revoquerAutres(admin)).json(), { revoquees: 0 });
});

test('une session verrouillée reçoit 423, reste listée et peut être révoquée depuis une autre', async t => {
  const { origine, session, envoyer, lister, revoquer, revoquerAutres } = await montage(t);
  const verrouillee = session(IPAD_FICTIF), autre = session();
  assert.equal((await envoyer(VERROU, { ...verrouillee, method: 'POST', origin: origine })).status, 200);
  assert.equal((await envoyer(SESSIONS, verrouillee)).status, 423);
  assert.equal((await revoquerAutres(verrouillee)).status, 423);
  const visible = (await lister(autre)).find(s => !s.courante);
  assert.equal(visible.verrouillee, true);
  assert.equal(visible.appareil, 'iPad');
  assert.equal((await revoquer(verrouillee, visible.id)).status, 423);
  assert.equal((await revoquer(autre, visible.id)).status, 200);
  // Une fois révoquée, même le déverrouillage est refusé : retour à la connexion.
  assert.equal((await envoyer(OUVRIR, { ...verrouillee, method: 'POST', origin: origine })).status, 401);
});

test('révoquer une session ferme aussitôt son flux privé ouvert', { timeout: 5000 }, async t => {
  const arret = Promise.withResolvers();
  const { session, envoyer, lister, revoquer } = await montage(t, {
    env: { GO2RTC_EMBARQUE: '1', CAMERA_CHAMBRE_RTSP: 'rtsp://camera.invalid/flux' },
    creerGo2rtc: ({ cameras }) => ({
      cameras, origine: 'http://127.0.0.1:1986', async demarrer() {}, async arreter() {},
      async demander(_chemin, signal) {
        return new Response(new ReadableStream({
          start(controle) {
            controle.enqueue(Buffer.from('fragment fictif'));
            signal.addEventListener('abort', () => { controle.error(signal.reason); arret.resolve(); }, { once: true });
          },
        }), { headers: { 'Content-Type': 'video/mp4' } });
      },
    }),
  });
  const admin = session(IPAD_FICTIF), autre = session();
  const flux = await envoyer('/admin/api/prive/camera/chambre/flux', { ...autre, signal: AbortSignal.timeout(4000) });
  assert.equal(flux.status, 200);
  const lecteur = flux.body.getReader();
  assert.equal(Buffer.from((await lecteur.read()).value).toString(), 'fragment fictif');
  const cible = (await lister(admin)).find(s => !s.courante).id;
  assert.equal((await revoquer(admin, cible)).status, 200);
  await arret.promise;
  await assert.rejects(lecteur.read(), { name: 'TypeError' });
  assert.equal((await envoyer('/admin/api/prive/camera/chambre/flux', autre)).status, 401);
});

test('les identifiants internes et descriptions survivent au redémarrage ; un ancien enregistrement reçoit un identifiant', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-sessions-fichier-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const premiere = creerAuth({ dossierDonnees: dossier, journal() {} });
  const { jeton } = premiere.creerSession(IPAD_FICTIF);
  const fichier = join(dossier, 'sessions.json');
  const brut = JSON.parse(await readFile(fichier, 'utf8'));
  const [[cle, enregistree]] = Object.entries(brut);
  assert.equal(JSON.stringify(brut).includes(jeton), false);
  assert.equal(JSON.stringify(brut).includes('192.168'), false);
  assert.equal('ip' in enregistree, false);
  const sansId = ({ id, ...reste }) => reste;
  const [avant] = premiere.listerSessions(enregistree.id).map(sansId);
  assert.equal(avant.courante, true);
  assert.deepEqual(creerAuth({ dossierDonnees: dossier, journal() {} }).listerSessions(enregistree.id).map(sansId), [avant]);
  // Ancien format (avant #594) : ni identifiant ni description, une adresse abrégée ; un champ hostile est ignoré.
  await writeFile(fichier, JSON.stringify({ [cle]: { expire: enregistree.expire, dernier: enregistree.dernier, csrf: enregistree.csrf,
    appareil: '<script>'.repeat(10), origine: 'ailleurs', ip: '192.168.•.•' } }));
  const [ancienne] = creerAuth({ dossierDonnees: dossier, journal() {} }).listerSessions('');
  assert.match(ancienne.id, /^[A-Za-z0-9_-]{16}$/);
  assert.deepEqual(sansId(ancienne), { courante: false, appareil: '', navigateur: '', origine: '',
    depuis: avant.depuis, dernier: avant.dernier, verrouillee: false });
  // L'identifiant interne créé pour l'ancien format est enregistré : il reste le même au démarrage suivant.
  const idInterne = Object.values(JSON.parse(await readFile(fichier, 'utf8')))[0].id;
  assert.match(idInterne, /^[A-Za-z0-9_-]{16}$/);
  creerAuth({ dossierDonnees: dossier, journal() {} });
  assert.equal(Object.values(JSON.parse(await readFile(fichier, 'utf8')))[0].id, idInterne);
});

test('un identifiant opaque ne désigne une session que pour la session qui l’a reçu', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-sessions-opaques-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const auth = creerAuth({ dossierDonnees: dossier, journal() {} });
  auth.creerSession(IPAD_FICTIF);
  auth.creerSession(IPAD_FICTIF);
  const [a, b] = auth.listerSessions('vue-a');
  assert.equal(auth.idInterne('vue-b', a.id), null, 'un identifiant vu par une session ne sert pas à une autre');
  assert.notEqual(auth.idInterne('vue-a', a.id), null);
  assert.notEqual(auth.idInterne('vue-a', a.id), auth.idInterne('vue-a', b.id));
  for (const invalide of [undefined, '', 'court', 'A'.repeat(17), '../'.repeat(6)]) assert.equal(auth.idInterne('vue-a', invalide), null);
  // Nouveau démarrage : nouvelle clé, les anciens identifiants opaques ne désignent plus rien.
  assert.equal(creerAuth({ dossierDonnees: dossier, journal() {} }).idInterne('vue-a', a.id), null);
});

test('le rôle public n’expose ni la liste, ni la révocation, ni le verrou', async t => {
  const { origine, envoyer } = await montage(t, { role: 'public' });
  const cookie = 'nexus_session=fictif';
  for (const [method, chemin] of [['GET', SESSIONS], ['POST', REVOQUER], ['POST', AUTRES],
    ['POST', VERROU], ['POST', OUVRIR]]) {
    for (const options of [{}, { cookie, csrf: 'fictif', origin: origine }]) {
      const reponse = await envoyer(chemin, { method, ...options });
      // Lecture inconnue en 404, écriture refusée en 405 : le rôle public reste en lecture seule.
      assert.equal(reponse.status, method === 'GET' ? 404 : 405, method + ' ' + chemin);
      assert.equal((await reponse.text()).includes('sessions'), false);
    }
  }
});

test('la famille de navigateur retire une version à points', async () => {
  const source = (await import('node:fs')).readFileSync(new URL('../server/auth.js', import.meta.url), 'utf8');
  const expression = /const familleNavigateur = \(n\) => n\.replace\((\/.*\/), ''\)/.exec(source)?.[1];
  const familleNavigateur = (n) => n.replace(new RegExp(expression.slice(1, -1)), '');
  assert.equal(familleNavigateur('Chrome 120.0.6099'), 'Chrome');
  assert.equal(familleNavigateur('Firefox 133'), 'Firefox');
});
