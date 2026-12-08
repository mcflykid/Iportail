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
// À activer sur le candidat qui intègre le pied de relevé commun (#683).
const verifierPied = process.env.IPORTAIL_RECETTE_PIED_CLASSEMENT === '1';
const tailles = [[4, 2, 'Carte de chaleur', 'media-historique'], [2, 2, 'Petit', 'media-historique'],
  [4, 4, 'Semaine', 'media-historique'], [4, 4, 'Classement', 'media-classement']];
if (verifierPied) tailles.push([4, 2, 'Podium', 'media-classement'],
  [4, 6, 'Grand 452 px', 'media-classement', 452], [4, 6, 'Grand 556 px', 'media-classement', 556]);
// Classement fictif d'un mois : titres inventés, aucune donnée de visionnage réelle.
const classementFictif = (numero) => ({ demo: false, mois: numero === 11 ? 'novembre 2026' : 'décembre 2026', numero,
  elements: Array.from({ length: 6 }, (_, i) => ({
    rang: i + 1, titre: 'Titre fictif ' + numero + '-' + (i + 1) + ' · Un titre volontairement long pour vérifier la place du texte',
    detail: 'Série · ' + (6 - i) + ' h', imageId: null,
  })) });
const chemins = { '/app/': '../web/public/', '/assets/': '../assets/', '/admin/': '../web/admin/' };
const types = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };

// 364 jours fictifs se terminant aujourd'hui (Paris), valeurs reproductibles.
function agregat() {
  const fin = new Date('2026-12-02T00:00:00Z');
  const jours = Array.from({ length: 364 }, (_, i) => {
    const d = new Date(fin); d.setUTCDate(d.getUTCDate() - 363 + i);
    const lectures = (i * 7) % 5;
    return { date: d.toISOString().slice(0, 10), minutes: lectures * 40, lectures };
  });
  return { demo: false, total: jours.reduce((t, j) => t + j.lectures, 0), jours };
}

async function verifierGeometrieClassement(page, contexte) {
  const cartes = page.locator('.carte.classement');
  for (const carte of await cartes.all()) await carte.locator('time.widget-releve').waitFor();
  for (const edition of [false, true]) {
    await page.evaluate((actif) => {
      document.body.classList.toggle('edition', actif);
      for (const poignee of document.querySelectorAll('.redim-widget')) poignee.hidden = !actif;
    }, edition);
    const mesures = await cartes.evaluateAll((elements) => elements.map((carte) => {
      const rectangleTexte = (noeud) => {
        const plage = document.createRange();
        plage.selectNodeContents(noeud);
        return plage.getBoundingClientRect();
      };
      const liste = carte.querySelector('.rangs');
      const dernier = liste.lastElementChild;
      const pied = carte.querySelector('time.widget-releve');
      const texte = rectangleTexte(pied);
      const rang = dernier.getBoundingClientRect();
      const limites = carte.getBoundingClientRect();
      const poignee = carte.parentElement.querySelector('.redim-widget').getBoundingClientRect();
      const recouvrePoignee = (rect) => rect.left < poignee.right && rect.right > poignee.left
        && rect.top < poignee.bottom && rect.bottom > poignee.top;
      return {
        largeur: limites.width, hauteur: limites.height, hauteurCible: Number(carte.dataset.hauteurCible),
        attendus: Number(carte.dataset.rangsAttendus),
        nombre: liste.children.length, duree: pied.textContent, taille: parseFloat(getComputedStyle(pied).fontSize),
        espace: texte.top - liste.getBoundingClientRect().bottom,
        rangEntier: rang.bottom <= liste.getBoundingClientRect().bottom + .5
          && [...dernier.querySelectorAll('strong, div:not(.affiche) > span')].every((ligne) => {
            const rect = rectangleTexte(ligne);
            return rect.top >= rang.top - .5 && rect.bottom <= rang.bottom + .5;
          }),
        piedVisible: texte.height > 0 && texte.bottom <= limites.bottom,
        poigneeLibre: !recouvrePoignee(texte),
      };
    }));
    for (const m of mesures) {
      const cas = contexte + ' · ' + m.largeur + ' × ' + m.hauteur + (edition ? ' · édition' : '');
      if (m.hauteurCible) assert.deepEqual([m.largeur, m.hauteur], [364, m.hauteurCible], cas + ' · dimensions rendues');
      assert.equal(m.nombre, m.attendus, cas + ' · nombre de rangs');
      assert.match(m.duree, /^\d+ s$/, cas + ' · durée seule');
      assert.ok(m.taille > 0 && m.taille <= 11, cas + ' · taille du pied : ' + m.taille);
      assert.ok(m.espace >= 4, cas + ' · espace avant le pied : ' + m.espace + ' px');
      assert.ok(m.rangEntier, cas + ' · dernier rang entier');
      assert.ok(m.piedVisible, cas + ' · pied entier dans la carte');
      if (edition) assert.ok(m.poigneeLibre, cas + ' · poignée dégagée');
    }
  }
  await page.evaluate(() => {
    document.body.classList.remove('edition');
    for (const poignee of document.querySelectorAll('.redim-widget')) poignee.hidden = true;
  });
}

