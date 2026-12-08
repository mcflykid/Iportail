// Recette locale : PLAYWRIGHT_MODULE=/chemin/vers/@playwright/test/index.mjs node test/catalogue-apps-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  await activer(maison.getByRole('tab', { name: 'Électricité', exact: true }));
  await activer(maison.locator('.energie-avance'));
  await expect(maison.getByRole('tab', { name: 'Puissance', exact: true })).toBeVisible();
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
const captures = process.env.RECETTE_CAPTURES;
if (captures) await mkdir(captures, { recursive: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-app-store-'));
const modele = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
modele.reglages.apparence = 'automatique';
modele.reglages.apparenceAuto = { mode: 'systeme' };
modele.apps['recette-raccourci'] = { label: 'Lien de recette', href: 'https://recette.example.org/', icone: '/assets/icons/portail.png' };
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(modele));
await writeFile(join(dossier, 'modules-catalogue.json'), JSON.stringify({ version: 1, rev: 0, installes: [], desactives: [], migrations: [] }));
let code;
const application = creerApplication({
  dossierDonnees: dossier, env: { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0' },
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
});
try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  for (const moteur of [chromium, webkit]) {
    const navigateur = await moteur.launch();
    try {
      for (const viewport of [{ width: 402, height: 714 }, { width: 834, height: 1194 }, { width: 1194, height: 834 }, { width: 1440, height: 900 }]) {
        for (const theme of ['light', 'dark']) {
          const session = application.auth.creerSession();
          const contexte = await navigateur.newContext({ viewport, colorScheme: theme, hasTouch: true, reducedMotion: 'reduce' });
          try {
            await contexte.addCookies([{ name: application.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
            await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
            const page = await contexte.newPage();
            page.setDefaultTimeout(9000);
            const erreurs = [];
            page.on('pageerror', (erreur) => erreurs.push(erreur.stack ?? erreur.message));
            // La feuille de sécurité est couverte par sa propre recette ; elle pourrait intercepter l’ouverture de Réglages.
            await page.route(origine + '/admin/api/prive/securite/nouveautes', route => route.fulfill({ status: 404 }));
            await page.route(origine + '/admin/api/prive/reseau', (route) => route.fulfill({ json: reseau }));
            await page.route(origine + '/admin/api/prive/atelier3d/**', (route) => route.fulfill({ json: { etat: 'indisponible' } }));
            await page.goto(origine + '/admin/');
            await expect(page.locator('body.pret.session-ouverte')).toBeAttached();
            await expect(page.locator('body.sombre')).toHaveCount(theme === 'dark' ? 1 : 0);
            const activer = (cible) => viewport.width < 1440 ? cible.tap() : cible.press('Enter');
            // Les parcours Maison, Freebox et Atelier ont leurs propres recettes multi-formats.
            const anomalies = viewport.width === 402 ? await verifierApps(page, activer, true) : [];
            const reglages = page.locator('#reglages[open]');
            const ouvrirApps = async () => {
              await activer(page.locator('#dock [data-systeme="reglages"]'));
              await activer(reglages.locator('[data-destination="apps"]'));
              await expect(reglages.getByRole('heading', { name: 'Apps', exact: true })).toBeVisible();
              await expect(reglages.getByRole('heading', { name: /^Activées \(\d+\)$/ })).toBeVisible();
              await expect(reglages.getByRole('heading', { name: /^Désactivées \(\d+\)$/ })).toBeVisible();
            };
            await ouvrirApps();
            await expect(reglages.getByRole('group', { name: 'Rubriques de l’App Store' })).toHaveCount(0);
            await expect(reglages.locator('[data-destination="app-xbox"]')).toBeVisible();
            const boutique = reglages.getByRole('button', { name: /Ouvrir l’App Store/ });
            const champ = reglages.getByRole('searchbox', { name: 'Rechercher dans les apps' });
            await expect(boutique).toBeVisible();
            // Activées et Désactivées côte à côte dès que le panneau de détail mesure 760 px (requête de conteneur « detail »).
            const { coteACote, largeur } = await reglages.locator('.ios-gestion-apps .reg-haut').evaluate((n) => {
              let conteneur = n.parentElement;
              while (conteneur && !getComputedStyle(conteneur).containerName.split(' ').includes('detail')) conteneur = conteneur.parentElement;
              const [a, b] = [...n.children].map((g) => g.getBoundingClientRect());
              const style = getComputedStyle(conteneur);
              return { coteACote: a.right <= b.left && Math.abs(a.top - b.top) <= 1,
                largeur: conteneur.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) };
            });
            assert.equal(coteACote, largeur >= 760, `Activées et Désactivées côte à côte à partir de 760 px (${largeur} px)`);
            assert.ok(await reglages.locator('.ios-detail-contenu').evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
            anomalies.push(...await mesurerCommandes(reglages.locator('.ios-gestion-apps button, .ios-gestion-apps input')));
            if (captures) await page.screenshot({ animations: 'disabled', path: join(captures, `reglages-apps-${moteur.name()}-${viewport.width}-${theme}.png`) });

            // Les raccourcis personnels restent recherchables et leurs placements modifiables depuis Réglages.
            await champ.fill('Lien de recette');
            const raccourci = reglages.locator('[data-destination="app-recette-raccourci"]');
            await champ.press('ArrowDown');
            await expect(raccourci).toBeFocused();
            await activer(raccourci);
            await expect(reglages.getByRole('heading', { name: 'Sur l’écran d’accueil' })).toBeVisible();
            await expect(reglages.getByText('Dans le Dock', { exact: true })).toBeVisible();
            await activer(reglages.locator('.ios-retour'));
            await expect(raccourci).toBeFocused();
            await expect(champ).toHaveValue('Lien de recette');
            await champ.fill('guide');
            await expect(reglages.locator('[data-destination="app-guide"]')).toHaveCount(0);
            await expect(reglages.getByText('Aucun résultat.', { exact: true })).toBeVisible();
            assert.ok(await reglages.locator('.ios-apps-resultats').evaluate(zone => [...zone.childNodes].every(n => n.nodeType === 1)));

            // La découverte et l’installation se déroulent dans la vraie boutique.
            await activer(boutique);
            await expect(reglages).toBeHidden();
            const appstore = page.locator('.appstore-fenetre[open]');
            const vedette = appstore.locator('[data-destination="vedette-guide"]');
            await expect(vedette).toBeVisible();
            await activer(vedette);
            await activer(appstore.getByRole('button', { name: 'Obtenir', exact: true }));
            await expect(appstore.getByText('L’app Guide iPortail est installée et active.')).toBeVisible();
            await activer(appstore.getByRole('button', { name: 'Accueil', exact: true }));
            await expect(appstore).toBeHidden();

            // Réglages retrouve l’app après l’installation ; son interrupteur demande confirmation dans les deux sens.
            await ouvrirApps();
            await champ.fill('guide');
            const basculer = (cible) => viewport.width < 1440 ? cible.tap() : cible.focus().then(() => page.keyboard.press('Space'));
            const interrupteur = reglages.locator('[data-bascule="guide"]');
            await expect(interrupteur).toBeChecked();
            await expect(interrupteur).toHaveAccessibleName('Désactiver Guide iPortail');
            await basculer(interrupteur);
            const desactivation = reglages.getByRole('dialog', { name: 'Désactiver « Guide iPortail » ?' });
            await expect(desactivation.getByText('Réglages et données sont conservés.')).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(desactivation).toBeHidden();
            await expect(interrupteur).toBeFocused();
            await expect(interrupteur).toBeChecked();
            await basculer(interrupteur);
            await activer(desactivation.getByRole('button', { name: 'Désactiver' }));
            await expect(reglages.getByText('L’app Guide iPortail est désactivée. Réglages et données conservés.')).toBeVisible();
            await expect(interrupteur).not.toBeChecked();
            await expect(interrupteur).toBeFocused();
            await expect(reglages.locator('.reg-haut > .ios-groupe', { has: page.getByRole('heading', { name: 'Désactivées (1)' }) })
              .locator('[data-bascule="guide"]')).toHaveCount(1);
            await basculer(interrupteur);
            await activer(reglages.getByRole('dialog', { name: 'Activer « Guide iPortail » ?' }).getByRole('button', { name: 'Activer' }));
            await expect(reglages.getByText('L’app Guide iPortail est de nouveau active.')).toBeVisible();
            await expect(interrupteur).toBeChecked();
            await expect(interrupteur).toBeFocused();
            const ligne = reglages.locator('[data-destination="app-guide"]');
            await champ.press('ArrowDown');
            await expect(ligne).toBeFocused();
            await activer(ligne);
            // Les informations techniques restent repliées en bas de la fiche, sous les réglages utiles.
            await expect(reglages.getByRole('heading', { name: 'Données et accès réseau' })).toBeHidden();
            await activer(reglages.getByText('Informations techniques', { exact: true }));
            await expect(reglages.getByRole('heading', { name: 'Données et accès réseau' })).toBeVisible();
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
            await activer(reglages.locator('.ios-retour'));
            await expect(ligne).toHaveCount(0);
            await expect(champ).toBeFocused();
            await expect(champ).toHaveValue('guide');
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
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
