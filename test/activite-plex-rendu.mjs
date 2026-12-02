// PLAYWRIGHT_MODULE=/chemin/playwright/index.mjs node test/activite-plex-rendu.mjs [dossier-captures]
// Recette #529 : le widget « Activité Plex » montre un état de chargement neutre (ni grille vide ni légende seule),
// reste neutre pendant une source « en préparation », puis dessine la grille dès l'agrégat reçu.
// Données entièrement fictives : des compteurs par jour, aucun titre ni utilisateur.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exigerNavigateur } from '../outils/navigateur.mjs';

// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Activité Plex', { playwright: true });
const { chromium, webkit } = PLAYWRIGHT;
const dossier = process.argv[2];
if (dossier) await mkdir(dossier, { recursive: true });
const origine = 'https://activite-recette.invalid';
const tailles = [[4, 2, 'Carte de chaleur', 'media-historique'], [2, 2, 'Petit', 'media-historique'],
  [4, 4, 'Semaine', 'media-historique'], [4, 4, 'Classement', 'media-classement']];
// Classement fictif d'un mois : titres inventés, aucune donnée de visionnage réelle.
const classementFictif = (numero) => ({ demo: false, mois: numero === 11 ? 'novembre 2026' : 'décembre 2026', numero,
  elements: Array.from({ length: 6 }, (_, i) => ({ rang: i + 1, titre: 'Titre fictif ' + numero + '-' + (i + 1), detail: 'Série · ' + (6 - i) + ' h', imageId: null })) });
const chemins = { '/app/': '../web/public/', '/assets/': '../assets/' };
const types = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };

// 364 jours fictifs se terminant aujourd'hui (Paris), valeurs reproductibles.
function agregat() {
  const jour = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  const fin = new Date(jour + 'T00:00:00Z');
  const jours = Array.from({ length: 364 }, (_, i) => {
    const d = new Date(fin); d.setUTCDate(d.getUTCDate() - 363 + i);
    const lectures = (i * 7) % 5;
    return { date: d.toISOString().slice(0, 10), minutes: lectures * 40, lectures };
  });
  return { demo: false, total: jours.reduce((t, j) => t + j.lectures, 0), jours };
}

