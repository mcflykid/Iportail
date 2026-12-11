// Recette locale de l’App Store (données fictives) :
// PLAYWRIGHT_MODULE=/chemin/vers/@playwright/test/index.mjs [CAPTURES=/dossier] node test/appstore-rendu.mjs
// Parcours : icône du Dock privé, Découvrir, Catégories, Recherche, Installées, Nouveautés, fiche, Obtenir puis Ouvrir,
// au clavier (bureau) et au toucher (téléphone, iPad), en clair et en sombre, avec Chromium et WebKit.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('App Store', { playwright: true });

const { chromium, webkit, expect } = PLAYWRIGHT;
const captures = process.env.CAPTURES;
if (captures) await mkdir(captures, { recursive: true });
const ECRANS = [
  { nom: 'telephone', viewport: { width: 390, height: 844 }, toucher: true },
  { nom: 'ipad', viewport: { width: 1194, height: 834 }, toucher: true },
  { nom: 'ipad-portrait', viewport: { width: 834, height: 1194 }, toucher: true },
  { nom: 'bureau', viewport: { width: 1440, height: 900 }, toucher: false },
];

// Cibles tactiles visibles de moins de 44 px.
const petites = (locator) => locator.evaluateAll((noeuds) => noeuds.filter((n) => n.checkVisibility()).map((n) => {
  const { width, height } = n.getBoundingClientRect();
  return { cible: n.getAttribute('aria-label') ?? n.textContent.trim(), width, height };
}).filter(({ width, height }) => width < 44 || height < 44));

async function photographier(page, moteur, ecran, theme, etape) {
  if (!captures || moteur !== 'chromium') return;
  await page.screenshot({ path: join(captures, `apres-${ecran}-${theme}-${etape}.png`) });
}

async function avecCatalogueEnAttente(page, verifier) {
  const catalogue = '**/admin/api/prive/catalogue-apps';
  const attente = Promise.withResolvers();
  let transmission;
  const retenir = (route) => {
    transmission = (async () => {
      const reponse = await route.fetch();
      await attente.promise;
      await route.fulfill({ response: reponse });
    })();
    return transmission;
  };
  await page.route(catalogue, retenir, { times: 1 });
  try {
    await verifier();
  } finally {
    attente.resolve();
    await transmission;
    await page.unroute(catalogue, retenir);
  }
}

