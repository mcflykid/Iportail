// Recette des refus de la mémoire des widgets, sur données fictives, dans Chromium et WebKit :
// - une session garde ses relevés dans le stockage de l’onglet, jamais dans le stockage durable ;
// - le verrouillage et la déconnexion effacent la mémoire de session ;
// - un onglet restauré sans session efface la mémoire de session laissée par l’ancienne.
// Usage : PLAYWRIGHT_MODULE=/chemin/index.mjs node test/memoire-widgets-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright: { chromium, webkit } } = await exigerNavigateur('Mémoire des widgets', { playwright: true });
const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-memoire-widgets-'));
let code;
const application = creerApplication({
  role: 'unique', dossierDonnees, env: { EXIGER_2FA: '0' }, sources: {},
  sourcesPrivees: { lire: async () => ({ etat: 'ok', nom: 'Appareil fictif' }) },
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
});
const serveur = application.admin;
const PREFIXE = 'iportail-memoire-widgets:';
const cles = (page, magasin) => page.evaluate(([m, p]) => Object.keys(globalThis[m]).filter((k) => k.startsWith(p)), [magasin, PREFIXE]);

try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  for (const moteur of [chromium, webkit]) {
    const navigateur = await moteur.launch();
    try {
      const session = { name: application.auth.nomCookie, value: application.auth.creerSession().jeton, url: origine, httpOnly: true };
      const prive = await navigateur.newContext({ viewport: { width: 1194, height: 834 }, reducedMotion: 'reduce' });
      await prive.addCookies([session]);
      await prive.route('**/*', (r) => new URL(r.request().url()).origin === origine ? r.continue() : r.abort());
      const page = await prive.newPage();
      page.setDefaultTimeout(10_000);
      await page.goto(origine);
      await page.locator('body.session-ouverte').waitFor({ state: 'attached' });
      await page.waitForFunction((p) => Object.keys(sessionStorage).some((k) => k.startsWith(p + '/admin/')), PREFIXE);
      assert.deepEqual((await cles(page, 'localStorage')).filter((k) => k.includes('/admin/')), [],
        'aucune route d’administration dans le stockage durable');

      // Verrouillage : la mémoire de session disparaît (les routes publiques de l’écran verrouillé peuvent revenir).
      await page.evaluate(() => dispatchEvent(new Event('session-verrouillee')));
      await page.locator('body.session-ouverte').waitFor({ state: 'detached' });
      assert.deepEqual((await cles(page, 'sessionStorage')).filter((k) => k.includes('/admin/')), [], 'verrouillage');

      // Déconnexion (expiration) depuis une session ouverte : plus rien en mémoire de session.
      await page.reload();
      await page.locator('body.session-ouverte').waitFor({ state: 'attached' });
      await page.waitForFunction((p) => Object.keys(sessionStorage).some((k) => k.startsWith(p + '/admin/')), PREFIXE);
      await page.evaluate(() => dispatchEvent(new Event('session-expiree')));
      await page.locator('body.session-ouverte').waitFor({ state: 'detached' });
      assert.deepEqual(await cles(page, 'sessionStorage'), [], 'déconnexion');
      await prive.close();

      // Onglet restauré sans session (cookie expiré) : la mémoire laissée par l’ancienne session est effacée.
      const visiteur = await navigateur.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });
      await visiteur.route('**/*', (r) => new URL(r.request().url()).origin === origine ? r.continue() : r.abort());
      await visiteur.addInitScript((p) => {
        if (!sessionStorage.getItem('recette-amorcee')) {
          sessionStorage.setItem('recette-amorcee', '1');
          sessionStorage.setItem(p + '/admin/api/prive/service/fictif', JSON.stringify({ t: Date.now(), m: Date.now(), c: 30_000, d: '{"secret":"fictif"}' }));
        }
      }, PREFIXE);
      const vue = await visiteur.newPage();
      await vue.goto(origine);
      await vue.locator('#pages .page').first().waitFor({ state: 'attached' });
      await vue.waitForFunction((p) => !Object.keys(sessionStorage).some((k) => k.startsWith(p)), PREFIXE);
      assert.equal(await vue.locator('body.session-ouverte').count(), 0);
      await visiteur.close();
      console.log(moteur.name(), 'mémoire de session cloisonnée, effacée au verrouillage, à la déconnexion et sans session');
    } finally { await navigateur.close(); }
  }
} finally {
  serveur.closeAllConnections?.();
  await new Promise((ok) => serveur.close(ok));
  await application.arreterModules?.();
  await rm(dossierDonnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
