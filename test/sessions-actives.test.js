// Sessions actives (#594) : liste sans secret, révocation d'une autre session ou de toutes les autres,
// refus sans session, sans origine exacte, sans CSRF, sous verrou (423) et en rôle public. Données fictives uniquement.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adresseAbregee, creerAuth } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

const SESSIONS = '/admin/api/prive/securite/sessions';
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
  const session = (contexte = {}) => {
    const { jeton, csrf } = app.auth.creerSession(contexte);
    return { cookie: app.auth.nomCookie + '=' + jeton, csrf, jeton };
  };
  const envoyer = (chemin, { method = 'GET', cookie, csrf, origin, agent, signal } = {}) => fetch(origine + chemin, {
    method, signal, headers: { ...(cookie && { cookie }), ...(csrf && { 'X-CSRF': csrf }), ...(origin && { origin }), ...(agent && { 'user-agent': agent }) },
  });
  const lister = async (admin) => {
    const reponse = await envoyer(SESSIONS, admin);
    assert.equal(reponse.status, 200);
    return (await reponse.json()).sessions;
  };
  return { app, dossier, origine, fermer, session, envoyer, lister };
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

test('l’adresse est toujours abrégée', () => {
  assert.equal(adresseAbregee('192.168.1.20'), '192.168.•.•');
  assert.equal(adresseAbregee('2001:DB8:85a3::8a2e:370:7334'), '2001:db8:…');
  assert.equal(adresseAbregee('::1'), '::…');
  for (const invalide of ['', 'serveur.example', null, undefined, '1.2.3']) assert.equal(adresseAbregee(invalide), '');
});

test('la liste décrit chaque session sans adresse complète ni secret', async t => {
  const { origine, envoyer, lister } = await montage(t);
  const ipad = await connecter(origine, IPAD);
  const windows = await connecter(origine, WINDOWS);
  const reponse = await envoyer(SESSIONS, ipad);
  assert.equal(reponse.headers.get('cache-control'), 'private, no-store');
  const texte = await reponse.text();
  for (const secret of [ipad.csrf, windows.csrf, ipad.cookie.split('=')[1], windows.cookie.split('=')[1], '127.0.0.1'])
    assert.equal(texte.includes(secret), false);
  const sessions = JSON.parse(texte).sessions;
  assert.equal(sessions.length, 2);
  const [courante] = sessions.filter(s => s.courante);
  assert.equal(sessions.filter(s => s.courante).length, 1);
  assert.equal(courante.appareil, 'iPad');
  assert.match(courante.navigateur, /^Safari 18/);
  assert.equal(courante.origine, 'local');
  assert.equal(courante.ip, '127.0.•.•');
  assert.equal(courante.verrouillee, false);
  const autre = sessions.find(s => !s.courante);
  assert.equal(autre.appareil, 'Ordinateur Windows');
  assert.match(autre.navigateur, /^Chrome 131/);
  assert.deepEqual(Object.keys(courante).sort(), ['appareil', 'courante', 'depuis', 'dernier', 'id', 'ip', 'navigateur', 'origine', 'verrouillee']);
  assert.match(courante.id, /^[A-Za-z0-9_-]{16}$/);
  // La liste vue depuis Windows désigne Windows comme « Cet appareil ».
  assert.equal((await lister(windows)).find(s => s.courante).appareil, 'Ordinateur Windows');
});

