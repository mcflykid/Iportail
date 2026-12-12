import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const moteur = process.argv[2] ?? 'webkit';
assert.ok(['chromium', 'webkit'].includes(moteur));
const { playwright } = await exigerNavigateur('Transition des Actualités', { playwright: true });
const { expect } = playwright;
const origine = 'http://actualites-recette.test';
const racine = new URL('../', import.meta.url);
const imageId = 'a'.repeat(24);
const vignette = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNwaDgAAAKEAYEml6crAAAAAElFTkSuQmCC', 'base64');
const date = new Date().toISOString();
const articles = Array.from({ length: 48 }, (_, index) => ({
  id: String(index), titre: 'Rivage ' + index, source: 'Journal fictif', sourceId: 'journal',
  date, texte: 'Observation fictive du rivage.\n\nDeuxième paragraphe fourni par le flux.',
  lien: 'https://journal.example/articles/' + index, imageId: index % 2 === 0 ? imageId : undefined,
}));
const api = '/admin/api/prive/actualites/';
const premierePage = {
  configure: true, categories: ['Nature'], sources: [{ id: 'journal', titre: 'Journal fictif', categorie: 'Nature' }],
  suivante: true,
};

async function verifierParcoursDepuisAccueil(navigateur) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-actualites-focus-'));
  let application;
  try {
    const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
    disposition.pages = [{ id: 'recette', elements: [{ type: 'systeme', id: 'actualites', col: 0, lig: 0, w: 1, h: 1 }] }];
    disposition.dock = ['reglages'];
    disposition.widgets = {};
    await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));

    let code;
    application = creerApplication({
      dossierDonnees: dossier, env: { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0' },
      journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
    });
    assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
    application.admin.listen(0, '127.0.0.1');
    await once(application.admin, 'listening');
    const adresse = 'http://127.0.0.1:' + application.admin.address().port;

    for (const mode of ['plein-ecran', 'fenetres']) {
      const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
      try {
        const session = application.auth.creerSession();
        await contexte.addCookies([{ name: application.auth.nomCookie, value: session.jeton, url: adresse, httpOnly: true }]);
        await contexte.addInitScript((valeur) => localStorage.setItem('nexus-ouverture-apps', valeur), mode);
        await contexte.route('**/*', (route) => new URL(route.request().url()).origin === adresse ? route.continue() : route.abort());
        const page = await contexte.newPage();
        const article = articles[1];
        await page.route(adresse + api + 'articles?*', (route) =>
          route.fulfill({ json: { ...premierePage, suivante: false, articles: [article] } }));
        await page.route(adresse + api + 'article/' + article.id, (route) => route.fulfill({ json: article }));
        await page.route(adresse + api + 'vues', (route) => route.fulfill({ json: { vues: [] } }));

        await page.goto(adresse + '/admin/');
        const lanceur = page.locator('#pages [data-page-id="recette"] [data-systeme="actualites"]');
        await expect(lanceur).toBeVisible();
        await expect(async () => {
          await lanceur.focus();
          assert.equal(await lanceur.evaluate((n) => n === document.activeElement), true);
        }).toPass({ timeout: 5000 });
        await page.keyboard.press('Enter');

        const dialogue = page.locator('.actualites-fenetre[open]');
        const titre = dialogue.getByRole('heading', { name: 'Actualités', exact: true });
        await expect(titre).toBeFocused();
        await expect(titre).toBeInViewport();
        assert.equal(await dialogue.evaluate((n) => n.classList.contains('app-plein-ecran')), mode === 'plein-ecran');
        const carte = dialogue.locator('[data-article="' + article.id + '"]');
        await expect(carte).toBeVisible();
        await expect(titre).toBeFocused();
        await carte.press('Enter');
        await expect(dialogue.locator('.actualites-lecteur').getByRole('heading', { name: article.titre })).toBeFocused();

        await page.keyboard.press('Escape');
        await expect(carte).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialogue).toHaveCount(0);
        await expect(lanceur).toBeFocused();
        await expect.poll(() => lanceur.evaluate((n) => {
          const style = getComputedStyle(n);
          return [style.outlineStyle, style.boxShadow];
        })).toEqual(['none', 'none']);
        await lanceur.click();
        await expect(titre).toBeFocused();
        if (mode === 'plein-ecran') {
          await dialogue.locator('.trait-accueil').click();
        } else {
          await dialogue.locator('.commandes-flottantes').hover();
          await dialogue.getByRole('button', { name: 'Afficher les commandes de la fenêtre' }).click();
          await dialogue.getByRole('button', { name: 'Fermer', exact: true }).click();
        }
        await expect(dialogue).toHaveCount(0);
        await expect.poll(() => lanceur.evaluate((n) => {
          const style = getComputedStyle(n);
          return [style.outlineStyle, style.boxShadow];
        })).toEqual(['none', 'none']);
        console.log(moteur, mode, 'Actualités · focus rendu au lanceur');
      } finally {
        await contexte.close();
      }
    }
  } finally {
    await application?.arreterModules?.();
    if (application?.admin.listening) await new Promise((ok) => application.admin.close(ok));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const navigateur = await playwright[moteur].launch(moteur === 'chromium'
  ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {});
try {
  await verifierParcoursDepuisAccueil(navigateur);
  for (const [width, height] of [[1280, 900], [820, 1180], [430, 932]]) {
    for (const mode of ['plein-ecran', 'fenetres']) {
      for (const [duree, theme, reduit] of [[280, 'light', false], [450, 'light', false],
        [280, 'dark', false], [450, 'dark', false], [450, 'light', true]]) {
        const contexte = await navigateur.newContext({
          viewport: { width, height }, colorScheme: theme, hasTouch: width <= 820,
          reducedMotion: reduit ? 'reduce' : 'no-preference',
        });
        try {
          const page = await contexte.newPage();
          const premiereReponse = page.waitForResponse((reponse) => {
            const url = new URL(reponse.url());
            return url.origin === origine && url.pathname === api + 'articles' && url.searchParams.get('page') === '0';
          });
          const erreurs = [];
          page.on('pageerror', (erreur) => erreurs.push(erreur.message));
          await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            const chemin = url.pathname;
            if (url.origin !== origine) return route.abort();
            if (chemin === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
              <html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
              <link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">
              <link rel="stylesheet" href="/app/apps-apparence.css"><body class="${theme === 'dark' ? 'sombre' : ''}"></body>` });
            if (chemin === api + 'articles') {
              const numero = Number(url.searchParams.get('page'));
              const selection = articles.filter((a) => !url.searchParams.get('recherche') || a.titre.includes(url.searchParams.get('recherche')));
              return route.fulfill({ json: { ...premierePage, suivante: numero === 0, articles: selection.slice(numero * 24, (numero + 1) * 24) } });
            }
            if (chemin === api + 'image/' + imageId) return route.fulfill({ contentType: 'image/png', body: vignette });
            if (chemin.startsWith(api + 'article/')) return route.fulfill({ json: articles.find((a) => a.id === chemin.split('/').pop()) });
            const fichier = chemin.replace(/^\/app\/modules\/actualites\//, 'modules/actualites/portail/').replace(/^\/app\//, 'web/public/');
            if (/^(web\/public|modules\/actualites\/portail)\/[a-z0-9-]+\.(js|css)$/.test(fichier)) {
              const body = await readFile(new URL(fichier, racine));
              return route.fulfill({ body, contentType: fichier.endsWith('.js') ? 'text/javascript' : 'text/css' });
            }
            return route.fulfill({ status: 404 });
          });
          await page.goto(origine);
          const support = await page.evaluate(async ({ mode, duree }) => {
            const { choisirOuvertureApps } = await import('/app/fenetres.js');
            await choisirOuvertureApps(mode);
            if (duree === 280) document.documentElement.style.setProperty('--actualites-duree-transition', '280ms');
            window.transitionsActualites = [];
            const demarrer = document.startViewTransition?.bind(document);
            if (demarrer) document.startViewTransition = (mutation) => {
              const noms = () => [...document.querySelectorAll('[style*="view-transition-name"]')].map((e) => e.style.viewTransitionName);
              const avant = noms();
              const transition = demarrer(mutation);
              transition.ready.then(() => {
                const titre = getComputedStyle(document.documentElement, '::view-transition-group(actualites-transition-titre)');
                window.transitionsActualites.push({ avant, apres: noms(), duree: titre.animationDuration });
              }, (erreur) => window.transitionsActualites.push({ erreur: erreur.message }));
              return transition;
            };
            const { ouvrirActualites } = await import('/app/modules/actualites/actualites.js');
            ouvrirActualites({ autorise: () => true });
            return Boolean(demarrer);
          }, { mode, duree });
          const app = page.locator('.actualites-fenetre[open]');
          await expect(app).toBeVisible();
          assert.equal(await app.evaluate((n) => n.classList.contains('app-plein-ecran')), mode === 'plein-ecran');
          const ouvrirRubriques = app.getByRole('button', { name: '‹ Rubriques' });
          const reponse = await premiereReponse;
          assert.equal(reponse.status(), 200);
          const listeInitiale = await reponse.json();
          assert.equal(listeInitiale.articles.length, 24);
          await expect(app.locator('[data-article]')).toHaveCount(24);
          await expect(app.locator('[data-article="0"]')).toBeVisible();
          for (const id of [0, 1]) {
            const actions = app.locator(`[data-actions-article="${id}"]`);
            const panneau = app.locator(`#actualites-actions-${id}`);
            await actions.click();
            await expect(panneau).toBeVisible();
            const commande = await actions.boundingBox();
            const menu = await panneau.boundingBox();
            assert.ok(menu.y >= commande.y + commande.height && menu.height <= 120,
              'le menu reste compact sous le bouton de la carte');
            await actions.press('Escape');
            await expect(panneau).toBeHidden();
          }
          if (await ouvrirRubriques.isVisible()) await ouvrirRubriques.click();
          const filtre = app.getByRole('button', { name: 'Nature', exact: true });
          await filtre.click();
          await expect(app.getByRole('heading', { name: 'Nature', exact: true })).toBeVisible();
          if (await ouvrirRubriques.isVisible()) await ouvrirRubriques.click();
          await app.getByRole('button', { name: 'Rechercher', exact: true }).click();
          const recherche = app.getByRole('searchbox');
          await Promise.all([
            page.waitForRequest((r) => {
              const params = new URL(r.url()).searchParams;
              return params.get('recherche') === 'Rivage' && params.get('categorie') === 'Nature';
            }),
            recherche.fill('Rivage'),
          ]);
          await recherche.press('Enter');
          await app.getByRole('button', { name: 'Suivante' }).click();
          const contenu = app.locator('.actualites-contenu');
          for (const [id, touche] of [[44, 'Escape'], [45, null], [44, 'Escape']]) {
            const carte = app.locator(`[data-article="${id}"]`);
            await carte.evaluate((n) => n.scrollIntoView({ block: 'center' }));
            if (id % 2 === 0) await expect.poll(() => carte.locator('img').evaluate((n) => n.naturalWidth)).toBeGreaterThan(0);
            await carte.focus();
            const position = await contenu.evaluate((n) => n.scrollTop);
            assert.ok(position > 0);
            if (width <= 820 && !touche) await carte.tap();
            else await page.keyboard.press('Enter');
            const lecteur = app.locator('.actualites-lecteur');
            await expect(lecteur.getByRole('heading', { name: 'Rivage ' + id })).toBeFocused();
            await expect(lecteur.getByText('Deuxième paragraphe fourni par le flux.')).toBeVisible();
            await expect(lecteur.getByRole('link', { name: /Ouvrir l’original/ }))
              .toHaveAttribute('href', 'https://journal.example/articles/' + id);
            if (id % 2 === 0) await expect.poll(() => lecteur.locator('img').evaluate((n) => n.naturalWidth)).toBeGreaterThan(0);
            else await expect(lecteur.locator('img')).toHaveCount(0);
            await expect(page.locator('html[data-transition-actualites]')).toHaveCount(0);
            if (touche) await page.keyboard.press(touche);
            else await lecteur.getByRole('button', { name: 'Retour aux articles' }).click();
            await expect(carte).toBeFocused();
            // En portrait, le champ reste dans le volet fermé pendant la lecture de la liste.
            await expect(app.locator('.actualites-recherche input')).toHaveValue('Rivage');
            await expect(app.locator('[data-choix="cat:Nature"]')).toHaveAttribute('aria-pressed', 'true');
            await expect(app.getByRole('heading', { name: 'Nature', exact: true })).toBeVisible();
            await expect(app.getByRole('button', { name: 'Précédente' })).toBeEnabled();
            assert.ok(Math.abs(await contenu.evaluate((n) => n.scrollTop) - position) <= 1);
            await expect(page.locator('html[data-transition-actualites]')).toHaveCount(0);
          }
          const mesures = await page.evaluate(() => window.transitionsActualites);
          const noms = ['actualites-transition-titre', 'actualites-transition-image'];
          const paires = [noms, noms, noms.slice(0, 1), noms.slice(0, 1), noms, noms];
          assert.equal(mesures.length, support && !reduit ? paires.length : 0, JSON.stringify(mesures));
          mesures.forEach((mesure, index) => {
            assert.deepEqual(mesure.avant.sort(), [...paires[index]].sort());
            assert.deepEqual(mesure.apres.sort(), [...paires[index]].sort());
            assert.equal(Math.round(Number.parseFloat(mesure.duree) * (mesure.duree.endsWith('ms') ? 1 : 1000)), duree);
          });
          assert.deepEqual(erreurs, []);
          console.log(moteur, width, height, mode, theme, reduit ? 'mouvements réduits' : duree + ' ms', support ? 'API présente' : 'repli');
        } finally {
          await contexte.close();
        }
      }
    }
  }
} finally {
  await navigateur.close();
}