// Une configuration par moteur passe par une vraie réponse « en préparation » (503 + Retry-After), relue après 5 s.
const PREPARATION = 'tablette-clair';
let rendus = 0;
for (const moteur of [chromium, webkit]) {
  const navigateur = await moteur.launch();
  try {
    for (const [ecran, width, height, cellule] of [['telephone', 390, 844, 62], ['tablette', 820, 1180, 68], ['bureau', 1280, 900, 72]]) {
      for (const [theme, colorScheme] of [['clair', 'light'], ['sombre', 'dark']]) {
        const contexte = [moteur.name(), ecran, theme].join('-');
        const preparation = ecran + '-' + theme === PREPARATION;
        const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, hasTouch: ecran !== 'bureau' });
        const erreurs = [];
        page.on('pageerror', (erreur) => erreurs.push(erreur.message));
        let liberer, appels = 0;
        const appelsClassement = [], cheminsDemandes = [];
        const retenue = new Promise((resoudre) => { liberer = resoudre; });
        await page.route('**/*', async (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== origine) return route.abort();
          cheminsDemandes.push(url.pathname);
          if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body:
            '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1">'
            + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="' + (theme === 'sombre' ? 'sombre' : '') + '">'
            + '<main style="position:relative;display:grid;justify-items:start;gap:12px;padding:12px"></main></body></html>' });
          if (url.pathname.startsWith('/api/widget/classement')) {
            appelsClassement.push(url.pathname);
            if (preparation && appelsClassement.length === 1) {
              return route.fulfill({ status: 503, json: { erreur: 'Indisponible' },
                headers: { 'Retry-After': '1', 'X-Source-Preparation': '1', 'Cache-Control': 'no-store' } });
            }
            await retenue;
            return route.fulfill({ json: classementFictif(url.pathname.endsWith('/11') ? 11 : 12) });
          }
          if (url.pathname === '/api/widget/historique') {
            appels++;
            if (preparation && appels === 1) {
              return route.fulfill({ status: 503, json: { erreur: 'Indisponible' },
                headers: { 'Retry-After': '1', 'X-Source-Preparation': '1', 'Cache-Control': 'no-store' } });
            }
            await retenue;   // premier chargement lent : la réponse attend la capture de l'état neutre
            return route.fulfill({ json: agregat() });
          }
          const prefixe = Object.keys(chemins).find((p) => url.pathname.startsWith(p));
          if (prefixe && /^\/[a-z/.-]+\.(js|css|svg)$/.test(url.pathname)) {
            const fichier = new URL(chemins[prefixe] + url.pathname.slice(prefixe.length), import.meta.url);
            const corps = await readFile(fichier).catch(() => null);
            if (corps) return route.fulfill({ body: corps, contentType: types[url.pathname.split('.').at(-1)] });
          }
          return route.fulfill({ status: 404 });
        });
        await page.goto(origine);
        await page.evaluate(async ({ tailles, cellule }) => {
          const { fabriquerWidget } = await import('/app/widgets.js');
          for (const [w, h, nom, type] of tailles) {
            const cadre = document.createElement('section');
            const titre = document.createElement('h2');
            titre.textContent = nom;
            titre.style.cssText = 'font: 600 14px system-ui; margin: 0 0 6px';
            const emplacement = document.createElement('div');
            emplacement.style.cssText = 'position:relative;width:' + (w * cellule + (w - 1) * 12)
              + 'px;height:' + (h * cellule + (h - 1) * 12) + 'px';
            const carte = fabriquerWidget({ type, label: type === 'media-classement' ? 'Classement' : 'Activité Plex', config: {} }, { w, h });
            carte.style.width = carte.style.height = '100%';
            emplacement.append(carte);
            cadre.append(titre, emplacement);
            document.querySelector('main').append(cadre);
          }
        }, { tailles, cellule });
        if (preparation) {
          await page.waitForFunction(() => document.querySelector('.carte.historique') && performance.now() > 0);
          for (let i = 0; i < 50 && appels < 1; i++) await page.waitForTimeout(50);
          await page.waitForTimeout(200);   // la réponse 503 « en préparation » est traitée
        }

        // 1. État neutre : « Chargement… » dans chaque carte, ni grille, ni légende, ni alerte.
        const neutre = await page.locator('article').evaluateAll((cartes) => cartes.map((carte) => ({
          statut: [...carte.querySelectorAll('[role="status"]')].filter((n) => n.checkVisibility()).map((n) => n.textContent),
          grille: carte.querySelector('.chaleur')?.checkVisibility() ?? false,
          legende: carte.querySelector('.chaleur-legende')?.checkVisibility() ?? false,
          barres: carte.querySelectorAll('.plex-barre, .rangs li').length,
          alerte: carte.classList.contains('hors-ligne') || carte.classList.contains('sans-donnees'),
        })));
        for (const carte of neutre) {
          assert.deepEqual(carte, { statut: ['Chargement…'], grille: false, legende: false, barres: 0, alerte: false }, contexte);
        }
        if (dossier) await page.locator('main').screenshot({ path: join(dossier, contexte + '-chargement.png') });

        // 2. Agrégat reçu : 52 semaines, légende visible, plus de « Chargement… ».
        liberer();
        await page.locator('.chaleur i').nth(51).waitFor({ timeout: preparation ? 12_000 : 5_000 });
        await page.locator('.plex-semaine .plex-barre').first().waitFor();
        await page.locator('.carte.classement .rangs li').first().waitFor();
        // Flèche « mois précédent » : une seule lecture du mois choisi, rendu sans état vide intermédiaire.
        const avantFleche = appelsClassement.length;
        await page.locator('.carte.classement button[aria-label="Mois précédent"]').click();
        await page.locator('.carte.classement .rangs li strong', { hasText: 'Titre fictif 11-1' }).waitFor();
        assert.deepEqual(appelsClassement.slice(avantFleche), ['/api/widget/classement/11'], contexte + ' · flèche');
        await page.evaluate(() => document.fonts.ready);
        const rendu = await page.locator('article').evaluateAll((cartes) => cartes.map((carte) => {
          const limites = carte.getBoundingClientRect();
          const grille = carte.querySelector('.chaleur');
          const r = grille?.getBoundingClientRect();
          return {
            chargement: carte.textContent.includes('Chargement'),
            carreaux: carte.querySelectorAll('.chaleur i').length,
            legende: carte.querySelector('.chaleur-legende')?.checkVisibility() ?? null,
            deborde: r ? r.right > limites.right + 0.5 || r.bottom > limites.bottom + 0.5 : false,
            alerte: carte.classList.contains('hors-ligne'),
          };
        }));
        assert.deepEqual(rendu[0], { chargement: false, carreaux: 52, legende: true, deborde: false, alerte: false }, contexte);
        for (const carte of rendu.slice(1)) assert.equal(carte.chargement, false, contexte);
        assert.equal(await page.locator('.carte.classement .rangs li').count(), 5, contexte + ' · classement (5 rangs en 4 × 4)');
        assert.equal(await page.locator('.carte.classement.hors-ligne').count(), 0, contexte);
        if (preparation) assert.equal(appels, 2, contexte + ' · relue après la préparation, une seule fois');
        if (dossier) await page.locator('main').screenshot({ path: join(dossier, contexte + '.png') });
        assert.deepEqual(erreurs, [], contexte);
        // Vue publique : le widget ne lit que les routes publiques de widgets, jamais une route privée.
        assert.deepEqual(cheminsDemandes.filter((c) => c.startsWith('/admin')), [], contexte + ' · routes privées');
        assert.ok(cheminsDemandes.filter((c) => c.startsWith('/api/')).every((c) => /^\/api\/widget\/(historique|classement(\/\d+)?)$/.test(c)),
          contexte + ' · ' + cheminsDemandes.filter((c) => c.startsWith('/api/')).join(', '));
        await page.close();
        rendus++;
      }
    }
  } finally { await navigateur.close(); }
}
console.log('Activité Plex · ' + rendus + ' rendus Playwright (chargement puis grille) sur données fictives.');
