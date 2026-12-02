import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

const ETAT = '/admin/api/etat';
const VERROU = '/admin/api/prive/securite/verrouiller';
const OUVRIR = '/admin/api/prive/securite/deverrouiller';
const COMPTE = '/admin/api/prive/notifications/non-lues';
const CAMERA = '/admin/api/prive/camera/chambre/flux';

async function montage(t, options = {}) {
  const dossier = options.dossierDonnees ?? await mkdtemp(join(tmpdir(), 'iportail-verrou-session-'));
  const app = creerApplication({ role: 'prive', journal() {}, ...options, dossierDonnees: dossier, env: options.env ?? {} });
  const origine = await new Promise(resolve => app.admin.listen(0, '127.0.0.1', () =>
    resolve('http://127.0.0.1:' + app.admin.address().port)));
  const fermer = async () => {
    if (!app.admin.listening) return;
    await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
    await app.supervision.arreter();
    await app.arreterModules();
  };
  t.after(async () => {
    await fermer();
    if (!options.dossierDonnees) await rm(dossier, { recursive: true, force: true });
  });
  const session = () => {
    const { jeton } = app.auth.creerSession();
    const cookie = app.auth.nomCookie + '=' + jeton;
    return { cookie, csrf: app.auth.session({ headers: { cookie }, passif: true }).csrf };
  };
  const envoyer = (chemin, { method = 'GET', cookie, csrf, origin, corps, ...options } = {}) => fetch(origine + chemin, {
    method, ...options,
    headers: {
      ...(cookie && { cookie }), ...(csrf && { 'X-CSRF': csrf }), ...(origin && { origin }),
      ...(corps && { 'Content-Type': 'application/json' }),
    },
    ...(corps && { body: JSON.stringify(corps) }),
  });
  return { app, dossier, origine, fermer, session, envoyer };
}

test('le verrou protège les routes privées précoces, générales et des modules', async t => {
  const { app, origine, envoyer, session } = await montage(t);
  const admin = session(), autre = session();
  const post = (chemin, options = {}) => envoyer(chemin, { ...admin, method: 'POST', origin: origine, ...options });
  for (const [options, statut] of [[{ cookie: '' }, 401], [{ origin: '' }, 403], [{ origin: 'https://ailleurs.example' }, 403],
    [{ csrf: '' }, 403], [{ csrf: 'fictif' }, 403]]) {
    assert.equal((await post(VERROU, options)).status, statut);
    assert.equal((await post(OUVRIR, options)).status, statut);
  }
  assert.equal((await envoyer(VERROU, admin)).status, 405);
  assert.equal((await (await envoyer(ETAT, admin)).json()).verrouillee, false);
  for (let i = 0; i < 2; i++) {
    const reponse = await post(VERROU);
    assert.equal(reponse.status, 200);
    assert.equal(reponse.headers.get('set-cookie'), null);
    assert.deepEqual(await reponse.json(), { verrouillee: true });
  }
  assert.equal(app.auth.nombreSessions(), 2);
  const etat = await (await envoyer(ETAT, admin)).json();
  assert.equal(etat.verrouillee, true);
  assert.equal(etat.csrf, admin.csrf);
  assert.deepEqual(await (await envoyer(COMPTE, admin)).json(), { nonLues: 0 });
  assert.equal((await envoyer('/api/disposition', admin)).status, 200);
  const lectures = ['/admin/api/prive/modules', '/admin/api/prive/informations', '/admin/api/disposition',
    '/admin/api/prive/notifications/centre', '/admin/api/prive/notifications/historique', '/admin/api/prive/camera/liste'];
  for (const chemin of lectures) {
    const reponse = await envoyer(chemin, admin);
    assert.equal(reponse.status, 423, chemin);
    assert.equal(reponse.headers.get('cache-control'), 'no-store');
    assert.equal((await envoyer(chemin, autre)).status, 200, chemin);
  }
  assert.equal((await envoyer(COMPTE, { ...admin, method: 'HEAD' })).status, 423);
  assert.equal((await envoyer(OUVRIR, admin)).status, 423);
  assert.equal((await post(COMPTE)).status, 423);
  assert.equal((await post('/admin/api/prive/journal-connexions')).status, 423);
  assert.equal((await post('/admin/api/prive/notifications/pauses/serveur', { corps: { duree: 3600 } })).status, 423);
  assert.equal((await envoyer('/admin/api/disposition', { ...admin, method: 'PUT', origin: origine, corps: {} })).status, 423);
  for (let i = 0; i < 2; i++) assert.deepEqual(await (await post(OUVRIR)).json(), { verrouillee: false });
  for (const chemin of lectures) assert.equal((await envoyer(chemin, admin)).status, 200, chemin);
  assert.equal((await post(VERROU)).status, 200);
  assert.equal((await post('/admin/api/deconnexion')).status, 200);
  assert.equal((await post(OUVRIR)).status, 401);
  assert.equal((await envoyer(COMPTE, admin)).status, 401);
});

