import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE) : 'playwright');
const maison = process.argv.includes('--maison');
const desactive = process.argv.includes('--sans-atelier');
const omis = process.argv.includes('--atelier-omis');
const sansAtelier = desactive || omis;
const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-camera-'));
const racineModules = omis ? join(dossierDonnees, 'modules') : undefined;
if (omis) {
  await mkdir(racineModules);
  await cp(new URL('../../maison/', import.meta.url), join(racineModules, 'maison'), { recursive: true });
}
const app = creerApplication({ dossierDonnees, role: 'tout',
  racineModules, env: { DEV: '1', ...(desactive && { MODULES_DESACTIVES: 'atelier3d' }) }, journal() {} });
const session = app.auth.creerSession();
try {
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const accueil = await fetch(origine + '/', { headers: { cookie } });
  const politique = accueil.headers.get('Content-Security-Policy');
  const versionWeb = (await accueil.text()).match(/\/app\/main\.js(\?v=[^"]+)/)[1];
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  const tailles = maison ? [[402, 874], [744, 1133], [1024, 768], [1280, 800]] : [[402, 874], [820, 1180], [1920, 1080]];
  for (const [width, height] of tailles) {
    for (const colorScheme of ['light', 'dark']) {
      const tactile = width <= 1024;
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: tactile });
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
        page.setDefaultTimeout(7500);
        const sorties = [];
        const cheminsAtelier = [];
        page.on('request', r => {
          const chemin = new URL(r.url()).pathname;
          if (chemin.includes('/atelier3d/')) cheminsAtelier.push(chemin);
        });
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin === origine) return route.continue();
          sorties.push(url.hostname || url.protocol);
          return route.abort();
        });
        await page.route('**/recette-camera', route => route.fulfill({
          contentType: 'text/html', headers: { 'Content-Security-Policy': politique },
          body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<link rel="icon" href="/assets/icons/portail.png">' +
            '<link rel="stylesheet" href="/app/jetons.css' + versionWeb + '"><link rel="stylesheet" href="/app/style.css' + versionWeb + '">' +
            '<body class="session-ouverte' + (colorScheme === 'dark' ? ' sombre' : '') + '"><main id="pages" tabindex="-1">' +
            '<button id="ouvrir" type="button">Ouvrir</button></main>',
        }));
        const appels = [];
        const id = 'a'.repeat(32);
        const entrees = [];
        await page.route('**/admin/api/prive/camera/liste', route => route.fulfill({ json: { cameras: ['chambre', 'bureau'] } }));
        await page.route(/\/admin\/api\/prive\/camera\/(?:chambre|bureau)$/, route => route.fulfill({
          contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>',
        }));
        await page.route(origine + '/admin/api/prive/atelier3d/**', async route => {
          const requete = route.request();
          const action = new URL(requete.url()).pathname.split('/atelier3d/')[1];
          if (action === 'camera/visionneuse') {
            const reponse = await route.fetch();
            let body = await reponse.text();
            // Le récepteur réel utilise le SDK fictif posé au démarrage de ce document.
            body = body.replace(/<script defer src="[^"]+"\s+integrity="[^"]+"><\/script>/, '');
            return route.fulfill({ response: reponse, body });
          }
          if (action === 'etat') return route.fulfill({ json: {
            etat: 'disponible', commandes_actives: false, camera_disponible: true,
            imprimante: id, imprimantes: [{ id, nom: 'Kobra S1 fictive' }],
            machine: {}, ace: { boitiers: [] }, version: '0.2.31',
          } });
          if (action === 'commandes/journal') return route.fulfill({ json: { actives: false, journal: entrees } });
          if (action === 'camera/ouvrir' || action === 'camera/fermer') {
            assert.equal(requete.method(), 'POST');
            assert.equal(requete.headers()['x-csrf'], csrf);
            const corps = requete.postDataJSON();
            assert.match(corps.lecteur, /^[a-f0-9]{32}$/);
            if (action === 'camera/ouvrir') {
              assert.deepEqual(corps, { imprimante: id, lecteur: corps.lecteur });
              appels.push('obtenir');
              entrees.push({ action: 'ouvrir-camera', resultat: 'acceptee', date: Date.now() });
              return route.fulfill({ json: { etat: 'ouverte', session: {
                appid: 'a'.repeat(32), channel: 'fictif', rtc_token: 'fictif', client_uid: 12, printer_uid: 13,
                encryption_mode: 'aes-128-gcm2', encryption_key: 'fictive', encryption_kdf_salt: 'AAAA', duree_s: 30,
              } } });
            }
            assert.deepEqual(corps, { lecteur: corps.lecteur });
            appels.push('liberer');
            entrees.push({ action: 'fermer-camera', resultat: 'acceptee', date: Date.now() });
            return route.fulfill({ json: { etat: 'fermee' } });
          }
          return route.fulfill({ json: {} });
        });
        await page.goto(origine + '/recette-camera');
        await page.evaluate(async ({ csrf, versionWeb, maison }) => {
          const { setCsrf } = await import('/app/connexion.js' + versionWeb);
          setCsrf(csrf);
          const source = document.querySelector('#ouvrir');
          if (maison) {
            const { definirModules } = await import('/app/modules-apps.js' + versionWeb);
            const disposition = await (await fetch('/admin/api/disposition')).json();
            definirModules(disposition.modulesActifs);
            const { ouvrirMaison } = await import('/app/modules/maison/maison.js' + versionWeb);
            source.addEventListener('click', () => ouvrirMaison({ source, onglet: 'Caméras' }));
          } else {
            const { ouvrirApp } = await import('/app/modules/atelier3d/atelier3d.js' + versionWeb);
            source.addEventListener('click', () => ouvrirApp({ source, autorise: () => true }));
          }
        }, { csrf, versionWeb, maison });
        await page.getByRole('button', { name: 'Ouvrir', exact: true }).click();
        const ouvrir = page.getByRole('button', { name: maison ? 'Imprimante 3D : ouvrir le direct' : 'Afficher la caméra' });
        if (maison) {
          const chambre = page.getByRole('button', { name: 'Chambre : ouvrir le direct' });
          await chambre.waitFor();
          if (!sansAtelier) await ouvrir.waitFor();
          else assert.equal(await ouvrir.count(), 0);
          const grille = page.locator('.maison-camera');
          const tuiles = await grille.locator(':scope > .carte').evaluateAll(cartes => cartes.map(carte =>
            ({ nom: carte.querySelector('h3').textContent, y: carte.getBoundingClientRect().top })));
          assert.deepEqual(tuiles.map(t => t.nom), sansAtelier ? ['Chambre', 'Bureau'] : ['Chambre', 'Imprimante 3D', 'Bureau']);
          if (width >= 1024) assert.ok(tuiles.every(({ y }) => Math.abs(y - tuiles[0].y) < 1));
          if (width >= 744) {
            assert.ok(await grille.evaluate(n => {
              const contenu = n.closest('.maison-contenu');
              return contenu.scrollHeight <= contenu.clientHeight + 1;
            }));
          }
          assert.deepEqual(appels, []);
          if (sansAtelier) {
            assert.deepEqual(sorties, []);
            assert.deepEqual(cheminsAtelier, []);
            console.log(width + ' × ' + height + ' ' + colorScheme + ' · Atelier absent ou désactivé · OK');
            continue;
          }
          await page.getByText('Caméra disponible', { exact: true }).waitFor();
        }
        assert.equal(await page.locator('iframe').count(), 0);
        if (maison && tactile) await ouvrir.tap();
        else await ouvrir.click();
        const boite = page.getByRole('dialog', { name: 'Caméra de la Kobra S1' });
        await boite.getByText('Caméra en direct', { exact: true }).waitFor();
        await boite.frameLocator('iframe').locator('video:not([hidden])').waitFor();
        assert.equal(await boite.evaluate(n => n.scrollWidth <= n.clientWidth), true);
        const fermeture = page.waitForResponse(r => r.url().endsWith('/camera/fermer'));
        await boite.getByRole('button', { name: 'Fermer' }).click();
        await fermeture;
        await boite.waitFor({ state: 'hidden' });
        assert.equal(await page.locator('iframe').count(), 0);
        assert.equal(await ouvrir.evaluate(n => n === document.activeElement), true);
        if (!maison) {
          await page.getByText('Journal des commandes', { exact: true }).click();
          await page.getByText('Arrêt caméra · Reçue par Anycubic', { exact: true }).waitFor();
        }
        assert.deepEqual(appels, ['obtenir', 'liberer']);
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