test('la révocation refuse l’absence de session, une origine inexacte, un CSRF absent et une méthode inattendue', async t => {
  const { origine, session, envoyer, lister } = await montage(t);
  const admin = session(IPAD_FICTIF), autre = session();
  const cible = (await lister(admin)).find(s => !s.courante).id;
  const supprimer = (options = {}) => envoyer(SESSIONS + '/' + cible, { ...admin, method: 'DELETE', origin: origine, ...options });
  assert.equal((await envoyer(SESSIONS)).status, 401);
  for (const [options, statut] of [[{ cookie: '' }, 401], [{ cookie: 'nexus_session=inconnu' }, 401], [{ origin: '' }, 403],
    [{ origin: 'https://ailleurs.example' }, 403], [{ csrf: '' }, 403], [{ csrf: 'fictif' }, 403]]) {
    assert.equal((await supprimer(options)).status, statut, JSON.stringify(options));
    assert.equal((await envoyer(AUTRES, { ...admin, method: 'POST', origin: origine, ...options })).status, statut, JSON.stringify(options));
  }
  assert.equal((await envoyer(AUTRES, admin)).status, 405);
  assert.equal((await envoyer(SESSIONS + '/' + cible, { ...admin, method: 'POST', origin: origine })).status, 405);
  assert.equal((await envoyer(SESSIONS, { ...admin, method: 'DELETE', origin: origine })).status, 405);
  assert.equal((await envoyer(SESSIONS + '/court', { ...admin, method: 'DELETE', origin: origine })).status, 404);
  assert.equal((await envoyer(SESSIONS + '/' + 'A'.repeat(16), { ...admin, method: 'DELETE', origin: origine })).status, 404);
  // Rien n'a été révoqué par les tentatives refusées.
  assert.equal((await lister(admin)).length, 2);
  assert.equal((await envoyer(SESSIONS, autre)).status, 200);
});

test('révoquer une autre session la ferme aussitôt et préserve la session courante', async t => {
  const { app, origine, session, envoyer, lister } = await montage(t);
  const admin = session(IPAD_FICTIF), autre = session({ appareil: 'Mac', navigateur: 'Firefox 133', origine: 'tunnel', ip: '203.0.113.9' });
  const sessions = await lister(admin);
  const moi = sessions.find(s => s.courante), cible = sessions.find(s => !s.courante);
  assert.equal(cible.ip, '203.0.•.•');
  const propre = await envoyer(SESSIONS + '/' + moi.id, { ...admin, method: 'DELETE', origin: origine });
  assert.equal(propre.status, 400);
  const revocation = await envoyer(SESSIONS + '/' + cible.id, { ...admin, method: 'DELETE', origin: origine });
  assert.equal(revocation.status, 200);
  assert.deepEqual(await revocation.json(), { revoquees: 1 });
  assert.equal(revocation.headers.get('set-cookie'), null);
  assert.equal((await envoyer(SESSIONS, autre)).status, 401);
  assert.equal((await envoyer('/admin/api/prive/modules', autre)).status, 401);
  assert.equal((await (await envoyer('/admin/api/etat', autre)).json()).connecte, false);
  assert.equal((await envoyer(SESSIONS + '/' + cible.id, { ...admin, method: 'DELETE', origin: origine })).status, 404);
  assert.deepEqual((await lister(admin)).map(s => s.id), [moi.id]);
  assert.equal(app.auth.nombreSessions(), 1);
  // La révocation est consignée dans le journal inaltérable, sans adresse complète dans le libellé.
  const journal = await (await envoyer('/admin/api/prive/journal-connexions?type=reglage', admin)).json();
  assert.ok(journal.lignes.some(l => l.entree === 'Session révoquée : Mac, Firefox 133'), JSON.stringify(journal.lignes));
});

test('révoquer toutes les autres sessions garde seulement la session courante', async t => {
  const { origine, session, envoyer, lister } = await montage(t);
  const admin = session(IPAD_FICTIF), autres = [session(), session(), session()];
  const reponse = await envoyer(AUTRES, { ...admin, method: 'POST', origin: origine });
  assert.equal(reponse.status, 200);
  assert.deepEqual(await reponse.json(), { revoquees: 3 });
  for (const autre of autres) assert.equal((await envoyer(SESSIONS, autre)).status, 401);
  const restantes = await lister(admin);
  assert.equal(restantes.length, 1);
  assert.equal(restantes[0].courante, true);
  assert.deepEqual(await (await envoyer(AUTRES, { ...admin, method: 'POST', origin: origine })).json(), { revoquees: 0 });
});

