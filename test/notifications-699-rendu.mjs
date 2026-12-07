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
  const entrees = [entree(3, 'Ancienne'), entree(2, 'Récente'), entree(1, 'Unique', { type: 'vpn' }),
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
                await page.emulateMedia({ colorScheme, reducedMotion });
                await page.evaluate(async ({ mode, colorScheme }) => {
                  localStorage.setItem('nexus-ouverture-apps', mode);
                  document.body.classList.toggle('sombre', colorScheme === 'dark');
                  document.querySelector('dialog.nouveautes-feuille[open]')?.close();
                  const { ouvrirApp } = await import('/app/modules/notifications/notifications.js');
                  ouvrirApp();
                }, { mode, colorScheme });
                const appNotif = page.locator('.notifications-fenetre[open]');
                const pile = appNotif.locator('.notif-carte[data-pile]');
                const detail = appNotif.locator('.notif-detail');
                const chrono = detail.locator('.notif-chrono');
                await pile.waitFor({ timeout: 5000 }).catch(async (erreur) => {
                  const etat = await appNotif.locator('.notif-liste').allTextContents();
                  throw new Error(`${moteur} ${width} ${mode} : ${etat.join(' ')}`, { cause: erreur });
                });
                await page.waitForFunction(() => Boolean(document.querySelector('link[data-notifications-style]')?.sheet));
                assert.equal(await appNotif.evaluate((el) => el.classList.contains('app-plein-ecran')), mode === 'plein-ecran');
                assert.equal(await pile.locator('.notif-titre').textContent(), 'Récente');
                assert.equal(await pile.locator('.notif-autres').textContent(), '1 autre');
                const mouvement = await pile.evaluate((carte) => {
                  const detail = carte.closest('dialog').querySelector('.notif-detail');
                  carte.focus();
                  carte.click();
                  return { visible: getComputedStyle(detail).display !== 'none', animations: detail.getAnimations().length };
                });
                assert.deepEqual(mouvement, { visible: true, animations: reducedMotion === 'reduce' ? 0 : 1 });
                assert.deepEqual(await chrono.locator('li b').allTextContents(), ['Récente', 'Ancienne']);
                assert.equal(await pile.getAttribute('aria-expanded'), 'true');
                const compact = width <= 760;
                const cible = await pile.getAttribute('data-focus');
                assert.equal(await page.evaluate(() => document.activeElement.dataset.focus), compact ? 'retour' : cible);
                if (compact) await detail.getByRole('button', { name: 'Notifications', exact: true }).tap();
                else await pile.press('Enter');
                await chrono.waitFor({ state: 'detached' });
                assert.equal(await pile.getAttribute('aria-expanded'), 'false');
                assert.equal(await page.evaluate(() => document.activeElement.dataset.focus), cible);
                await appNotif.locator('.notif-carte', { hasText: 'Unique' }).click();
                assert.deepEqual(await chrono.locator('li b').allTextContents(), ['Unique']);
                if (compact) await detail.getByRole('button', { name: 'Notifications', exact: true }).tap();
                else await appNotif.locator('.notif-carte', { hasText: 'Unique' }).press('Enter');
                await chrono.waitFor({ state: 'detached' });
                await appNotif.locator('.notif-carte[data-securite]').click();
                assert.deepEqual(await chrono.locator('li b').allTextContents(), ['Connexion refusée']);
                assert.equal(await detail.getByRole('button', { name: 'Ouvrir le Journal' }).count(), 1);
                assert.equal(await detail.locator('[data-focus="effacer"], [data-focus^="pause-"]').count(), 0);
                assert.equal(await appNotif.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
                await appNotif.evaluate((el) => el.close());
                await appNotif.waitFor({ state: 'detached' });
                console.log(moteur, width, mode, colorScheme, reducedMotion, 'OK');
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
