// Recette : vues entières au téléphone, planning sans recouvrement, filtres retenus, clavier et balayage.
// Données fictives servies par interception. Usage : node … [chromium|webkit].
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { argumentsChromium, exigerNavigateur } from '../../../outils/navigateur.mjs';

const moteur = process.argv[2] ?? 'chromium';
assert.ok(['chromium', 'webkit'].includes(moteur));
const { playwright } = await exigerNavigateur('Finitions du Calendrier', { playwright: true });
const { expect } = playwright;
const origine = 'http://calendrier-finitions.test';
const racine = new URL('../../../', import.meta.url);
const jour = '2026-12-08';
const sortie = (titre, heure, type = 'serie') => ({ date: jour, heure, titre, detail: '', type, source: 'sonarr', etat: 'manquant' });
const elements = [sortie('Journée une', ''), sortie('Journée deux', '', 'film'), sortie('Journée trois', '', 'album'),
  sortie('Soir un', '19 h 30'), sortie('Soir deux', '19 h 30', 'film'), sortie('Soir trois', '20 h')];

const navigateur = await playwright[moteur].launch(moteur === 'chromium'
  ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {});
try {
  for (const [format, width, height] of [['telephone', 390, 844], ['tablette', 1180, 820], ['bureau', 1440, 900]]) {
    for (const theme of ['light', 'dark']) {
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: format !== 'bureau', reducedMotion: 'reduce' });
      try {
        const page = await contexte.newPage();
        const erreurs = [];
        page.on('pageerror', (e) => erreurs.push(e.message));
        await page.route('**/*', async (route) => {
          const url = new URL(route.request().url());
          const chemin = url.pathname;
          if (url.origin !== origine) return route.abort();
          if (chemin === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="fr"><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            ${['jetons', 'style', 'apps-apparence'].map((n) => `<link rel="stylesheet" href="/app/${n}.css">`).join('')}
            <body id="ecran" class="${theme === 'dark' ? 'sombre' : ''}"><div id="pages"></div></body>` });
          if (chemin === '/admin/api/prive/sorties') return route.fulfill({ json: { demo: false, elements, indisponibles: [] } });
          const fichier = chemin.replace(/^\/app\/modules\/calendrier\//, 'modules/calendrier/portail/').replace(/^\/app\//, 'web/public/');
          if (!/^(web\/public|modules\/calendrier\/portail)\/[a-z0-9-]+\.(js|css)$/.test(fichier)) return route.fulfill({ status: 404 });
          return route.fulfill({ body: await readFile(new URL(fichier, racine)), contentType: fichier.endsWith('.js') ? 'text/javascript' : 'text/css' });
        });
        const ouvrir = async () => {
          await page.goto(origine);
          await page.evaluate(async (j) => {
            const { ouvrirCalendrier } = await import('/app/modules/calendrier/calendrier.js');
            ouvrirCalendrier({ prive: true, autorise: () => true, maintenant: new Date(j + 'T12:00:00Z') });
          }, jour);
          await expect(page.locator('.cal-fenetre[open] .cal-jour').first()).toBeVisible();
        };
        await ouvrir();
        const app = page.locator('.cal-fenetre[open]');
        const vue = (nom) => app.locator('.cal-segments button', { hasText: nom });

        for (const nom of ['Jour', 'Semaine', 'Mois', 'Année']) {
          const dedans = await vue(nom).evaluate((n) => {
            const r = n.getBoundingClientRect(), c = n.parentElement.getBoundingClientRect();
            return r.left >= c.left - .5 && r.right <= c.right + .5 && r.right <= innerWidth && n.scrollWidth <= n.clientWidth + 1;
          });
          assert.ok(dedans, `${format} : la vue ${nom} est entière`);
        }

        for (const nom of ['Jour', 'Semaine']) {
          await vue(nom).click();
          await expect(app.locator('.cal-planning-evenement')).toHaveCount(elements.length);
          const mesures = await app.locator('.cal-planning').evaluate((racinePlanning) => {
            const boites = [...racinePlanning.querySelectorAll('.cal-planning-evenement')].map((n) => n.getBoundingClientRect());
            const recouvre = boites.some((a, i) => boites.some((b, j) => j > i && a.left < b.right - .5 && b.left < a.right - .5 && a.top < b.bottom - .5 && b.top < a.bottom - .5));
            const deborde = [...racinePlanning.querySelectorAll('.cal-planning-cellule, .cal-planning-jour')]
              .some((n) => n.scrollHeight > n.clientHeight + 1 && !n.querySelector('.cal-maintenant'));
            const legende = racinePlanning.querySelector('.cal-planning-toute-journee .cal-planning-legende');
            return { recouvre, deborde, rogne: legende.scrollWidth > legende.clientWidth + 1 };
          });
          assert.deepEqual(mesures, { recouvre: false, deborde: false, rogne: false }, `${format} · ${theme} · ${nom}`);
        }

        await vue('Mois').click();
        const periode = app.locator('.cal-periode');
        await expect(periode).toContainText('décembre', { ignoreCase: true });
        await app.locator('.cal-navigation button', { hasText: 'Aujourd’hui' }).focus();
        await page.keyboard.press('ArrowRight');
        await expect(periode).toContainText('janvier', { ignoreCase: true });
        await page.keyboard.press('t');
        await expect(periode).toContainText('décembre', { ignoreCase: true });
        const geste = (dx) => app.locator('.cal-zone').evaluate((n, d) => {
          const options = { bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 7, clientY: 300 };
          const cible = n.querySelector('.cal-jour');
          cible.dispatchEvent(new PointerEvent('pointerdown', { ...options, clientX: 200 }));
          cible.dispatchEvent(new PointerEvent('pointerup', { ...options, clientX: 200 + d }));
          // La grille est redessinée : un clic tardif viserait la case désormais sous le doigt.
          n.querySelector('.cal-jour').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        }, dx);
        await geste(-120);
        await expect(periode).toContainText('janvier', { ignoreCase: true });
        await expect(page.locator('.cal-detail[open]')).toHaveCount(0);
        await geste(120);
        await expect(periode).toContainText('décembre', { ignoreCase: true });
        // Dans la recherche, les flèches et « t » restent de la saisie.
        await app.locator('.cal-recherche input').fill('so');
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('t');
        await expect(periode).toContainText('décembre', { ignoreCase: true });
        await expect(app.locator('.cal-recherche input')).toHaveValue('sto');

        await app.getByRole('button', { name: 'Calendriers et filtres' }).click();
        await page.getByRole('checkbox', { name: 'Albums' }).uncheck();
        await ouvrir();
        await page.locator('.cal-fenetre[open]').getByRole('button', { name: 'Calendriers et filtres' }).click();
        await expect(page.getByRole('checkbox', { name: 'Albums' })).not.toBeChecked();
        await expect(page.getByRole('checkbox', { name: 'Films' })).toBeChecked();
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