test('une session verrouillée reçoit 423, reste listée et peut être révoquée depuis une autre', async t => {
  const { origine, session, envoyer, lister } = await montage(t);
  const verrouillee = session(IPAD_FICTIF), autre = session();
  assert.equal((await envoyer(VERROU, { ...verrouillee, method: 'POST', origin: origine })).status, 200);
  assert.equal((await envoyer(SESSIONS, verrouillee)).status, 423);
  assert.equal((await envoyer(AUTRES, { ...verrouillee, method: 'POST', origin: origine })).status, 423);
  const visible = (await lister(autre)).find(s => !s.courante);
  assert.equal(visible.verrouillee, true);
  assert.equal(visible.appareil, 'iPad');
  assert.equal((await envoyer(SESSIONS + '/' + visible.id, { ...verrouillee, method: 'DELETE', origin: origine })).status, 423);
  assert.equal((await envoyer(SESSIONS + '/' + visible.id, { ...autre, method: 'DELETE', origin: origine })).status, 200);
  // Une fois révoquée, même le déverrouillage est refusé : retour à la connexion.
  assert.equal((await envoyer(OUVRIR, { ...verrouillee, method: 'POST', origin: origine })).status, 401);
});

test('révoquer une session ferme aussitôt son flux privé ouvert', { timeout: 5000 }, async t => {
  const arret = Promise.withResolvers();
  const { origine, session, envoyer, lister } = await montage(t, {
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
  assert.equal((await envoyer(SESSIONS + '/' + cible, { ...admin, method: 'DELETE', origin: origine })).status, 200);
  await arret.promise;
  await assert.rejects(lecteur.read(), { name: 'TypeError' });
  assert.equal((await envoyer('/admin/api/prive/camera/chambre/flux', autre)).status, 401);
});

test('les identifiants et descriptions survivent au redémarrage ; un ancien enregistrement reçoit un identifiant', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-sessions-fichier-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const premiere = creerAuth({ dossierDonnees: dossier, journal() {} });
  const { jeton } = premiere.creerSession(IPAD_FICTIF);
  const fichier = join(dossier, 'sessions.json');
  const brut = JSON.parse(await readFile(fichier, 'utf8'));
  const [[cle, enregistree]] = Object.entries(brut);
  assert.equal(JSON.stringify(brut).includes(jeton), false);
  assert.equal(JSON.stringify(brut).includes('192.168.1.20'), false);
  assert.equal(enregistree.ip, '192.168.•.•');
  const [avant] = premiere.listerSessions();
  assert.deepEqual(creerAuth({ dossierDonnees: dossier, journal() {} }).listerSessions(), [avant]);
  // Ancien format (avant #594) : ni identifiant ni description ; un champ hostile est ignoré.
  await writeFile(fichier, JSON.stringify({ [cle]: { expire: enregistree.expire, dernier: enregistree.dernier, csrf: enregistree.csrf,
    appareil: '<script>'.repeat(10), origine: 'ailleurs' } }));
  const [ancienne] = creerAuth({ dossierDonnees: dossier, journal() {} }).listerSessions();
  assert.match(ancienne.id, /^[A-Za-z0-9_-]{16}$/);
  // L'identifiant créé pour l'ancien format est enregistré : il reste le même au démarrage suivant.
  assert.equal(creerAuth({ dossierDonnees: dossier, journal() {} }).listerSessions()[0].id, ancienne.id);
  assert.deepEqual({ ...ancienne, id: '' }, { id: '', courante: false, appareil: '', navigateur: '', origine: '', ip: '',
    depuis: avant.depuis, dernier: avant.dernier, verrouillee: false });
});

test('le rôle public n’expose ni la liste, ni la révocation, ni le verrou', async t => {
  const { origine, envoyer } = await montage(t, { role: 'public' });
  const cookie = 'nexus_session=fictif';
  for (const [method, chemin] of [['GET', SESSIONS], ['DELETE', SESSIONS + '/' + 'A'.repeat(16)], ['POST', AUTRES],
    ['POST', VERROU], ['POST', OUVRIR]]) {
    for (const options of [{}, { cookie, csrf: 'fictif', origin: origine }]) {
      const reponse = await envoyer(chemin, { method, ...options });
      // Lecture inconnue en 404, écriture refusée en 405 : le rôle public reste en lecture seule.
      assert.equal(reponse.status, method === 'GET' ? 404 : 405, method + ' ' + chemin);
      assert.equal((await reponse.text()).includes('sessions'), false);
    }
  }
});
