import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Activité de Maison', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const [captures] = process.argv.slice(2);
const dossier = await mkdtemp(join(tmpdir(), 'maison-activite-rendu-'));
const app = creerApplication({ modulesActifs: ['maison'], dossierDonnees: dossier, role: 'prive',
  env: {}, journal() {}, sourcesPrivees: { lire: async () => ({ elements: [] }) } });
const date = Date.now();
const evenements = Array.from({ length: 10 }, (_, i) => ({
  categorie: i === 1 || i === 7 ? 'cameras' : 'lumieres',
  texte: 'Événement fictif ' + (i + 1), quand: new Date(date - 60_000 * i).toISOString(),
}));
const tailles = [[1024, 768], [402, 874], [744, 1133], [1280, 800]];

try {
  if (captures) await mkdir(captures, { recursive: true });
  await new Promise((ok, echec) => {
    app.admin.once('error', echec);
    app.admin.listen(0, '127.0.0.1', ok);
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();
  for (const [moteur, navigateur] of Object.entries({ chromium, webkit })) {
    const instance = await navigateur.launch();
    try {
      for (const [width, height] of tailles) for (const colorScheme of ['light', 'dark']) {
        const tactile = width <= 1024;
        const page = await instance.newPage({ viewport: { width, height }, colorScheme, hasTouch: tactile, reducedMotion: 'reduce' });
        try {
          await page.route('**/recette-activite', route => route.fulfill({ contentType: 'text/html', body:
            '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
            '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">' +
            '<body class="session-ouverte"><main id="ecran"></main></body></html>' }));
          await page.route('**/admin/api/prive/maison/activite', route => route.fulfill({ json: { evenements } }));
          await page.route('**/admin/api/prive/service/appletv', route => route.fulfill({ json: { demo: true } }));
          await page.context().addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
          await page.goto(origine + '/recette-activite');
          await page.evaluate(async (sombre) => {
            document.body.classList.toggle('sombre', sombre);
            const { ouvrirMaison } = await import('/app/modules/maison/maison.js');
            await ouvrirMaison({ onglet: 'Activité' });
          }, colorScheme === 'dark');
          const nom = `${moteur} ${width} × ${height} ${colorScheme}`;
          const contenu = page.locator('.maison-journal[open] .maison-feuille-corps');
          const lignes = contenu.locator('.maison-activite-ligne');
          await lignes.first().waitFor();
          async function verifierDimensions() {
            const { x, y } = await contenu.evaluate(n => ({
              x: n.scrollWidth - n.clientWidth, y: n.scrollHeight - n.clientHeight,
            }));
            assert.ok(x <= 1, `Activité déborde de ${x} px en ${nom}`);
            if (width >= 744) assert.ok(y <= 1, `Activité défile en ${nom} (${y} px)`);
          }
          await verifierDimensions();
          const pagination = contenu.getByRole('navigation', { name: 'Pages de l’activité' });
          const ancienne = pagination.getByRole('button', { name: 'Plus ancien' });
          const recente = pagination.getByRole('button', { name: 'Plus récent' });
          const appliquer = (bouton) => tactile ? bouton.tap() : bouton.press('Enter');
          assert.ok(await pagination.getByRole('button').evaluateAll(nodes =>
            nodes.every(n => n.getBoundingClientRect().height >= 44)));
          assert.equal(await pagination.getByRole('status').textContent(), 'Page 1 sur 2');
          assert.ok(await recente.isDisabled());
          assert.deepEqual(await lignes.locator('time').evaluateAll(nodes => nodes.map(n => n.dateTime)),
            evenements.slice(0, 5).map(e => e.quand));
          if (captures) await page.screenshot({path: join(captures, `${moteur}-${width}-${colorScheme}.png`) });
          await appliquer(ancienne);
          assert.equal(await pagination.getByRole('status').textContent(), 'Page 2 sur 2');
          assert.ok(await ancienne.isDisabled());
          if (!tactile) assert.ok(await recente.evaluate(n => n === document.activeElement && n.matches(':focus-visible')));
          assert.deepEqual(await lignes.locator('time').evaluateAll(nodes => nodes.map(n => n.dateTime)),
            evenements.slice(5).map(e => e.quand));
          await verifierDimensions();
          const filtres = contenu.getByRole('navigation', { name: 'Filtrer l’activité' });
          await appliquer(filtres.getByRole('button', { name: 'Caméras', exact: true }));
          assert.equal(await lignes.count(), 2);
          assert.equal(await pagination.isVisible(), false);
          await appliquer(filtres.getByRole('button', { name: 'Tout', exact: true }));
          assert.equal(await pagination.getByRole('status').textContent(), 'Page 1 sur 2');
          console.log(nom, 'OK');
        } finally { await page.close(); }
      }
    } finally { await instance.close(); }
  }
} finally {
  await app.arreterModules();
  await new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); });
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
