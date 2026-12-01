import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE) : 'playwright');
const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-camera-'));
const app = creerApplication({ dossierDonnees, role: 'tout', env: { DEV: '1' }, journal() {} });
const session = app.auth.creerSession();
try {
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const accueil = await fetch(origine + '/admin/', { headers: { cookie } });
  const politique = accueil.headers.get('Content-Security-Policy');
  for (const [width, height] of [[402, 874], [820, 1180], [1920, 1080]]) {
    for (const colorScheme of ['light', 'dark']) {
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 1000 });
      try {
        await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
        await contexte.addInitScript(() => {
          if (!location.pathname.endsWith('/camera/visionneuse')) return;
          const client = {
            remoteUsers: [{
              uid: 13, hasVideo: true, videoTrack: {
                getMediaStreamTrack: () => document.createElement('canvas').captureStream(10).getVideoTracks()[0],
              },
            }],
            on() {}, removeAllListeners() {}, setEncryptionConfig() {},
            async join() {}, async leave() {}, async subscribe() {},
          };
          globalThis.AgoraRTC = { setLogLevel() {}, disableLogUpload() {}, createClient: () => client };
        });
        const page = await contexte.newPage();
        const sorties = [];
        await page.route('**/*', route => {
          if (route.request().url().startsWith(origine + '/')) return route.continue();
          sorties.push(new URL(route.request().url()).hostname);
          return route.abort();
        });
        await page.route('**/recette-camera', route => route.fulfill({
          contentType: 'text/html', headers: { 'Content-Security-Policy': politique },
          body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<link rel="stylesheet" href="/app/modules/atelier3d/atelier3d.css">' +
            '<button type="button">Afficher la caméra</button>',
        }));
        await page.route('**/camera/visionneuse', async route => {
          const reponse = await route.fetch();
          let body = await reponse.text();
          // Le récepteur réel utilise le SDK fictif posé au démarrage de ce document.
          body = body.replace(/<script defer src="[^"]+"\s+integrity="[^"]+"><\/script>/, '');
          return route.fulfill({ response: reponse, body });
        });
        await page.goto(origine + '/recette-camera');
        await page.evaluate(async () => {
          const { creerVisionneuseCamera } = await import('/app/modules/atelier3d/visionneuse-camera.js');
          const appels = window.appelsCamera = [];
          const camera = creerVisionneuseCamera({
            autorise: () => true,
            obtenir: async () => {
              appels.push('obtenir');
              return { appid: 'a'.repeat(32), channel: 'fictif', rtc_token: 'fictif', client_uid: 12, printer_uid: 13,
                encryption_mode: 'aes-128-gcm2', encryption_key: 'fictive', encryption_kdf_salt: 'AAAA', duree_s: 30 };
            },
            liberer: async () => { appels.push('liberer'); },
          });
          document.body.append(camera.dialogue);
          document.querySelector('button').addEventListener('click', event => camera.ouvrir('a'.repeat(32), event.currentTarget));
        });
        const ouvrir = page.getByRole('button', { name: 'Afficher la caméra' });
        assert.equal(await page.locator('iframe').count(), 0);
        await ouvrir.click();
        const boite = page.getByRole('dialog', { name: 'Caméra de la Kobra S1' });
        await boite.getByText('Caméra en direct', { exact: true }).waitFor();
        await boite.frameLocator('iframe').locator('video:not([hidden])').waitFor();
        assert.equal(await boite.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        await boite.getByRole('button', { name: 'Fermer' }).click();
        await boite.waitFor({ state: 'hidden' });
        assert.equal(await page.locator('iframe').count(), 0);
        assert.equal(await ouvrir.evaluate(n => n === document.activeElement), true);
        assert.deepEqual(await page.evaluate(() => window.appelsCamera), ['obtenir', 'liberer']);
        assert.deepEqual(sorties, []);
        console.log(width + ' × ' + height + ' ' + colorScheme + ' · OK');
      } finally { await contexte.close(); }
    }
  }
} finally {
  await navigateur.close();
  await app.arreterModules();
  await new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); });
  await rm(dossierDonnees, { recursive: true, force: true });
}
