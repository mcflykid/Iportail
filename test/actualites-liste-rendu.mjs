// Recette : affichage « Liste » d’Actualités (aucune image dans la liste, choix conservé, commande segmentée au clavier).
// Données fictives servies par interception. Usage : node … [chromium|webkit].
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const moteur = process.argv[2] ?? 'chromium';
assert.ok(['chromium', 'webkit'].includes(moteur));
const { playwright } = await exigerNavigateur('Affichage en liste des Actualités', { playwright: true });
const { expect } = playwright;
const origine = 'http://actualites-liste.test';
const racine = new URL('../', import.meta.url);
const api = '/admin/api/prive/actualites/';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a37cAAAAASUVORK5CYII=', 'base64');
const titres = ['Le marché couvert rouvre ses portes au printemps après dix-huit mois de travaux importants dans tout le quartier ancien',
  'Une piste cyclable relie les deux rives', 'La bibliothèque prolonge ses horaires'];

const navigateur = await playwright[moteur].launch(moteur === 'chromium'
  ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {});
try {
  for (const [format, width, height] of [['telephone', 390, 844], ['tablette', 1180, 820], ['bureau', 1440, 900]]) {
    for (const theme of ['light', 'dark']) {
      const articles = titres.map((titre, i) => ({ id: 'article-' + i, titre, source: 'Journal fictif', sourceId: 1,
        imageId: String(i + 1).repeat(24), date: new Date(Date.now() - 3600_000 * (i + 1)).toISOString(), lu: i === 2, favori: false,
        archive: false, texte: 'Texte fictif.', lien: 'https://journal.example/' + i }));
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: format !== 'bureau', reducedMotion: 'reduce' });
      try {
        const page = await contexte.newPage();
        const erreurs = [], images = [];
        page.on('pageerror', (e) => erreurs.push(e.message));
        await page.route('**/*', async (route) => {
          const url = new URL(route.request().url());
          const chemin = url.pathname;
          if (url.origin !== origine) return route.abort();
          if (chemin === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="fr"><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            ${['jetons', 'style', 'apps-apparence'].map((n) => `<link rel="stylesheet" href="/app/${n}.css">`).join('')}
            <body class="${theme === 'dark' ? 'sombre' : ''}"></body>` });
          if (chemin.startsWith(api + 'image/')) { images.push(chemin); return route.fulfill({ body: png, contentType: 'image/png' }); }
          const nonLus = articles.filter((a) => !a.lu).length;
          if (chemin === api + 'articles') return route.fulfill({ json: { configure: true, categories: [], suivante: false,
            sources: [{ id: 1, titre: 'Journal fictif', categorie: '' }], articles, nonLus, nonLusSelection: nonLus } });
          if (chemin === api + 'compteur') return route.fulfill({ json: { nonLus } });
          if (chemin === api + 'vues') return route.fulfill({ json: { vues: [] } });
          if (chemin.startsWith(api + 'article/')) {
            const article = articles.find((a) => a.id === chemin.split('/').pop());
            if (route.request().method() === 'POST') Object.assign(article, route.request().postDataJSON());
            return route.fulfill({ json: article });
          }
          const fichier = chemin.replace(/^\/app\/modules\/actualites\//, 'modules/actualites/portail/').replace(/^\/app\//, 'web/public/');
          if (!/^(web\/public|modules\/actualites\/portail)\/[a-z0-9-]+\.(js|css)$/.test(fichier)) return route.fulfill({ status: 404 });
          return route.fulfill({ body: await readFile(new URL(fichier, racine)), contentType: fichier.endsWith('.js') ? 'text/javascript' : 'text/css' });
        });
        const ouvrir = async () => {
          await page.goto(origine);
          await page.evaluate(async () => {
            const { setCsrf } = await import('/app/connexion.js');
            setCsrf('jeton-fictif');
            const { ouvrirActualites } = await import('/app/modules/actualites/actualites.js');
            ouvrirActualites({ autorise: () => true });
          });
          const app = page.locator('.actualites-fenetre[open]');
          await expect(app.locator('[data-article]')).toHaveCount(3);
          return app;
        };

        let app = await ouvrir();
        // Sélection : clavier sur tous les formats, appui long tactile sur téléphone et tablette.
        const plus = app.locator('.actualites-plus');
        const groupes = app.locator('summary');
        const ouvrirNav = app.locator('.actualites-navigation');
        if (await ouvrirNav.isVisible()) await ouvrirNav.click();
        const groupe = groupes.first();
        await groupe.click();
        await expect(groupe.locator('..')).not.toHaveAttribute('open', '');
        await groupe.press('Enter');
        await expect(groupe.locator('..')).toHaveAttribute('open', '');
        if (format !== 'bureau') {
          await groupe.tap();
          await expect(groupe.locator('..')).not.toHaveAttribute('open', '');
          await groupe.tap();
          await expect(groupe.locator('..')).toHaveAttribute('open', '');
        }
        if (await ouvrirNav.isVisible()) await ouvrirNav.click();
        await plus.click();
        const selectionner = app.getByRole('button', { name: 'Sélectionner' });
        await selectionner.focus();
        await page.keyboard.press('Enter');
        const cases = app.locator('[data-selection-article]');
        await expect(cases).toHaveCount(3);
        await expect(cases.first()).toBeFocused();
        await page.keyboard.press('Space');
        await expect(cases.first()).toBeChecked();
        await expect(app.getByRole('status').filter({ hasText: '1 article sélectionné' })).toBeVisible();
        await expect(app.getByRole('button', { name: 'Marquer comme lu', exact: true })).toBeEnabled();
        await page.keyboard.press('Escape');
        await expect(selectionner).toBeFocused();
        await expect(cases).toHaveCount(0);
        if (format !== 'bureau') {
          await plus.click();
          const article = app.locator('[data-article="article-0"]');
          const position = await article.boundingBox();
          const point = { pointerId: 7, pointerType: 'touch', isPrimary: true,
            clientX: position.x + position.width / 2, clientY: position.y + position.height / 2 };
          await article.dispatchEvent('pointerdown', point);
          await page.waitForTimeout(550);
          await article.dispatchEvent('pointerup', point);
          await expect(app.locator('[data-selection-article]').first()).toBeChecked();
          await expect(app.getByRole('status').filter({ hasText: '1 article sélectionné' })).toBeVisible();
          await app.getByRole('button', { name: 'Terminé' }).click();
        }
        // Cartes par défaut : des images sont demandées.
        await expect(app.getByRole('radio', { name: 'Cartes' })).toBeChecked();
        await expect.poll(() => images.length).toBeGreaterThan(0);

        // Commande segmentée au clavier : flèche vers « Liste », focus conservé sur le choix actif.
        const cartes = app.getByRole('radio', { name: 'Cartes' });
        await cartes.focus();
        await page.keyboard.press('ArrowRight');
        const liste = app.getByRole('radio', { name: 'Liste' });
        await expect(liste).toBeChecked();
        await expect(liste).toBeFocused();
        assert.equal(await app.getByRole('radiogroup', { name: 'Affichage des articles' }).count(), 1);
        const boite = await liste.locator('xpath=..').boundingBox();
        assert.ok(boite.height >= 40, `${format} : cible tactile de la commande`);

        // Liste : plus d’image ni de requête vers les images après rechargement.
        images.length = 0;
        app = await ouvrir();
        await plus.click();
        await expect(app.getByRole('radio', { name: 'Liste' })).toBeChecked();
        await page.waitForTimeout(300);
        assert.equal(await app.locator('.actualites-liste img').count(), 0, `${format} : aucune <img> dans la liste`);
        assert.deepEqual(images, [], `${format} : aucune requête /image/ en mode Liste`);
        assert.equal(await app.locator('.actualites-grille-liste').count(), 1);
        // Titre sur deux lignes au plus, pas de débordement horizontal, état non lu visible et lu annoncé.
        const mesures = await app.locator('[data-article="article-0"] strong').evaluate((n) => {
          const s = getComputedStyle(n);
          return { lignes: n.getBoundingClientRect().height / parseFloat(s.lineHeight), clip: n.scrollHeight > n.clientHeight };
        });
        assert.ok(mesures.lignes <= 2.05, `${format} : titre sur 2 lignes au plus (${mesures.lignes})`);
        const defile = await app.locator('.actualites-contenu').evaluate((n) => n.scrollWidth > n.clientWidth + 1);
        assert.equal(defile, false, `${format} : pas de débordement horizontal`);
        await expect(app.locator('[data-article="article-0"] .actualites-point')).toHaveCount(1);
        await expect(app.locator('[data-article="article-2"] .actualites-point')).toHaveCount(0);
        await expect(app.locator('[data-article="article-2"] .sr-only')).toHaveText('Déjà lu');

        await plus.click();
        // L’article ouvert garde sa photo.
        await app.locator('[data-article="article-0"]').click();
        await expect(app.locator('.actualites-lecteur h2')).toHaveText(titres[0]);
        await expect(app.locator('.actualites-photo img')).toHaveCount(1);
        await expect.poll(() => images.length).toBeGreaterThan(0);
        await app.getByRole('button', { name: 'Retour aux articles' }).click();
        await expect(app.locator('[data-article="article-0"]')).toBeFocused();
        assert.equal(await app.locator('.actualites-liste img').count(), 0, `${format} : toujours aucune <img> au retour`);

        await plus.click();
        // Retour aux cartes puis rechargement : le choix est conservé.
        await app.getByRole('radio', { name: 'Cartes' }).click();
        await expect(app.getByRole('radio', { name: 'Cartes' })).toBeFocused();
        await expect(app.locator('.actualites-grille-liste')).toHaveCount(0);
        app = await ouvrir();
        await plus.click();
        await expect(app.getByRole('radio', { name: 'Cartes' })).toBeChecked();
        assert.deepEqual(erreurs, []);
        if (theme === 'light' || format === 'tablette') {
          await app.getByRole('radio', { name: 'Liste' }).click();
          await page.screenshot({ path: process.env.CAPTURES ? `${process.env.CAPTURES}/liste-${moteur}-${format}-${theme}.png` : undefined });
        }
        console.log(`ok · ${moteur} · ${format} · ${theme}`);
      } finally {
        await contexte.close();
      }
    }
  }
} finally {
  await navigateur.close();
}
