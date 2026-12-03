// PLAYWRIGHT_MODULE=/chemin/playwright/index.mjs node test/widget-sonarr-rendu.mjs [dossier-captures]
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Widget Sonarr', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const dossier = process.argv[2];
if (dossier) await mkdir(dossier, { recursive: true });
const avant = process.env.SONARR_AVANT === '1';
const origine = 'https://sonarr-recette.invalid';
const tailles = [[2, 2, 'Petit'], [4, 2, 'Moyen'], [4, 4, 'Grand']];
const sources = creerSourcesPrivees({ env: {}, journal() {} });
const [conteneurs, compact, complet] = await Promise.all([
  sources.lire('conteneurs'), sources.lireServiceRiche('sonarr', { format: 'compact' }), sources.lireServiceRiche('sonarr'),
]);
const api = {
  '/admin/api/prive/conteneurs': conteneurs,
  '/admin/api/prive/service-riche/sonarr?format=compact': compact,
  '/admin/api/prive/service-riche/sonarr?format=complet': complet,
};
const chemins = { '/app/': '../web/public/', '/assets/': '../assets/' };
const types = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };

for (const moteur of [chromium, webkit]) {
  const navigateur = await moteur.launch();
  try {
    for (const [ecran, width, height, cellule] of [['telephone', 390, 844, 62], ['tablette', 820, 1180, 68], ['bureau', 1280, 900, 72]]) {
      for (const [theme, colorScheme] of [['clair', 'light'], ['sombre', 'dark']]) {
        const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, hasTouch: ecran !== 'bureau' });
        const erreurs = [];
        page.on('pageerror', (erreur) => erreurs.push(erreur.message));
        await page.route('**/*', async (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== origine) return route.abort();
          if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body:
            '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1">'
            + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="' + (theme === 'sombre' ? 'sombre' : '') + '">'
            + '<main style="position:relative;display:grid;justify-items:start;gap:12px;padding:12px"></main></body></html>' });
          const cle = url.pathname + url.search;
          if (Object.hasOwn(api, cle)) return route.fulfill({ json: api[cle] });
          const prefixe = Object.keys(chemins).find((p) => url.pathname.startsWith(p));
          if (prefixe && /^\/[a-z/.-]+\.(js|css|svg)$/.test(url.pathname)) {
            const fichier = new URL(chemins[prefixe] + url.pathname.slice(prefixe.length), import.meta.url);
            const corps = await readFile(fichier).catch(() => null);
            if (corps) return route.fulfill({ body: corps, contentType: types[url.pathname.split('.').at(-1)] });
          }
          return route.fulfill({ status: 404 });
        });
        await page.goto(origine);
        await page.evaluate(async ({ tailles, cellule, avant }) => {
          const { fabriquerWidget } = await import('/app/widgets.js');
          for (const [w, h, nom] of tailles) {
            const cadre = document.createElement('section');
            const titre = document.createElement('h2');
            titre.textContent = nom;
            titre.style.cssText = 'font: 600 14px system-ui; margin: 0 0 6px';
            const emplacement = document.createElement('div');
            emplacement.style.cssText = 'position:relative;width:' + (w * cellule + (w - 1) * 12)
              + 'px;height:' + (h * cellule + (h - 1) * 12) + 'px';
            const carte = fabriquerWidget({ type: 'prive-conteneur', label: 'Sonarr',
              config: { service: 'sonarr', conteneur: 'sonarr', ...(avant ? { reseau: 'debit' } : {}) } }, { w, h });
            carte.style.width = carte.style.height = '100%';
            emplacement.append(carte);
            cadre.append(titre, emplacement);
            document.querySelector('main').append(cadre);
          }
        }, { tailles, cellule, avant });
        await page.locator('.mesures-conteneur b').last().filter({ hasText: /Ko\/s/ }).waitFor();
        await page.locator('article').nth(1).getByText('Séries', { exact: true }).waitFor();
        if (avant) await page.getByText('Sorties sur 7 jours', { exact: true }).waitFor();
        await page.evaluate(() => document.fonts.ready);
        const contexte = [moteur.name(), ecran, theme].join('-');
        if (dossier) await page.locator('main').screenshot({ path: join(dossier, contexte + '.png') });
        const cartes = await page.locator('article').evaluateAll((noeuds) => noeuds.map((carte) => {
          const docker = carte.querySelector('.mesures-conteneur');
          const service = carte.querySelector('.metriques-service');
          const limites = carte.getBoundingClientRect();
          return {
            libelles: [...carte.querySelectorAll('.metrique .lib')].map((n) => n.textContent),
            debits: [...docker.querySelectorAll('b')].slice(2).map((n) => n.textContent),
            ordre: !service || docker.getBoundingClientRect().bottom <= service.getBoundingClientRect().top + 1,
            anomalies: [...carte.querySelectorAll('.metrique > *')].flatMap((n) => {
              const r = n.getBoundingClientRect();
              const chiffres = getComputedStyle(n).fontVariantNumeric;
              const coupe = n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1;
              const horsCarte = !r.width || !r.height || r.right > limites.right || r.bottom > limites.bottom;
              return coupe || horsCarte || (n.matches('b') && !chiffres.includes('tabular-nums'))
                ? [{ texte: n.textContent, coupe, horsCarte, chiffres }] : [];
            }),
          };
        }));
        if (avant) console.log(contexte, cartes.map((c) => c.libelles));
        else for (const [index, carte] of cartes.entries()) {
          const docker = ['CPU', 'RAM', '↓ RX', '↑ TX'];
          const service = ['Recherché', 'Manquant', 'En attente', 'Séries'];
          assert.deepEqual(carte.libelles, index === 0 ? docker : [...docker, ...service], contexte);
          assert.deepEqual(carte.debits, ['9,6 Ko/s', '3,2 Ko/s'], contexte);
          assert.ok(carte.ordre, contexte + ' · Docker avant Sonarr');
          assert.deepEqual(carte.anomalies, [], contexte);
        }
        assert.deepEqual(erreurs, [], contexte);
        await page.close();
      }
    }
  } finally { await navigateur.close(); }
}
console.log('Sonarr · 36 rendus Playwright sur données fictives.');
