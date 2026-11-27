// Recette manuelle : PLAYWRIGHT_MODULE=/chemin/playwright CHROMIUM_BIN=/chemin/chromium
// node test/bilans-139-rendu.mjs [dossier-captures]
if (!process.env.CHROMIUM_BIN && !process.env.PLAYWRIGHT_MODULE) process.exit(0);
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';

const modulePlaywright = process.env.PLAYWRIGHT_MODULE;
if (!modulePlaywright) throw new Error('Indiquer PLAYWRIGHT_MODULE vers le module Playwright.');
const { chromium } = createRequire(import.meta.url)(modulePlaywright);
const dossier = await mkdtemp(join(tmpdir(), 'nexus139-navigateur-'));
const captures = process.argv[2];
const origine = 'http://127.0.0.1:17391';
let code, navigateur;

try {
  if (captures) await mkdir(captures, { recursive: true });
  // Aucun salon Discord : le transport est simulé et rien ne part vers l’extérieur.
  const app = creerApplication({
    dossierDonnees: dossier,
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
    env: { DEV: '1', EXIGER_2FA: '0' },
    appelerSupervision: async () => Response.json({ fictif: true }),
  });
  assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
  const session = app.auth.creerSession();
  navigateur = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    args: ['--single-process', '--in-process-gpu', '--disable-gpu'],
  });
  const contexte = await navigateur.newContext({ hasTouch: true });
  await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
  await contexte.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origine) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    const headers = await req.allHeaders();
    const { statut, entetes, corps } = await viaMemoire(app.admin, url.pathname + url.search, {
      method: req.method(), headers: { ...headers, host: url.host }, body: req.postDataBuffer() ?? undefined,
    });
    delete entetes.connection;
    delete entetes['transfer-encoding'];
    return route.fulfill({ status: statut, headers: entetes, body: corps });
  });
  const page = await contexte.newPage();

  for (const [largeur, hauteur] of [[1920, 1080], [1080, 1920], [430, 932]]) {
    for (const schema of ['light', 'dark']) {
      const erreurs = [];
      page.on('pageerror', (e) => erreurs.push(e.message));
      await page.emulateMedia({ colorScheme: schema });
      await page.setViewportSize({ width: largeur, height: hauteur });
      await page.goto(origine + '/admin/');
      await page.locator('#dock [data-systeme="reglages"]').click();
      await page.locator('[data-destination="notifications"]').first().click();
      const contenu = page.locator('.ios-detail-contenu');
      await contenu.getByRole('heading', { name: 'Bilans' }).waitFor();
      const heures = contenu.locator('input[type="time"][aria-label^="Heure du"]');
      assert.equal(await heures.count(), 2);
      assert.equal(await heures.nth(0).inputValue(), '08:00');
      assert.equal(await heures.nth(1).inputValue(), '21:00');
      // Une heure trop proche de l’autre est refusée, une heure valide est gardée.
      await heures.nth(1).fill('08:30');
      await contenu.getByText('Laissez au moins une heure entre les deux bilans.').waitFor();
      assert.equal(await heures.nth(1).inputValue(), '21:00');
      await heures.nth(0).fill('07:35');
      assert.equal(await heures.nth(0).inputValue(), '07:35');
      await heures.nth(0).fill('08:00');
      await assert.equal(await contenu.getByRole('switch', { name: 'Activité dans #logs' }).count(), 1);
      const largeurPage = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(largeurPage <= 0, 'aucun défilement horizontal');
      if (captures) await page.screenshot({ animations: 'disabled', path: join(captures, `bilans-${largeur}-${schema}.png`) });
      assert.deepEqual(erreurs, []);
      page.removeAllListeners('pageerror');
    }
  }
  console.log('Recette des bilans : parcours terminés.');
} finally {
  await navigateur?.close();
  await rm(dossier, { recursive: true, force: true });
}