const dossier = await mkdtemp(join(tmpdir(), 'iportail-appstore-'));
const modele = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
modele.reglages.apparence = 'automatique';
modele.reglages.apparenceAuto = { mode: 'systeme' };
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(modele));
let code;
const application = creerApplication({ dossierDonnees: dossier, env: { EXIGER_2FA: '0' },
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  for (const moteur of (process.env.MOTEURS === "chromium" ? [chromium] : process.env.MOTEURS === "webkit" ? [webkit] : [chromium, webkit])) {
    const navigateur = await moteur.launch();
    try {
      for (const ecran of ECRANS) {
        for (const theme of ['light', 'dark']) {
          const session = application.auth.creerSession();
          const contexte = await navigateur.newContext({ viewport: ecran.viewport, colorScheme: theme, hasTouch: ecran.toucher, reducedMotion: 'reduce' });
          const etiquette = `${moteur.name()} ${ecran.nom} ${theme}`;
          try {
            await contexte.addCookies([{ name: application.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
            await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
            const page = await contexte.newPage();
            const erreurs = [];
            page.on('pageerror', (erreur) => erreurs.push(erreur.stack ?? erreur.message));
            if (ecran.nom === 'bureau') await page.addInitScript(() => {
              if (sessionStorage.getItem('recette-dock')) return;
              sessionStorage.setItem('recette-dock', '1');
              sessionStorage.setItem('nexus-privees', '0');
            });
            await page.goto(origine + '/admin/');
            await expect(page.locator('body.sombre')).toHaveCount(theme === 'dark' ? 1 : 0);
            const activer = (cible) => ecran.toucher ? cible.tap() : cible.press('Enter');
            const anomalies = [];

            // 1. Le Dock privé présente l’App Store immédiatement avant Réglages.
            const lanceur = page.locator('#dock [data-systeme="appstore"]');
            await expect(page.locator('#dock [data-systeme="appstore"] + [data-systeme="reglages"]')).toBeVisible();
            await expect(page.locator('#pages .page[data-p] [data-systeme="appstore"]')).toHaveCount(0);
            await photographier(page, moteur.name(), ecran.nom, theme, '0-accueil');
            const store = page.locator('.appstore-fenetre[open]');
            const decouvrir = store.locator('[data-rubrique="decouvrir"]');
            const vedetteGuide = store.locator('.appstore-vedette [data-destination="vedette-guide"]');
            const reglagesDock = page.locator('#dock [data-systeme="reglages"]');
            const reglages = page.locator('#reglages[open]');
            async function choisirMode(nom) {
              await reglagesDock.press('Enter');
              await reglages.getByRole('button', { name: 'Multitâche et fenêtres', exact: true }).press('Enter');
              const choix = reglages.getByRole('radio', { name: nom, exact: true });
              await expect(choix).not.toBeChecked();
              // Changer le mode ferme Réglages avant d’appliquer la préférence.
              await choix.press('Space');
              await expect(reglages).toHaveCount(0);
            }

            // Partir de Fenêtres pour que les deux sélections de la comparaison changent la préférence.
            await choisirMode('Fenêtres');
            for (const mode of ['Plein écran', 'Fenêtres']) {
              await choisirMode(mode);
              const croix = store.locator('.appstore-fermer');
              const focus = store.locator(':focus');
              await avecCatalogueEnAttente(page, async () => {
                await lanceur.press('Enter');
                await expect(store.getByText('Chargement du catalogue…')).toBeVisible();
                if (mode === 'Plein écran') {
                  await expect(store).toHaveClass(/\bapp-plein-ecran\b/);
                  await expect(croix).toBeVisible();   // #840 : la croix reste en plein écran
                  await expect(decouvrir).toBeFocused();
                } else {
                  await expect(store).not.toHaveClass(/\bapp-plein-ecran\b/);
                  await expect(croix).toBeVisible();
                }
                await expect(focus).toBeInViewport();
              });
              await expect(vedetteGuide).toBeVisible();
              await expect(focus).toBeInViewport();
              await page.keyboard.press('Escape');
              await expect(store).toHaveCount(0);
              await expect(lanceur).toBeFocused();
            }
            await choisirMode('Plein écran');

            for (const mouvement of ['no-preference', 'reduce']) {
              await page.emulateMedia({ reducedMotion: mouvement });
              // Garder le catalogue en attente jusqu’au premier déplacement du focus au clavier.
              const categories = store.locator('[data-rubrique="categories"]');
              const champFocus = store.getByRole('searchbox', { name: 'Rechercher une app' });
              await avecCatalogueEnAttente(page, async () => {
                await lanceur.press('Enter');
                await expect(store).toHaveClass(/app-plein-ecran/);
                await expect(store.getByText('Chargement du catalogue…')).toBeVisible();
                await expect(decouvrir).toBeFocused();
                await expect(decouvrir).toBeVisible();
                await expect(decouvrir).toBeInViewport();
                await page.keyboard.press('ArrowRight');
                await expect(categories).toBeFocused();
              });
              await expect(vedetteGuide).toBeVisible();
              await expect(categories).toBeFocused();
              await expect(categories).toBeVisible();
              await expect(categories).toBeInViewport();
              await page.keyboard.press('ArrowRight');
              await expect(store.locator('[data-rubrique="installees"]')).toBeFocused();
              await expect(store.locator(':focus')).toBeInViewport();
              await page.keyboard.press('ArrowLeft');
              await expect(categories).toBeFocused();
              await page.keyboard.press('Escape');
              await expect(store).toHaveCount(0);
              await expect(lanceur).toBeFocused();

              await reglagesDock.press('Enter');
              // En vue compacte, Réglages ouvre la navigation et focalise sa recherche.
              const cibleReglages = ecran.nom === 'telephone' ? '.ios-navigation-haut input' : '.ios-titre-barre';
              await expect(reglages.locator(cibleReglages)).toBeFocused();
              await expect(reglages.locator(cibleReglages)).toBeInViewport();
              await page.keyboard.press('Escape');
              await expect(reglages).toHaveCount(0);

              // Réduire une fenêtre déjà chargée et la rappeler depuis son lanceur.
              await page.evaluate(() => localStorage.setItem('nexus-ouverture-apps', 'fenetres'));
              await lanceur.press('Enter');
              await expect(vedetteGuide).toBeVisible();
              await champFocus.focus();
              await expect(champFocus).toBeFocused();
              const fenetre = await store.elementHandle();
              // Le clic sur le trait d’accueil conserve la cible choisie avant la réduction.
              await store.locator('.trait-accueil').evaluate((bouton) => bouton.click());
              await expect(store).toHaveCount(0);
              await expect(lanceur).toBeFocused();
              await lanceur.press('Enter');
              await expect(store).toHaveCount(1);
              assert.ok(await fenetre.evaluate((n) => n === document.querySelector('.appstore-fenetre[open]')));
              await fenetre.dispose();
              await expect(champFocus).toBeFocused();
              await expect(champFocus).toBeInViewport();
              await page.keyboard.press('Escape');
              await expect(store).toHaveCount(0);
              await expect(lanceur).toBeFocused();
              await page.evaluate(() => localStorage.setItem('nexus-ouverture-apps', 'plein-ecran'));
            }
            await activer(lanceur);
            await expect(vedetteGuide).toBeVisible();
            await expect(decouvrir).toBeFocused();
            await photographier(page, moteur.name(), ecran.nom, theme, '1-decouvrir');
            anomalies.push(...await petites(store.locator('.appstore-pastille, .appstore-rubriques button, .appstore-fermer, .appstore-recherche')));
            const deborde = await store.locator('.appstore-contenu').evaluate((n) => n.scrollWidth > n.clientWidth + 1);
            if (deborde) anomalies.push('Découvrir déborde horizontalement');

            const rubrique = (nom) => store.getByRole('navigation', { name: 'Rubriques de l’App Store' }).getByRole('button', { name: nom, exact: true });
            const libellesEntiers = await store.locator('.appstore-rubriques button').evaluateAll((boutons) => boutons.every((b) => b.scrollWidth <= b.clientWidth + 1));
            if (!libellesEntiers) anomalies.push('une rubrique est tronquée');

            if (ecran.nom === 'bureau') {
              await page.keyboard.press('Escape');
              await expect(store).toBeHidden();
              await page.evaluate(() => sessionStorage.removeItem('nexus-privees'));
              await page.reload();
              await lanceur.press('Enter');
              await expect(store.getByRole('heading', { name: 'Découvrir', level: 2 })).toBeVisible();
            }

            // 2. Catégories : tuiles bascules, rayon filtré.
            await expect(store.locator('.appstore-app[data-app=appstore]')).toHaveCount(0);
            await activer(rubrique('Catégories'));
            await expect(rubrique('Catégories')).toHaveAttribute('aria-current', 'page');
            const utilitaires = store.locator('[data-destination="categorie-Utilitaires"]');
            await activer(utilitaires);
            await expect(utilitaires).toHaveAttribute('aria-pressed', 'true');
            await expect(store.locator('.appstore-app[data-app="guide"]')).toBeVisible();
            await expect(store.locator('.appstore-app[data-app="xbox"]')).toHaveCount(0);
            await photographier(page, moteur.name(), ecran.nom, theme, '2-categories');

            // 3. Recherche depuis le champ, résultat annoncé.
            const champ = store.getByRole('searchbox', { name: 'Rechercher une app' });
            await champ.fill('guide');
            await expect(store.getByRole('heading', { name: 'Recherche', level: 2 })).toBeVisible();
            await expect(store.locator('.appstore-app')).toHaveCount(1);
            await photographier(page, moteur.name(), ecran.nom, theme, '3-recherche');
            await champ.fill('zzz-introuvable');
            await expect(store.getByText('Aucune app ne correspond à « zzz-introuvable ». Essayez un autre mot.')).toBeVisible();

            // 4. Installées puis Nouveautés.
            await activer(rubrique('Installées'));
            await expect(store.locator('.appstore-app[data-app=appstore]')).toHaveCount(0);
            await expect(store.locator('.appstore-app[data-app="guide"]')).toHaveCount(0);
            await expect(store.locator('.appstore-app[data-app="horloge"]')).toBeVisible();
            await photographier(page, moteur.name(), ecran.nom, theme, '4-installees');
            await activer(rubrique('Nouveautés'));
            await expect(store.getByText('Le guide présente les rubriques du nouvel App Store.')).toBeVisible();
            await photographier(page, moteur.name(), ecran.nom, theme, '5-nouveautes');

            // 5. Fiche depuis Découvrir, puis Obtenir et Ouvrir ; le focus suit l’action et revient à la carte.
            await activer(rubrique('Découvrir'));
            const carteGuide = store.locator('[data-destination="vedette-guide"]');
            await activer(carteGuide);
            const fiche = store.locator('.appstore-fiche');
            await expect(fiche.getByRole('heading', { name: 'Guide Iportail', level: 3 })).toBeFocused();
            await expect(fiche.getByRole('heading', { name: 'Compatibilité, widgets et données' })).toBeVisible();
            await expect(fiche.locator('.cat-hero .cat-bouton')).toHaveCount(1);
            await expect(fiche.locator('.cat-hero > :is(.ios-pict, .tuile)')).toHaveCount(1);
            const notes = fiche.getByText('Notes de version', { exact: true });
            await expect(fiche.getByText('Le guide présente les rubriques du nouvel App Store.')).toBeHidden();
            await notes.focus();
            await page.keyboard.press('Enter');
            await expect(fiche.getByText('Le guide présente les rubriques du nouvel App Store.')).toBeVisible();
            await page.keyboard.press('Enter');
            await expect(fiche.getByText('Le guide présente les rubriques du nouvel App Store.')).toBeHidden();
            if (ecran.nom !== 'telephone') {
              const tient = await store.locator('.appstore-contenu').evaluate((n) => n.scrollHeight <= n.clientHeight + 1);
              if (!tient) anomalies.push(`la fiche défile (${ecran.nom})`);
            }
            await photographier(page, moteur.name(), ecran.nom, theme, '6-fiche');
            const obtenir = fiche.locator('.cat-hero .cat-bouton[data-action="installer"]');
            await expect(obtenir).toHaveText('Obtenir');
            const [projection] = await Promise.all([
              page.waitForResponse(r => r.url() === origine + '/admin/api/disposition' && r.request().method() === 'GET'),
              activer(obtenir),
            ]);
            assert.equal(projection.status(), 200);
            assert.ok((await projection.json()).modulesActifs.includes('guide'));
            await expect(fiche.getByText('L’app Guide Iportail est installée et active.')).toBeVisible();
            const ouvrir = fiche.locator('.cat-hero .cat-bouton[data-action="ouvrir"]');
            await expect(ouvrir).toBeFocused();
            await photographier(page, moteur.name(), ecran.nom, theme, '7-installee');
            // L’installation redessine l’accueil. Consulter la liste depuis le Dock, une fois la modale fermée.
            await activer(store.locator('.appstore-fermer'));
            await activer(page.locator('#dock .bibliotheque-bouton'));
            const bibliotheque = page.locator('.bibliotheque-active');
            const rechercheBiblio = bibliotheque.getByRole('searchbox');
            if (ecran.toucher) await rechercheBiblio.tap(); else await rechercheBiblio.focus();
            const guideInstalle = bibliotheque.locator('.biblio-liste [data-biblio-app="systeme:guide"]');
            await expect(guideInstalle).toHaveCount(1);
            await expect(guideInstalle).toBeVisible();
            await activer(bibliotheque.locator('.biblio-annuler'));
            await activer(bibliotheque.locator('.biblio-fermer'));
            await expect(bibliotheque).toHaveCount(0);
            await activer(lanceur);
            await activer(carteGuide);
            await expect(ouvrir).toBeVisible();
            // Désinstaller avec confirmation ; Échap annule et rend le focus.
            const retrait = fiche.locator('[data-destination="desinstaller"]');
            await activer(retrait);
            const confirmation = page.getByRole('dialog', { name: 'Désinstaller « Guide Iportail » ?' });
            await expect(confirmation.getByRole('button', { name: 'Annuler' })).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(confirmation).toBeHidden();
            await expect(retrait).toBeFocused();
            await activer(retrait);
            await activer(confirmation.getByRole('button', { name: 'Désinstaller' }));
            await expect(fiche.getByText('L’app Guide Iportail est désinstallée. Réglages et données conservés.')).toBeVisible();
            await activer(store.locator('.appstore-retour'));
            await expect(carteGuide).toBeFocused();

            // 6. Obtenir depuis une carte (pastille) : opération serveur confirmée, annoncée en pied.
            await activer(rubrique('Catégories'));
            await activer(store.locator('[data-destination="categorie-Utilitaires"]'));
            const pastille = store.locator('.appstore-app[data-app="guide"] .appstore-pastille');
            await expect(pastille).toHaveText('Obtenir');
            await activer(pastille);
            await expect(store.locator('.appstore-statut')).toHaveText('L’app Guide Iportail est installée et active.');
            await expect(pastille).toHaveText('Ouvrir');
            await expect(pastille).toBeFocused();
            // L’App Store ne propose pas de s’ouvrir lui-même.
            await expect(store.locator('.appstore-app[data-app="appstore"] .appstore-pastille[data-action="ouvrir"]')).toHaveCount(0);
            // Ouvrir ferme l’App Store puis lance l’app (une seule fenêtre au premier plan).
            await activer(pastille);
            await expect(store).toBeHidden();
            const guide = page.locator('dialog[data-app-guide][open]');
            await expect(guide.getByRole('heading', { name: 'Guide Iportail', level: 1 })).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(page.locator('dialog[data-app-guide][open]')).toHaveCount(0);
            // Remise à l’état initial pour l’écran suivant.
            const cookie = `${application.auth.nomCookie}=${session.jeton}`;
            const { csrf } = await (await fetch(origine + '/admin/api/etat', { headers: { cookie } })).json();
            const remise = await fetch(origine + '/admin/api/prive/catalogue-apps/guide/desinstaller', { method: 'POST',
              headers: { cookie, 'x-csrf': csrf, origin: origine, 'content-type': 'application/json' }, body: '{}' });
            assert.equal(remise.status, 200);

            // 7. Découvrir : le Guide est à la une ET dans Utilitaires. Obtenir dans le rayon garde le focus dans le rayon.
            await activer(lanceur);
            await expect(store.getByRole('heading', { name: 'Découvrir', level: 2 })).toBeVisible();
            const dansRayon = store.locator('.appstore-rayon .appstore-app[data-app="guide"] .appstore-pastille');
            await expect(dansRayon).toHaveText('Obtenir');
            await dansRayon.focus();
            await dansRayon.press('Enter');
            await expect(dansRayon).toHaveText('Ouvrir');
            await expect(dansRayon).toBeFocused();
            const cookie2 = `${application.auth.nomCookie}=${session.jeton}`;
            const { csrf: csrf2 } = await (await fetch(origine + '/admin/api/etat', { headers: { cookie: cookie2 } })).json();
            assert.equal((await fetch(origine + '/admin/api/prive/catalogue-apps/guide/desinstaller', { method: 'POST',
              headers: { cookie: cookie2, 'x-csrf': csrf2, origin: origine, 'content-type': 'application/json' }, body: '{}' })).status, 200);

            // 8. Fermeture : Échap ferme la fenêtre et rend le focus au lanceur.
            await page.keyboard.press('Escape');
            await expect(store).toBeHidden();
            if (!ecran.toucher) await expect(lanceur).toBeFocused();
            // 9. En édition, les deux icônes fixes partagent le même état visuel et les mêmes protections.
            await page.locator('#pages .page').first().evaluate((n) => n.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
            await page.getByRole('menuitem', { name: 'Modifier l’écran d’accueil' }).click();
            await expect(page.locator('body')).toHaveClass(/edition/);
            const fixes = page.locator('#dock [data-dock-fixe]');
            await expect(fixes).toHaveCount(2);
            await expect(fixes.locator('.retirer')).toHaveCount(0);
            await expect(page.locator('#dock [data-dock]:not([data-dock-fixe]) .retirer').first()).toBeVisible();
            assert.deepEqual(await fixes.evaluateAll((icones) => icones.map((n) => getComputedStyle(n).cursor)), ['pointer', 'pointer']);
            if (!ecran.toucher) {
              const r = await lanceur.boundingBox();
              await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
              await page.mouse.down();
              await page.mouse.move(r.x - 110, r.y - 100, { steps: 12 });
              await page.mouse.up();
              await expect(page.locator('#dock [data-systeme="appstore"] + [data-systeme="reglages"]')).toBeVisible();
            }
            assert.deepEqual(anomalies, [], etiquette + ' ' + JSON.stringify(anomalies));
            assert.deepEqual(erreurs, [], etiquette);
            console.log(etiquette, 'OK');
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
