import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../server/index.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Centres de session', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-centres-'));
let code;
const application = creerApplication({
  role: 'unique', dossierDonnees, env: { EXIGER_2FA: '0' },
  sources: {}, sourcesPrivees: { lire: async () => ({}) },
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
});
const serveur = application.admin;
const estCentre = (url) => /^\/app\/centre-(controle|notifications)\.js$/.test(new URL(url).pathname);

try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  const session = { name: application.auth.nomCookie, value: application.auth.creerSession().jeton, url: origine, httpOnly: true };

  for (const moteur of [chromium, webkit]) {
    const navigateur = await moteur.launch();
    try {
      const visiteur = await navigateur.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true });
      await visiteur.route('**/*', route => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
      const accueil = await visiteur.newPage();
      accueil.setDefaultTimeout(8000);
      const demandes = [];
      accueil.on('request', r => { if (estCentre(r.url())) demandes.push(new URL(r.url()).pathname); });
      await accueil.goto(origine);
      await accueil.locator('#pages .page').first().waitFor({ state: 'attached' });
      await accueil.waitForLoadState('networkidle');
      assert.deepEqual(demandes, [], 'les centres privés ne sont pas téléchargés en visiteur');
      await visiteur.close();

      const prive = await navigateur.newContext({ viewport: { width: 1194, height: 834 }, colorScheme: 'light', reducedMotion: 'reduce' });
      await prive.addCookies([session]);
      await prive.route('**/*', route => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
      const page = await prive.newPage();
      page.setDefaultTimeout(8000);
      let relacher;
      const attente = new Promise(resolve => { relacher = resolve; });
      await page.route(url => estCentre(url.href), async route => { await attente; await route.continue(); });
      const scripts = [page.waitForRequest(/\/centre-controle\.js\b/), page.waitForRequest(/\/centre-notifications\.js\b/)];
      const requetesNotif = [];
      page.on('request', r => {
        const chemin = new URL(r.url()).pathname;
        if (chemin.startsWith('/admin/api/prive/notifications/')) requetesNotif.push(chemin);
      });
      try {
        await page.goto(origine, { waitUntil: 'domcontentloaded' });
        await page.locator('body.session-ouverte').waitFor({ state: 'attached' });
        await Promise.all(scripts);
        await page.evaluate(() => dispatchEvent(new Event('session-expiree')));
        await page.locator('body.session-ouverte').waitFor({ state: 'detached' });
      } finally { relacher(); }
      await page.waitForLoadState('networkidle');
      assert.equal(await page.locator('#bouton-centre-controle').count(), 0);
      assert.equal(await page.locator('#bouton-notifications').count(), 0);
      assert.equal(requetesNotif.length, 0);

      await page.reload();
      const controle = page.locator('#bouton-centre-controle');
      const notifications = page.locator('#centre-notifications[open]');
      for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
        await page.setViewportSize(viewport);
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme });
          await controle.waitFor();
          await controle.focus();
          assert.ok(await controle.evaluate(bouton => bouton === document.activeElement));
          await controle.click();
          await page.locator('#centre-controle[open]').waitFor();
          assert.equal(await page.locator('#centre-controle [data-tuile="notifications"]').count(), 0, 'plus de tuile Notifications');
          await page.keyboard.press('Escape');
          await page.locator('#centre-controle').waitFor({ state: 'detached' });
          // Accès de remplacement : bouton date et heure, puis touche N depuis l'accueil.
          await page.locator('#bouton-notifications').click();
          await notifications.waitFor();
          await page.keyboard.press('Escape');
          await notifications.waitFor({ state: 'hidden' });
          await page.locator('body').press('n');
          await notifications.waitFor();
          await page.keyboard.press('Escape');
          await notifications.waitFor({ state: 'hidden' });
        }
      }
      console.log(moteur.name(), navigateur.version(), 'visiteur, expiration pendant l’import et centres en session vérifiés');
      await prive.close();
    } finally { await navigateur.close(); }
  }
} finally {
  if (serveur.listening) await new Promise(resolve => serveur.close(resolve));
  await rm(dossierDonnees, { recursive: true, force: true });
}