// Une configuration par moteur vérifie l'attente de 15 s (#608) et la mention de panne dans le titre (#596).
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
        await page.clock.install({ time: new Date('2026-12-02T12:00:00Z') });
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
            + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">'
            + (verifierPied ? '<link rel="stylesheet" href="/admin/editeur.css">' : '') + '<body class="' + (theme === 'sombre' ? 'sombre' : '') + '">'
            + '<main id="pages" style="position:relative;display:grid;justify-items:start;gap:12px;padding:12px"></main></body></html>' });
          if (url.pathname.startsWith('/api/widget/classement')) {
            appelsClassement.push(url.pathname);
            if (preparation && appelsClassement.length === 1) {
              return route.fulfill({ status: 503, json: { erreur: 'Indisponible' },
                headers: { 'Retry-After': '15', 'X-Source-Preparation': '1', 'Cache-Control': 'no-store' } });
            }
            await retenue;
            return route.fulfill({ json: classementFictif(url.pathname.endsWith('/11') ? 11 : 12),
              headers: verifierPied ? { 'X-Releve-Age': '15', 'X-Releve-Cycle': '60' } : {} });
          }
          if (url.pathname === '/api/widget/historique') {
            appels++;
            if (preparation && appels === 1) {
              return route.fulfill({ status: 503, json: { erreur: 'Indisponible' },
                headers: { 'Retry-After': '15', 'X-Source-Preparation': '1', 'Cache-Control': 'no-store' } });
            }
            await retenue;   // premier chargement lent : la réponse attend la capture de l'état neutre
            const headers = { 'X-Releve-Age': '0', 'X-Releve-Cycle': '600' };
            if (preparation && appels === 3) Object.assign(headers, { 'X-Releve-Echec': '1', 'X-Releve-Age': '660' });
            return route.fulfill({ json: agregat(), headers });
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
        const premiereReponse = preparation && Promise.all(['/historique', '/classement'].map((suffixe) =>
          page.waitForResponse((rep) => rep.status() === 503 && rep.url().endsWith(suffixe))));
        await page.evaluate(async ({ tailles, cellule, verifierPied }) => {
          const { fabriquerWidget } = await import('/app/widgets.js');
          for (const [w, h, nom, type, hauteur] of tailles) {
            const cadre = document.createElement('section');
            const titre = document.createElement('h2');
            titre.textContent = nom;
            titre.style.cssText = 'font: 600 14px system-ui; margin: 0 0 6px';
            const emplacement = document.createElement('div');
            emplacement.style.cssText = 'position:relative;width:' + (hauteur ? 364 : w * cellule + (w - 1) * 12)
              + 'px;height:' + (hauteur ?? h * cellule + (h - 1) * 12) + 'px';
            const carte = fabriquerWidget({ type, label: type === 'media-classement' ? 'Classement' : 'Activité Plex', config: {} }, { w, h });
            carte.style.width = carte.style.height = '100%';
            emplacement.append(carte);
            if (verifierPied && type === 'media-classement') {
              emplacement.className = 'element';
              emplacement.dataset.type = 'widget';
              carte.dataset.rangsAttendus = h === 2 ? '3' : h === 4 ? '5' : '6';
              if (hauteur) carte.dataset.hauteurCible = hauteur;
              const poignee = document.createElement('button');
              poignee.className = 'redim-widget';
              poignee.setAttribute('aria-label', 'Redimensionner');
              poignee.hidden = true;
              emplacement.append(poignee);
            }
            cadre.append(titre, emplacement);
            document.querySelector('main').append(cadre);
          }
        }, { tailles, cellule, verifierPied });
        if (preparation) {
          await premiereReponse;
          await page.clock.runFor(6_000);
          await page.evaluate(() => {
            for (const hidden of [true, false]) {
              Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
              document.dispatchEvent(new Event('visibilitychange'));
            }
            delete document.hidden;
          });
          await page.clock.runFor(500);
          assert.equal(appels, 1, contexte + ' · aucune relance anticipée');
          assert.equal(await page.locator('.carte.historique[data-releve="echec"]').count(), 0, contexte);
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
        if (preparation) await page.clock.runFor(10_000);
        await page.locator('.chaleur i').nth(51).waitFor({ timeout: 5_000 });
        await page.locator('.plex-semaine .plex-barre').first().waitFor();
        const classement = page.locator('.carte.classement-cinq');
        await classement.locator('.rangs li').first().waitFor();
        // Flèche « mois précédent » : une seule lecture du mois choisi, rendu sans état vide intermédiaire.
        const avantFleche = appelsClassement.length;
        const precedent = classement.getByRole('button', { name: 'Mois précédent' });
        await precedent.focus();
        await precedent.press('Enter');
        await classement.locator('.rangs li strong', { hasText: 'Titre fictif 11-1' }).waitFor();
        assert.deepEqual(appelsClassement.slice(avantFleche), ['/api/widget/classement/11'], contexte + ' · flèche');
        await page.evaluate(() => document.fonts.ready);
        // Une carte ne lit sa source qu’une fois à l’écran : on fait défiler jusqu’à chacune, puis on remonte.
        for (const carte of await page.locator('article.classement').all()) {
          await carte.scrollIntoViewIfNeeded();
          await carte.locator('.en-chargement, .rangs li, .podium li').first().waitFor({ timeout: 1_000 }).catch(() => {});
          await page.waitForFunction((c) => !c.classList.contains('en-chargement'), await carte.elementHandle(), { timeout: 5_000 });
        }
        await page.locator('.carte.historique').first().scrollIntoViewIfNeeded();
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
        assert.equal(await classement.locator('.rangs li').count(), 5, contexte + ' · classement (5 rangs en 4 × 4)');
        assert.equal(await page.locator('.carte.classement.hors-ligne').count(), 0, contexte);
        if (verifierPied) await verifierGeometrieClassement(page, contexte);
        if (preparation) {
          assert.equal(appels, 2, contexte + ' · relue après la préparation, une seule fois');
          const carte = page.locator('.carte.historique').first();
          await carte.scrollIntoViewIfNeeded();
          await page.waitForTimeout(200);
          await page.clock.fastForward(601_000);
          // Le pied existe déjà : on attend qu’il passe en échec après la relecture.
          await carte.locator('time.widget-releve[data-releve="echec"]').waitFor();
          const description = 'Échec de collecte · Dernier relevé il y a 11 min';
          assert.equal(await carte.locator('.description-releve-widget').textContent(), description, contexte);
          assert.equal(await carte.locator('.chaleur i').count(), 52, contexte);
          assert.equal(await carte.locator('.chaleur-legende').isVisible(), true, contexte);
          assert.ok(await carte.evaluate(c => c.querySelector('.chaleur-legende').getBoundingClientRect().bottom
            <= c.querySelector('.chaleur').getBoundingClientRect().top + 1), contexte + ' · légende au-dessus de la grille');
          assert.equal(await carte.locator('.widget-releve').count(), 1, contexte);
        }
        if (dossier) await page.locator('main').screenshot({ path: join(dossier, contexte + '.png') });
        assert.deepEqual(erreurs, [], contexte);
        // Vue publique : le widget ne lit que les routes publiques de widgets, jamais une route privée.
        assert.deepEqual(cheminsDemandes.filter((c) => c.startsWith('/admin') && c !== '/admin/editeur.css'), [], contexte + ' · routes privées');
        assert.ok(cheminsDemandes.filter((c) => c.startsWith('/api/')).every((c) => /^\/api\/widget\/(historique|classement(\/\d+)?)$/.test(c)),
          contexte + ' · ' + cheminsDemandes.filter((c) => c.startsWith('/api/')).join(', '));
        await page.close();
        rendus++;
      }
    }
  } finally { await navigateur.close(); }
}
console.log('Activité Plex · ' + rendus + ' rendus Playwright (chargement puis grille) sur données fictives.');
