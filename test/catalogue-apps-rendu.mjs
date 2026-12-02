// Recette locale : PLAYWRIGHT_MODULE=/chemin/vers/@playwright/test/index.mjs node test/catalogue-apps-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Catalogue des apps', { playwright: true });

const reseau = { configure: true, appareils: [{ id: 'box-fictive', nom: 'Freebox fictive', etat: 'en-ligne', infrastructure: true }],
  arbre: { enfants: [{ id: 'box', appareil: 'box-fictive', type: 'box', enfants: [] }] } };

async function mesurerCommandes(commandes) {
  return commandes.evaluateAll((elements) => elements.map((element) => {
    const { width, height } = element.getBoundingClientRect();
    return { commande: element.getAttribute('aria-label') ?? element.textContent.trim(), width, height };
  }).filter(({ width, height }) => width < 44 || height < 44));
}

async function verifierApps(page, activer, verifierRetourFocus) {
  const anomalies = [];
  const lanceurMaison = page.locator('#pages .page.privee [data-systeme="maison"]');
  const indexMaison = await lanceurMaison.evaluate((bouton) => bouton.closest('.page').dataset.p);
  await page.locator(`[data-page-cible="${indexMaison}"]`).evaluate((bouton) => bouton.click());
  await lanceurMaison.evaluate((bouton) => {
    bouton.focus({ preventScroll: true });
    bouton.click();
  });
  const maison = page.locator('.maison-fenetre[open]');
  await activer(maison.getByRole('tab', { name: 'Énergie', exact: true }));
  await expect(maison.getByRole('tab', { name: 'Bilan', exact: true })).toBeVisible();
  const accueil = maison.getByRole('button', { name: 'Accueil', exact: true });
  anomalies.push(...await mesurerCommandes(maison.locator('.energie-onglets button, .trait-accueil')));
  const bordAccueil = await accueil.evaluate((bouton) => {
    const r = bouton.getBoundingClientRect();
    const cible = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2 - 21);
    return bouton.contains(cible);
  });
  if (!bordAccueil) anomalies.push('Maison : le bord supérieur de la cible Accueil est inactif');
  await activer(accueil);
  await expect(maison).toBeHidden();
  if (verifierRetourFocus) await expect(lanceurMaison).toBeFocused();

  await page.evaluate(() => dispatchEvent(new CustomEvent('ouvrir-freebox-reseau')));
  const freebox = page.locator('.freebox-fenetre[open]');
  await expect(freebox.getByRole('button', { name: 'Fiche Freebox', exact: true })).toBeVisible();
  anomalies.push(...await mesurerCommandes(freebox.locator('.fbr-filtres button, .fbr-resume .fbr-action')));
  await page.keyboard.press('Escape');
  await expect(freebox).toBeHidden();

  await page.evaluate(() => dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } })));
  const atelier = page.locator('.atelier3d-fenetre[open]');
  await expect(atelier.getByRole('button', { name: 'Historique', exact: true })).toBeVisible();
  await expect(atelier.getByRole('button', { name: 'Actualiser', exact: true })).toBeEnabled();
  anomalies.push(...await mesurerCommandes(atelier.locator('.atelier3d-entete .atelier3d-actions > button:visible')));
  await activer(atelier.getByRole('button', { name: 'Accueil', exact: true }));
  await expect(atelier).toBeHidden();
  return anomalies;
}

const { chromium, webkit, expect } = PLAYWRIGHT;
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
      for (const viewport of [{ width: 402, height: 714 }, { width: 834, height: 1194 }, { width: 1440, height: 900 }]) {
        for (const theme of ['light', 'dark']) {
          const contexte = await navigateur.newContext({ viewport, colorScheme: theme, hasTouch: true, reducedMotion: 'reduce' });
          try {
            await contexte.addCookies([{ name: application.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
            await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
            const page = await contexte.newPage();
            const erreurs = [];
            page.on('pageerror', (erreur) => erreurs.push(erreur.stack ?? erreur.message));
            await page.route(origine + '/admin/api/prive/reseau', (route) => route.fulfill({ json: reseau }));
            await page.route(origine + '/admin/api/prive/atelier3d/**', (route) => route.fulfill({ json: { etat: 'indisponible' } }));
            await page.goto(origine + '/admin/');
            await expect(page.locator('body.sombre')).toHaveCount(theme === 'dark' ? 1 : 0);
            const activer = (cible) => viewport.width < 1000 ? cible.tap() : cible.press('Enter');
            const anomalies = await verifierApps(page, activer, viewport.width === 402);
            const reglages = page.locator('#reglages[open]');
            await page.locator('#dock [data-systeme="reglages"]').click();
            await reglages.locator('[data-destination="apps"]').click();
            await expect(reglages.getByRole('heading', { name: 'App Store d’Iportail' })).toBeVisible();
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
            const libelleEntier = await rubrique('Nouveautés').evaluate((bouton) => {
              const selection = document.createRange();
              selection.selectNodeContents(bouton);
              const lignes = [...selection.getClientRects()];
              const cadre = bouton.getBoundingClientRect();
              return lignes.length === 1 && lignes[0].left >= cadre.left && lignes[0].right <= cadre.right;
            });
            if (!libelleEntier) anomalies.push('App Store : Nouveautés doit tenir sur une ligne dans sa commande');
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
            anomalies.push(...await mesurerCommandes(reglages.locator('.cat-segmente button')));
            assert.deepEqual(anomalies, [], JSON.stringify(anomalies));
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