test('le mode local ne fournit pas de session de verrouillage', async t => {
  const { origine, envoyer } = await montage(t, { role: 'tout', env: { AUTH_DESACTIVEE: '1' } });
  assert.equal((await (await envoyer(ETAT)).json()).sansAuth, true);
  for (const chemin of [VERROU, OUVRIR]) {
    assert.equal((await envoyer(chemin, { method: 'POST', origin: origine, csrf: 'essai' })).status, 401);
  }
});

test('le verrou survit au redémarrage sans renouveler la session et expire à la même échéance', async t => {
  const premier = await montage(t);
  const admin = premier.session();
  const fichier = join(premier.dossier, 'sessions.json');
  const lire = async () => JSON.parse(await readFile(fichier, 'utf8'));
  const sauvegarde = await lire();
  const [[cle, ancienne]] = Object.entries(sauvegarde);
  delete ancienne.verrouillee;
  await premier.fermer();
  await writeFile(fichier, JSON.stringify(sauvegarde));
  const deuxieme = await montage(t, { dossierDonnees: premier.dossier });
  assert.equal((await (await deuxieme.envoyer(ETAT, admin)).json()).verrouillee, false);
  assert.equal((await deuxieme.envoyer(VERROU, { ...admin, method: 'POST', origin: deuxieme.origine })).status, 200);
  const verrouillee = await lire();
  assert.deepEqual(verrouillee, { [cle]: { ...ancienne, verrouillee: true } });
  await deuxieme.fermer();
  const troisieme = await montage(t, { dossierDonnees: premier.dossier });
  assert.equal((await (await troisieme.envoyer(ETAT, admin)).json()).verrouillee, true);
  assert.equal((await troisieme.envoyer(OUVRIR, { ...admin, method: 'POST', origin: troisieme.origine })).status, 200);
  assert.deepEqual(await lire(), { [cle]: { ...ancienne, verrouillee: false } });
  await troisieme.fermer();
  verrouillee[cle].expire = Date.now() - 1;
  await writeFile(fichier, JSON.stringify(verrouillee));
  const expiree = await montage(t, { dossierDonnees: premier.dossier });
  assert.equal((await expiree.envoyer(OUVRIR, { ...admin, method: 'POST', origin: expiree.origine })).status, 401);
  assert.equal((await (await expiree.envoyer(ETAT, admin)).json()).connecte, false);
});

test('une écriture de verrou impossible est signalée et laisse l’état précédent cohérent', async t => {
  const { dossier, origine, envoyer, session } = await montage(t);
  const admin = session();
  const blocage = join(dossier, 'sessions.json.tmp');
  await mkdir(blocage);
  assert.equal((await envoyer(VERROU, { ...admin, method: 'POST', origin: origine })).status, 503);
  assert.equal((await (await envoyer(ETAT, admin)).json()).verrouillee, false);
  await rmdir(blocage);
  assert.equal((await envoyer(VERROU, { ...admin, method: 'POST', origin: origine })).status, 200);
  await mkdir(blocage);
  assert.equal((await envoyer(OUVRIR, { ...admin, method: 'POST', origin: origine })).status, 503);
  assert.equal((await (await envoyer(ETAT, admin)).json()).verrouillee, true);
});

test('le verrou ferme un flux privé ouvert sans attendre de nouveaux octets', { timeout: 5000 }, async t => {
  const arret = Promise.withResolvers();
  const { origine, envoyer, session } = await montage(t, {
    env: { GO2RTC_EMBARQUE: '1', CAMERA_CHAMBRE_RTSP: 'rtsp://camera.invalid/flux' },
    creerGo2rtc: ({ cameras }) => ({
      cameras, origine: 'http://127.0.0.1:1986', async demarrer() {}, async arreter() {},
      async demander(_chemin, signal) {
        return new Response(new ReadableStream({
          start(controle) {
            controle.enqueue(Buffer.from('fragment fictif'));
            signal.addEventListener('abort', () => {
              controle.error(signal.reason);
              arret.resolve();
            }, { once: true });
          },
        }), { headers: { 'Content-Type': 'video/mp4' } });
      },
    }),
  });
  const admin = session();
  const flux = await envoyer(CAMERA, { ...admin, signal: AbortSignal.timeout(4000) });
  assert.equal(flux.status, 200);
  const lecteur = flux.body.getReader();
  assert.equal(Buffer.from((await lecteur.read()).value).toString(), 'fragment fictif');
  assert.equal((await envoyer(VERROU, { ...admin, method: 'POST', origin: origine })).status, 200);
  await arret.promise;
  await assert.rejects(lecteur.read(), { name: 'TypeError' });
  assert.equal((await envoyer(CAMERA, admin)).status, 423);
});
