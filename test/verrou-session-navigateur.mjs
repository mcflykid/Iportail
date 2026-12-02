// Portail complet sur un volume fictif, avec les routes de session et leurs gardes réelles.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Verrou de session', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-verrou-navigateur-'));
const app = creerApplication({ role: 'prive', dossierDonnees: dossier, env: {}, journal() {} });
const ETAT = '/admin/api/etat';
const DISPOSITION = '/admin/api/disposition';
const CENTRE = '/admin/api/prive/notifications/centre';
const NON_LUES = '/admin/api/prive/notifications/non-lues';
const VERROU = '/admin/api/prive/securite/verrouiller';
const OUVRIR = '/admin/api/prive/securite/deverrouiller';
const formats = [[1440, 900], [900, 1180], [390, 844]];
const { expect } = playwright;

try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  for (const moteur of ['chromium', 'webkit']) {
    const navigateur = await playwright[moteur].launch();
    try {
      for (const [width, height] of formats) for (const colorScheme of ['light', 'dark']) {
        const contexte = await navigateur.newContext({
          viewport: { width, height }, colorScheme, hasTouch: width < 600, reducedMotion: 'reduce',
        });
        try {
          const { jeton } = app.auth.creerSession();
          await contexte.addInitScript(({ hote, sansCanal }) => {
            if (location.origin !== hote) return;
            sessionStorage.setItem('iportail-verrou', '1');
            if (sansCanal) window.BroadcastChannel = undefined;
          }, { hote: origine, sansCanal: width === 390 && colorScheme === 'dark' });
          await contexte.addCookies([{ name: app.auth.nomCookie, value: jeton, url: origine, httpOnly: true }]);
          await contexte.route(origine + '/admin/api/prive/securite/nouveautes', r => r.fulfill({ json: { lignes: [] } }));
          await contexte.route(origine + NON_LUES, async r => {
            const reponse = await r.fetch();
            assert.equal(reponse.status(), 200);
            assert.deepEqual(Object.keys(await reponse.json()), ['nonLues']);
            await r.fulfill({ response: reponse, json: { nonLues: 2 } });
          });
          const page = await contexte.newPage(), autre = await contexte.newPage();
          const erreurs = [];
          for (const onglet of [page, autre]) onglet.on('pageerror', e => erreurs.push(e.message));
          await page.goto(origine);
          await autre.goto(origine);
          const accueil = onglet => onglet.locator('body');
          const ecran = onglet => onglet.getByRole('dialog', { name: 'Portail verrouillé' });
          await expect(accueil(page)).toHaveClass(/session-ouverte/);
          await expect(accueil(autre)).toHaveClass(/session-ouverte/);
          await expect(ecran(page)).toHaveCount(0);
          const initial = await contexte.request.get(origine + ETAT).then(r => r.json());
          assert.equal(initial.verrouillee, false);

          const avecEditeur = width === 1440 && colorScheme === 'dark';
          if (avecEditeur) {
            await autre.locator('#cadenas').click();
            await expect(accueil(autre)).toHaveClass(/(?:^|\s)edition(?:\s|$)/);
          }

          const centre = page.waitForResponse(r => r.url() === origine + CENTRE && r.ok());
          await page.locator('#bouton-notifications').click();
          await centre;
          await page.keyboard.press('Escape');
          const verrou = page.waitForResponse(r => r.url() === origine + VERROU && r.ok());
          if (width === 1440) {
            await page.getByRole('button', { name: 'Centre de contrôle', exact: true }).click();
            await page.getByRole('button', { name: 'Verrouiller le portail' }).click();
          } else await page.keyboard.press('v');
          await verrou;
          await expect(ecran(page)).toBeVisible();
          await expect(ecran(autre)).toBeVisible();
          if (avecEditeur) await expect(accueil(autre)).not.toHaveClass(/(?:^|\s)edition(?:\s|$)/);
          await expect(ecran(page).getByText('2 notifications', { exact: true })).toBeVisible();
          assert.equal((await contexte.request.get(origine + DISPOSITION)).status(), 423);
          assert.equal((await contexte.request.get(origine + ETAT).then(r => r.json())).csrf, initial.csrf);
          await page.keyboard.press('Escape');
          await expect(ecran(page)).toBeVisible();
          const taille = await ecran(page).boundingBox();
          assert.ok(taille.width >= width - 1 && taille.height >= height - 1);
          await page.keyboard.press('Tab');
          assert.ok(await ecran(page).evaluate(d => d.contains(document.activeElement)));

          const lecturesPrivees = [];
          page.on('request', r => {
            if ([origine + DISPOSITION, origine + CENTRE].includes(r.url())) lecturesPrivees.push(r.url());
          });
          await page.reload();
          await expect(ecran(page)).toBeVisible();
          const reprendre = ecran(page).getByRole('button', { name: 'Ouvrir', exact: true });
          await expect(reprendre).toBeFocused();
          await expect(ecran(page).getByText('2 notifications', { exact: true })).toBeVisible();
          assert.deepEqual(lecturesPrivees, []);

          await page.route(origine + OUVRIR, r => {
            const entetes = r.request().headers();
            delete entetes['x-csrf'];
            return r.continue({ headers: entetes });
          }, { times: 1 });
          const refus = page.waitForResponse(r => r.url() === origine + OUVRIR && r.status() === 403);
          await page.keyboard.press('Enter');
          await refus;
          await expect(ecran(page).getByRole('alert')).toHaveText('Impossible d’ouvrir le portail. Réessayez.');
          await expect(reprendre).toBeFocused();
          await expect(ecran(autre)).toBeVisible();
          if (width < 600) {
            await ecran(page).evaluate((d) => {
              d.dispatchEvent(Object.assign(new Event('touchstart'), { touches: [{ clientY: 400 }] }));
              d.dispatchEvent(Object.assign(new Event('touchend'), { changedTouches: [{ clientY: 250 }] }));
            });
          } else await page.keyboard.press('Enter');
          await expect(ecran(page)).toHaveCount(0);
          await expect(accueil(page)).toHaveClass(/session-ouverte/);
          await expect(ecran(autre)).toHaveCount(0);
          await expect(accueil(autre)).toHaveClass(/session-ouverte/);
          const ouverte = await contexte.request.get(origine + ETAT).then(r => r.json());
          assert.equal(ouverte.verrouillee, false);
          assert.equal(ouverte.csrf, initial.csrf);

          // Un verrou posé hors de l'interface ne prévient aucun onglet.
          assert.equal((await contexte.request.post(origine + VERROU, { headers: { Origin: origine, 'X-CSRF': initial.csrf } })).status(), 200);
          const retour = await page.evaluate(async () => {
            const { api } = await import('/app/connexion.js');
            return (await api('prive/notifications/centre')).statut;
          });
          assert.equal(retour, 423);
          await expect(ecran(page)).toBeVisible();
          await expect(ecran(autre)).toBeVisible();
          await expect(ecran(page).getByText('2 notifications', { exact: true })).toBeVisible();
          await expect(ecran(autre).getByText('2 notifications', { exact: true })).toBeVisible();
          app.auth.fermer(jeton);
          const expiree = page.waitForResponse(r => r.url() === origine + OUVRIR && r.status() === 401);
          await reprendre.click();
          await expiree;
          await expect(ecran(page)).toHaveCount(0);
          await expect(accueil(page)).not.toHaveClass(/session-ouverte/);
          assert.deepEqual(erreurs, []);
          console.log(moteur, width + '×' + height, colorScheme, '· verrou, rechargement, refus, reprise, 423 et onglets');
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  if (app.admin.listening) await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
  await app.supervision.arreter();
  await app.arreterModules();
  await rm(dossier, { recursive: true, force: true });
}
