import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

const ecouter = (serveur) => new Promise((resolve) =>
  serveur.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + serveur.address().port)));
const fermer = (serveur) => new Promise((resolve) => { serveur.close(resolve); serveur.closeAllConnections(); });

test('plusieurs caméras, accès privé et limites sur les flux MP4', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-camera-'));
  const appels = [];
  const amont = createServer((req, res) => {
    const nom = new URL(req.url, 'http://localhost').searchParams.get('src');
    appels.push(nom);
    if (nom === 'garage') return res.writeHead(302, { Location: '/autre' }).end();
    if (nom === 'entree') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('factice');
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    res.write('mp4-factice');
  });
  const adresse = await ecouter(amont);
  const rtsp = 'rtsp://camera.invalid/flux';
  const env = { ROLE: 'prive', GO2RTC_EMBARQUE: '1',
    CAMERA_CHAMBRE_RTSP: rtsp, CAMERA_SALON_RTSP: rtsp, CAMERA_GARAGE_RTSP: rtsp, CAMERA_ENTREE_RTSP: rtsp };
  const app = creerApplication({ dossierDonnees: dossier, env, dureeFluxCamera: 350, journal() {},
    creerGo2rtc: ({ cameras }) => ({ cameras, origine: adresse, async demarrer() {}, async arreter() {},
      demander: (chemin, signal) => fetch(adresse + chemin, { signal, redirect: 'error' }),
    }) });
  const sansSession = creerApplication({ dossierDonnees: join(dossier, 'anonyme'), env: {}, journal() {} });
  const admin = await ecouter(app.admin);
  const publicSeul = creerApplication({ dossierDonnees: dossier, role: 'public', env: {}, journal() {} });
  const publicUrl = await ecouter(publicSeul.publique);
  const anonyme = await ecouter(sansSession.admin);
  t.after(async () => {
    await Promise.all([amont, app.admin, publicSeul.publique, sansSession.admin].map(fermer));
    await app.supervision.arreter(); await sansSession.supervision.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  const chemin = '/admin/api/prive/camera/';
  const { jeton } = app.auth.creerSession();
  const lire = (r) => fetch(admin + chemin + r, { headers: { Cookie: app.auth.nomCookie + '=' + jeton } });
  assert.equal((await fetch(anonyme + chemin + 'salon/flux')).status, 401);
  assert.equal((await fetch(publicUrl + chemin + 'salon/flux')).status, 404);
  assert.equal((await lire('inconnue/flux')).status, 404);
  assert.deepEqual(await (await lire('liste')).json(), { cameras: ['chambre', 'entree', 'garage', 'salon'] });

  assert.equal((await lire('garage/flux')).status, 503);
  assert.equal((await lire('entree/flux')).status, 503);
  const chambre = await lire('flux'), salon = await lire('salon/flux');
  assert.equal(chambre.status, 200); assert.equal(salon.status, 200);
  assert.match(chambre.headers.get('cache-control'), /no-store/);
  assert.equal(chambre.headers.get('location'), null);
  assert.equal(chambre.headers.get('content-type'), 'video/mp4');
  assert.equal((await lire('chambre/flux')).status, 429);
  assert.equal((await lire('garage/flux')).status, 429);
  assert.deepEqual(appels, ['garage', 'entree', 'chambre', 'salon']);
  await assert.rejects(chambre.text());
  await assert.rejects(salon.text());
  assert.equal((await lire('garage/flux')).status, 503);
});
