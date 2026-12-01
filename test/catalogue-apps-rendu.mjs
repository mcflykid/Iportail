// Recette locale : PLAYWRIGHT_MODULE=/chemin/vers/@playwright/test/index.mjs node test/catalogue-apps-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

const { chromium, webkit, expect } = await import(process.env.PLAYWRIGHT_MODULE);
const dossier = await mkdtemp(join(tmpdir(), 'iportail-app-store-'));
const modele = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
modele.reglages.apparence = 'automatique';
modele.reglages.apparenceAuto = { mode: 'systeme' };
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(modele));
let code;
const application = creerApplication({
  dossierDonnees: dossier, env: { EXIGER_2FA: '0' },
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
});
try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  const session = application.auth.creerSession();
  for (const moteur of [chromium, webkit]) {
    const navigateur = await moteur.launch();
    try {
      for (const viewport of [{ width: 390, height: 844 }, { width: 834, height: 1194 }, { width: 1440, height: 900 }]) {
        for (const theme of ['light', 'dark']) {
          const contexte = await navigateur.newContext({ viewport, colorScheme: theme, hasTouch: true, reducedMotion: 'reduce' });
          try {
            await contexte.addCookies([{ name: application.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
            await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
            const page = await contexte.newPage();
            const erreurs = [];
            page.on('pageerror', (erreur) => erreurs.push(erreur.stack ?? erreur.message));
            await page.goto(origine + '/admin/');
            const reglages = page.locator('#reglages[open]');
            await page.locator('#dock [data-systeme="reglages"]').click();
            await reglages.locator('[data-destination="apps"]').click();
            await expect(reglages.getByRole('heading', { name: 'App Store d’Iportail' })).toBeVisible();
            await expect(page.locator('body.sombre')).toHaveCount(theme === 'dark' ? 1 : 0);
            const activer = (cible) => viewport.width < 1000 ? cible.tap() : cible.press('Enter');
            const rubrique = (name) => reglages.getByRole('group', { name: 'Rubriques de l’App Store' })
              .getByRole('button', { name, exact: true });
            const vedette = reglages.locator('[data-destination="vedette-guide"]');
            await expect(vedette).toBeVisible();
            await activer(vedette);
            const retour = reglages.locator('.ios-retour');
            await expect(reglages.getByRole('heading', { name: 'Données et accès réseau' })).toBeVisible();
            await activer(retour);
            await expect(vedette).toBeFocused();
            await activer(rubrique('Catégories'));
            await reglages.getByLabel('Catégorie', { exact: true }).selectOption('Utilitaires');
            await expect(reglages.locator('[data-destination="app-guide"]')).toBeVisible();
            await expect(reglages.locator('[data-destination="app-xbox"]')).toHaveCount(0);
            await activer(rubrique('Nouveautés'));
            await expect(reglages.getByText('Le guide présente les rubriques du nouvel App Store.')).toBeVisible();
            await activer(rubrique('Recherche'));
            const champ = reglages.getByRole('searchbox', { name: 'Rechercher dans les apps' });
            await expect(champ).toBeFocused();
            await champ.fill('guide');
            const ligne = reglages.locator('[data-destination="app-guide"]');
            await champ.press('ArrowDown');
            await expect(ligne).toBeFocused();
            await activer(ligne);
            await activer(reglages.getByRole('button', { name: 'Installer', exact: true }));
            await expect(reglages.getByRole('button', { name: 'Ouvrir', exact: true })).toBeVisible();
            const retrait = reglages.locator('[data-destination="desinstaller"]');
            await activer(retrait);
            const confirmation = reglages.getByRole('dialog', { name: 'Désinstaller « Guide iPortail » ?' });
            await expect(confirmation.getByRole('button', { name: 'Annuler' })).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(confirmation).toBeHidden();
            await expect(retrait).toBeFocused();
            await activer(retrait);
            await activer(confirmation.getByRole('button', { name: 'Désinstaller' }));
            await expect(reglages.getByText('L’app Guide iPortail est désinstallée. Réglages et données conservés.')).toBeVisible();
            await expect(reglages.getByRole('button', { name: 'Installer', exact: true })).toBeFocused();
            await activer(retour);
            await expect(ligne).toBeFocused();
            await activer(rubrique('Installées'));
            await expect(ligne).toHaveCount(0);
            await expect(reglages.locator('[data-destination="app-xbox"]')).toBeVisible();
            assert.ok(await reglages.locator('.ios-detail-contenu').evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
            const boutons = await reglages.locator('.cat-segmente button').evaluateAll((bs) => bs.map((b) => ({
              hauteur: b.getBoundingClientRect().height, minimum: getComputedStyle(b).minHeight,
              zoom: getComputedStyle(b).zoom, css: [...document.styleSheets].some((s) => s.href?.includes('fenetre-reglages.css')),
            })));
            assert.ok(boutons.every(({ hauteur }) => hauteur >= 44), JSON.stringify(boutons));
            assert.deepEqual(erreurs, []);
            console.log(moteur.name(), viewport.width, theme, 'OK');
          } finally { await contexte.close(); }
        }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  application.admin.closeAllConnections();
  await new Promise((fin) => application.admin.close(fin));
  await rm(dossier, { recursive: true, force: true });
}
