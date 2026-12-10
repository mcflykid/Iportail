import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { once } from 'node:events';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Notifications GH-699', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'notifications-699-'));
let app;
try {
  let code;
  app = creerApplication({ dossierDonnees: dossier, role: 'prive', modulesActifs: ['notifications'],
    env: { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0' },
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
  assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = `http://127.0.0.1:${app.admin.address().port}`;
  const session = app.auth.creerSession();
  const date = new Date().setUTCHours(12, 0, 0, 0) - 86_400_000;
  const entree = (id, titre, extra = {}) => ({ id, titre, date: date - id, texte: '', type: 'conteneurs',
    source: 'conteneurs', nomSource: 'Conteneurs', gravite: 'info', lu: true, ...extra });
  const entrees = [entree(3, 'Ancienne'), entree(2, 'Récente'), entree(1, 'Unique', { type: 'vpn', source: 'reseau', nomSource: 'Réseau' }),
    entree(4, 'Connexion refusée', { source: 'securite', nomSource: 'Sécurité', type: 'refus', securite: true })];

  for (const moteur of ['chromium', 'webkit']) {
    const navigateur = await playwright[moteur].launch(moteur === 'chromium'
      ? { executablePath: process.env.CHROMIUM_BIN || undefined, args: argumentsChromium() } : {});
    try {
      for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]]) {
        const contexte = await navigateur.newContext({ viewport: { width, height }, hasTouch: width < 1000 });
        try {
          await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
          await contexte.route('**/*', async (route) => {
            const req = route.request(), url = new URL(req.url());
            if (url.origin !== origine) return route.fulfill({ json: {} });
            if (url.pathname === '/admin/api/prive/notifications/historique') return route.fulfill({ json: { entrees, pauses: [] } });
            return route.continue();
          });
          const page = await contexte.newPage();
          await page.goto(origine + '/');
          await page.locator('body.pret.session-ouverte').waitFor();
          await page.evaluate(() => document.querySelector('dialog.nouveautes-feuille[open]')?.close());
          await page.locator('dialog.nouveautes-feuille[open]').waitFor({ state: 'hidden' });
          for (const mode of ['plein-ecran', 'fenetres']) {
            for (const colorScheme of ['light', 'dark']) {
              for (const reducedMotion of ['no-preference', 'reduce']) {
                const ou = `${moteur} ${width} ${mode} ${colorScheme} ${reducedMotion}`;
                await page.emulateMedia({ colorScheme, reducedMotion });
                await page.evaluate(async ({ mode, colorScheme }) => {
                  localStorage.setItem('nexus-ouverture-apps', mode);
                  document.body.classList.toggle('sombre', colorScheme === 'dark');
                  document.querySelector('dialog.nouveautes-feuille[open]')?.close();
                  const { ouvrirApp } = await import('/app/modules/notifications/notifications.js');
                  ouvrirApp();
                }, { mode, colorScheme });
                const appNotif = page.locator('.notifications-fenetre[open]');
                const pile = appNotif.locator('.notif-carte[aria-expanded="false"]');
                const menu = appNotif.locator('.notif-menu');
                const carte = (titre) => appNotif.locator('.notif-carte', { hasText: titre });
                const focus = () => page.evaluate(() => document.activeElement.dataset.focus);
                await pile.waitFor({ timeout: 5000 }).catch(async (erreur) => {
                  const etat = await appNotif.locator('.notif-liste').allTextContents();
                  throw new Error(`${ou} : ${etat.join(' ')}`, { cause: erreur });
                });
                await page.waitForFunction(() => Boolean(document.querySelector('link[href*="/notifications/notifications.css"]')?.sheet));
                assert.equal(await appNotif.evaluate((el) => el.classList.contains('app-plein-ecran')), mode === 'plein-ecran');
                assert.equal(await pile.locator('.notif-titre').textContent(), 'Récente');
                assert.equal(await pile.locator('.notif-autres').textContent(), '1 autre');
                const cle = await pile.getAttribute('data-focus');
                await pile.press('Enter');
                assert.deepEqual(await appNotif.locator('.notif-depliee .notif-titre').allTextContents(), ['Récente', 'Ancienne']);
                assert.equal(await focus(), 'n-2', ou);
                await appNotif.getByRole('button', { name: 'Réduire' }).press('Enter');
                assert.equal(await focus(), cle, ou);

                // Menu : clic droit, puis Échap ferme le menu seul et rend le focus ; sécurité sans effacement ni pause.
                await carte('Connexion refusée').click({ button: 'right' });
                await menu.getByRole('menuitem', { name: 'Ouvrir le Journal' }).waitFor();
                assert.equal(await menu.getByRole('menuitem').count(), 1, ou);
                const boite = await menu.boundingBox();
                assert.ok(boite.x >= 0 && boite.y >= 0 && boite.x + boite.width <= width && boite.y + boite.height <= height, `${ou} : menu à l’écran`);
                await page.keyboard.press('Escape');
                await menu.waitFor({ state: 'hidden' });
                assert.equal(await appNotif.count(), 1, `${ou} : Échap ne ferme pas l’app`);
                assert.equal(await focus(), 'n-4', ou);

                // « ⋯ » : le menu se parcourt aux flèches.
                const plus = appNotif.getByRole('button', { name: 'Actions : Unique' });
                await plus.press('Enter');
                await page.keyboard.press('ArrowDown');
                assert.equal(await page.evaluate(() => document.activeElement.getAttribute('role')), 'menuitem');
                await page.keyboard.press('Escape');
                assert.equal(await focus(), 'plus-n-1', ou);

                // Appui long : le menu s’ouvre et le relâchement ne le referme pas.
                const zone = await carte('Unique').boundingBox();
                await page.mouse.move(zone.x + 60, zone.y + 20);
                await page.mouse.down();
                await menu.getByRole('menuitem', { name: 'Effacer' }).waitFor();
                await page.mouse.up();
                assert.equal(await menu.isVisible(), true, `${ou} : menu après appui long`);
                await page.keyboard.press('Escape');

                // Balayage : la carte découvre « Effacer », qui reste annulable.
                await page.mouse.move(zone.x + zone.width - 80, zone.y + 20);
                await page.mouse.down();
                await page.mouse.move(zone.x + zone.width - 200, zone.y + 22, { steps: 6 });
                await page.mouse.up();
                await appNotif.locator('.notif-glisser-effacer:visible').click();
                assert.equal(await carte('Unique').count(), 0, ou);
                await appNotif.getByRole('button', { name: 'Annuler' }).click();
                assert.equal(await carte('Unique').count(), 1, ou);
                await carte('Unique').press('Delete');
                assert.equal(await carte('Unique').count(), 0, ou);
                await page.keyboard.press('ControlOrMeta+z');
                assert.equal(await carte('Unique').count(), 1, ou);

                assert.equal(await appNotif.locator('.notif-liste').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, ou);
                assert.equal(await appNotif.evaluate((el) => /\bnull\b/.test(el.textContent)), false, ou);
                if (process.env.NOTIFICATIONS_CAPTURES && mode === 'plein-ecran' && reducedMotion === 'reduce') {
                  await page.screenshot({ path: join(process.env.NOTIFICATIONS_CAPTURES, `${moteur}-${width}-${colorScheme}.png`) });
                  await carte('Unique').click({ button: 'right' });
                  await page.screenshot({ path: join(process.env.NOTIFICATIONS_CAPTURES, `${moteur}-${width}-${colorScheme}-menu.png`) });
                  await page.keyboard.press('Escape');
                }
                await appNotif.evaluate((el) => el.close());
                await appNotif.waitFor({ state: 'detached' });
                console.log(ou, 'OK');
              }
            }
          }
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  if (app?.admin.listening) { app.admin.closeAllConnections(); await new Promise((resolve) => app.admin.close(resolve)); }
  await app?.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
