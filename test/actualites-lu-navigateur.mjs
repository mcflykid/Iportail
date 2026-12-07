// Recette : pastille « Déjà lu », bouton « ⋯ » compact à zone tactile de 44 px, et marquage lu à l’ouverture d’un article.
// Données fictives servies par interception. CAPTURES_ACTUALITES=<dossier hors dépôt> enregistre les captures de chaque format.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const moteur = process.argv[2] ?? 'chromium';
assert.ok(['chromium', 'webkit'].includes(moteur));
const { playwright } = await exigerNavigateur('Pastille lu des Actualités', { playwright: true });
const { expect } = playwright;
const origine = 'http://actualites-lu.test';
const racine = new URL('../', import.meta.url);
const api = '/admin/api/prive/actualites/';
const captures = process.env.CAPTURES_ACTUALITES;
// Une image claire et une sombre : la pastille et le bouton doivent rester lisibles sur les deux.
const images = {
  ['c'.repeat(24)]: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#f4f1ea"/><circle cx="250" cy="40" r="26" fill="#ffe9a8"/></svg>',
  ['d'.repeat(24)]: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#20262e"/><circle cx="60" cy="40" r="24" fill="#3c4652"/></svg>',
};
const date = new Date(Date.now() - 3600_000).toISOString();
const titres = ['Le marché couvert rouvre ses portes au printemps', 'Une nouvelle piste cyclable relie les deux rives',
  'La bibliothèque prolonge ses horaires d’été', 'Concert gratuit samedi au jardin public', 'Le club local remporte la coupe régionale',
  'Travaux de nuit sur la ligne de tramway'];
const initiaux = () => titres.map((titre, index) => ({
  id: 'article-' + index, titre, source: 'Journal fictif', sourceId: 1, date, lu: index % 3 === 1, favori: false, archive: false,
  texte: 'Texte fictif de l’article.', lien: 'https://journal.example/articles/' + index,
  imageId: index % 2 ? 'c'.repeat(24) : 'd'.repeat(24),
}));

const navigateur = await playwright[moteur].launch(moteur === 'chromium'
  ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {});
