// Recette : article voisin, barre de lecture sur une ligne, confirmation du marquage groupé et titre à la une entier.
// Données fictives servies par interception. Usage : node … [chromium|webkit].
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const moteur = process.argv[2] ?? 'chromium';
assert.ok(['chromium', 'webkit'].includes(moteur));
const { playwright } = await exigerNavigateur('Finitions des Actualités', { playwright: true });
const { expect } = playwright;
const origine = 'http://actualites-finitions.test';
const racine = new URL('../', import.meta.url);
const api = '/admin/api/prive/actualites/';
const titres = ['Le marché couvert rouvre ses portes au printemps après dix-huit mois de travaux', 'Une piste cyclable relie les deux rives',
  'La bibliothèque prolonge ses horaires'];

const navigateur = await playwright[moteur].launch(moteur === 'chromium'
  ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {});
try {
  for (const [format, width, height] of [['telephone', 390, 844], ['tablette', 1180, 820], ['bureau', 1440, 900]]) {
    for (const theme of ['light', 'dark']) {
      const articles = titres.map((titre, i) => ({ id: 'article-' + i, titre, source: 'Journal fictif', sourceId: 1,
        date: new Date(Date.now() - 3600_000 * (i + 1)).toISOString(), lu: false, favori: false, archive: false,
        texte: 'Texte fictif.', lien: 'https://journal.example/' + i }));
      const marquages = [];
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: format !== 'bureau', reducedMotion: 'reduce' });
      try {
        const page = await contexte.newPage();
        const erreurs = [];
        page.on('pageerror', (e) => erreurs.push(e.message));
        await page.route('**/*', async (route) => {
          const requete = route.request();
          const url = new URL(requete.url());
          const chemin = url.pathname;
          if (url.origin !== origine) return route.abort();
          if (chemin === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="fr"><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            ${['jetons', 'style', 'apps-apparence'].map((n) => `<link rel="stylesheet" href="/app/${n}.css">`).join('')}
            <body class="${theme === 'dark' ? 'sombre' : ''}"></body>` });
          const nonLus = articles.filter((a) => !a.lu).length;
          if (chemin === api + 'articles') return route.fulfill({ json: { configure: true, categories: [], suivante: false,
            sources: [{ id: 1, titre: 'Journal fictif', categorie: '' }], articles, nonLus, nonLusSelection: nonLus } });
          if (chemin === api + 'compteur') return route.fulfill({ json: { nonLus } });
          if (chemin === api + 'vues') return route.fulfill({ json: { vues: [] } });
          if (chemin === api + 'tout-lire') {
            marquages.push(requete.method());
            for (const a of articles) a.lu = true;
            return route.fulfill({ json: {} });
          }
          if (chemin.startsWith(api + 'article/')) {
            const article = articles.find((a) => a.id === chemin.split('/').pop());
            if (requete.method() === 'POST') Object.assign(article, requete.postDataJSON());
            return route.fulfill({ json: article });
          }
          const fichier = chemin.replace(/^\/app\/modules\/actualites\//, 'modules/actualites/portail/').replace(/^\/app\//, 'web/public/');
          if (!/^(web\/public|modules\/actualites\/portail)\/[a-z0-9-]+\.(js|css)$/.test(fichier)) return route.fulfill({ status: 404 });
          return route.fulfill({ body: await readFile(new URL(fichier, racine)), contentType: fichier.endsWith('.js') ? 'text/javascript' : 'text/css' });
        });
        await page.goto(origine);
        await page.evaluate(async () => {
          const { ouvrirActualites } = await import('/app/modules/actualites/actualites.js');
          ouvrirActualites({ autorise: () => true });
        });
        const app = page.locator('.actualites-fenetre[open]');
        await expect(app.locator('[data-article]')).toHaveCount(3);
        // Aucune ligne masquée par la limite de lignes : les jambages d’une police peuvent dépasser la boîte de quelques
        // pixels (Inter, police commune des recettes, #885) sans qu’une ligne du titre soit coupée.
        const masquees = await app.locator('.actualites-une strong').evaluate((n) =>
          Math.round((n.scrollHeight - n.clientHeight) / Number.parseFloat(getComputedStyle(n).lineHeight)));
        assert.equal(masquees, 0, `${format} : titre à la une entier`);

        // La confirmation : « Annuler » n’écrit rien et rend le focus, « Tout marquer comme lu » écrit une fois.
        const toutLire = app.getByRole('button', { name: 'Tout marquer comme lu' });
        await toutLire.click();
        const feuille = page.getByRole('dialog', { name: 'Marquer 3 articles comme lus ?' });
        await expect(feuille.getByRole('button', { name: 'Annuler' })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(feuille).toHaveCount(0);
        await expect(toutLire).toBeFocused();
        assert.deepEqual(marquages, []);

        await app.locator('[data-article="article-0"]').click();
        const titre = app.locator('.actualites-lecteur h2');
        await expect(titre).toHaveText(titres[0]);
        const precedent = app.getByRole('button', { name: 'Article précédent' });
        const suivant = app.getByRole('button', { name: 'Article suivant' });
        await expect(precedent).toBeDisabled();
        const lignes = await app.locator('.actualites-verre').evaluate((n) =>
          new Set([...n.children].map((c) => Math.round(c.getBoundingClientRect().top))).size);
        assert.equal(lignes, 1, `${format} : barre de lecture sur une ligne`);
        for (const nom of ['Retour aux articles', 'Article suivant']) {
          const boite = await app.getByRole('button', { name: nom }).boundingBox();
          assert.ok(boite.height >= 43.5 && boite.width >= 43.5, `${format} : ${nom} fait 44 px`);
        }
        await expect(app.getByRole('button', { name: 'Marquer non lu' })).toBeVisible();
        await expect(app.locator('.actualites-navigation')).toBeHidden();
        await suivant.click();
        await expect(titre).toHaveText(titres[1]);
        await expect(titre).toBeFocused();
        await page.keyboard.press('j');
        await expect(titre).toHaveText(titres[2]);
        await expect(suivant).toBeDisabled();
        await page.keyboard.press('k');
        await expect(titre).toHaveText(titres[1]);
        await app.getByRole('button', { name: 'Retour aux articles' }).click();
        await expect(app.locator('[data-article="article-1"]')).toBeFocused();

        // Les deux derniers restent non lus si on n’en a lu qu’un : ici tous ont été ouverts, on en remet un à lire.
        articles[2].lu = false;
        await app.locator('[data-choix="tous"]').dispatchEvent('click');
        await toutLire.click();
        await page.locator('.actualites-feuille').getByRole('button', { name: 'Tout marquer comme lu' }).click();
        await expect.poll(() => marquages).toEqual(['POST']);
        await expect(toutLire).toHaveCount(0);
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