try {
  if (captures) await mkdir(captures, { recursive: true });
  for (const [format, width, height] of [['telephone', 390, 844], ['tablette', 820, 1180], ['bureau', 1280, 900]]) {
    for (const theme of ['light', 'dark']) {
      const articles = initiaux();
      const ecritures = [];
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: width <= 820, reducedMotion: 'reduce' });
      try {
        const page = await contexte.newPage();
        const erreurs = [];
        page.on('pageerror', (erreur) => erreurs.push(erreur.message));
        await page.route('**/*', async (route) => {
          const requete = route.request();
          const url = new URL(requete.url());
          const chemin = url.pathname;
          if (url.origin !== origine) return route.abort();
          if (chemin === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
            <html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">
            <link rel="stylesheet" href="/app/apps-apparence.css"><body class="${theme === 'dark' ? 'sombre' : ''}"></body>` });
          if (chemin === api + 'articles') return route.fulfill({ json: { configure: true, categories: [], suivante: false,
            sources: [{ id: 1, titre: 'Journal fictif', categorie: '' }], articles, nonLus: articles.filter((a) => !a.lu).length,
            nonLusSelection: articles.filter((a) => !a.lu).length } });
          if (chemin === api + 'compteur') return route.fulfill({ json: { nonLus: articles.filter((a) => !a.lu).length } });
          if (chemin === api + 'vues') return route.fulfill({ json: { vues: [] } });
          if (chemin.startsWith(api + 'image/')) {
            const svg = images[chemin.split('/').pop()];
            return svg ? route.fulfill({ contentType: 'image/svg+xml', body: svg }) : route.fulfill({ status: 404 });
          }
          if (chemin.startsWith(api + 'article/')) {
            const article = articles.find((a) => a.id === chemin.split('/').pop());
            if (requete.method() === 'POST') {
              const corps = requete.postDataJSON();
              ecritures.push({ id: article.id, corps });
              Object.assign(article, corps);
            }
            return route.fulfill({ json: article });
          }
          const fichier = chemin.replace(/^\/app\/modules\/actualites\//, 'modules/actualites/portail/').replace(/^\/app\//, 'web/public/');
          if (/^(web\/public|modules\/actualites\/portail)\/[a-z0-9-]+\.(js|css)$/.test(fichier)) {
            const body = await readFile(new URL(fichier, racine));
            return route.fulfill({ body, contentType: fichier.endsWith('.js') ? 'text/javascript' : 'text/css' });
          }
          return route.fulfill({ status: 404 });
        });
        await page.goto(origine);
        await page.evaluate(async () => {
          const { ouvrirActualites } = await import('/app/modules/actualites/actualites.js');
          ouvrirActualites({ autorise: () => true });
        });
        const app = page.locator('.actualites-fenetre[open]');
        await expect(app.locator('[data-article]')).toHaveCount(titres.length);
        await expect(app.locator('.actualites-visuel > img:not(.actualites-logo)').first()).toBeVisible();

        // 1. La pastille marque les seuls articles lus, dans le coin haut gauche, avec un libellé accessible.
        const lu = app.locator('[data-article="article-1"]');
        const nonLu = app.locator('[data-article="article-0"]');
        await expect(lu.locator('.actualites-deja-lu')).toBeVisible();
        await expect(nonLu.locator('.actualites-deja-lu')).toHaveCount(0);
        await expect(app.locator('.actualites-deja-lu')).toHaveCount(2);
        await expect(lu).toHaveAccessibleName(/Déjà lu/);
        await expect(nonLu).not.toHaveAccessibleName(/Déjà lu/);
        const carte = await lu.boundingBox();
        const pastille = await lu.locator('.actualites-deja-lu').boundingBox();
        assert.ok(pastille.x - carte.x <= 12 && pastille.y - carte.y <= 12, 'la pastille est dans le coin haut gauche');
        assert.ok(pastille.height <= 24 && pastille.width <= 48, 'la pastille reste discrète');

        // 2. Le bouton « ⋯ » montre un carré de 28 px, mais répond sur 44 × 44 px sans dépasser la carte.
        for (const id of ['article-0', 'article-1']) {
          const actions = app.locator(`[data-actions-article="${id}"]`);
          const boite = await actions.boundingBox();
          const ligne = await app.locator(`[data-article="${id}"]`).boundingBox();
          assert.ok(boite.width <= 30 && boite.height <= 30, `carré visible compact (${boite.width}×${boite.height})`);
          const zone = await actions.evaluate((n) => {
            const r = n.getBoundingClientRect();
            const touche = (x, y) => document.elementFromPoint(x, y) === n;
            return { coins: [touche(r.left - 7, r.top - 7), touche(r.right + 7, r.bottom + 7), touche(r.left - 7, r.bottom + 7)],
              horsZone: touche(r.left - 10, r.bottom + 10) };
          });
          assert.deepEqual(zone.coins, [true, true, true], 'la zone tactile atteint 44 × 44 px');
          assert.equal(zone.horsZone, false);
          assert.ok(boite.x + boite.width + 8 <= ligne.x + ligne.width + .5 && boite.y - 8 >= ligne.y - .5, 'la zone reste dans la carte');
        }
        const actions = app.locator('[data-actions-article="article-0"]');
        await actions.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(actions).toBeFocused();
        const focus = await actions.evaluate((n) => { const s = getComputedStyle(n); return { outline: s.outlineStyle, anneau: s.boxShadow }; });
        assert.notEqual(focus.outline, 'none', 'le focus clavier reste visible');
        assert.match(focus.anneau, /rgb\(255, 255, 255\)/, 'un anneau blanc sépare le focus de l’image');
        await actions.click();
        const panneau = app.locator('#actualites-actions-article-0');
        await expect(panneau).toBeVisible();
        const commande = await actions.boundingBox();
        const menu = await panneau.boundingBox();
        assert.ok(menu.y >= commande.y + commande.height, 'le menu s’ouvre sous le bouton');
        if (captures) await page.screenshot({ path: join(captures, `actualites-${format}-${theme}-menu.png`) });
        await page.keyboard.press('Escape');
        await expect(panneau).toBeHidden();
        if (captures) {
          await app.locator('.actualites-contenu').evaluate((n) => { n.scrollTop = 0; });
          await page.screenshot({ path: join(captures, `actualites-${format}-${theme}.png`) });
        }

        // 3. Ouvrir un article non lu l’écrit comme lu ; la liste le montre au retour.
        await nonLu.click();
        await expect(app.getByRole('button', { name: 'Marquer non lu' })).toBeVisible();
        await expect.poll(() => ecritures.length).toBe(1);
        assert.deepEqual(ecritures[0], { id: 'article-0', corps: { lu: true } });
        await app.getByRole('button', { name: 'Retour aux articles' }).click();
        await expect(app.locator('[data-article="article-0"] .actualites-deja-lu')).toBeVisible();
        // Un article déjà lu ne déclenche aucune nouvelle écriture.
        await app.locator('[data-article="article-1"]').click();
        await expect(app.getByRole('button', { name: 'Marquer non lu' })).toBeVisible();
        await app.getByRole('button', { name: 'Retour aux articles' }).click();
        await expect(app.locator('[data-article]')).toHaveCount(titres.length);
        assert.equal(ecritures.length, 1);
        assert.deepEqual(erreurs, []);
        console.log(`ok · ${moteur} · ${format} · ${theme}`);
      } finally {
        await contexte.close();
      }
    }
  }
} finally {
  await navigateur.close();
}
