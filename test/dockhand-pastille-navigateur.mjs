import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Pastille Dockhand', { playwright: true });
const origine = 'https://iportail.example.test';
const service = '/admin/api/prive/boutique/service/dockhand';
const notifications = '/admin/api/prive/notifications/centre';
const selecteurs = ['[data-id="dockhand"]', '[data-dock="dockhand"]', '[data-biblio-app="dockhand"]'];
const index = `<!doctype html><html lang="fr"><meta charset="utf-8"><link rel="stylesheet" href="/app/style.css">
<body><main id="ecran">
<section id="pages"><section class="page"><a href="#accueil" class="app element" data-type="app" data-id="dockhand" aria-label="Dockhand"><span class="tuile"></span></a></section>
<section class="bibliotheque"><a href="#bibliotheque" class="app" data-biblio-app="dockhand" aria-label="Dockhand"><span class="tuile"></span></a></section></section>
<nav id="dock"><a href="#dock" class="app" data-dock="dockhand" aria-label="Dockhand"><span class="tuile"></span></a></nav>
</main><script type="module">
import { installerCentreNotifications } from '/app/centre-notifications.js';
window.centre = installerCentreNotifications();
</script></body></html>`;

for (const moteur of [playwright.chromium, playwright.webkit]) {
  const navigateur = await moteur.launch();
  try {
    for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]]) {
      for (const colorScheme of ['light', 'dark']) {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 1000 });
        try {
          const page = await contexte.newPage();
          page.setDefaultTimeout(5000);
          let nombre = 0, disponible = true, demo = false, lectures = 0, lu = false;
          await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.origin !== origine) return route.abort();
            if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: index });
            if (url.pathname === notifications) {
              return route.fulfill({ json: { entrees: [1, 2].map((id) => ({ id, app: 'dockhand', lu })) } });
            }
            if (url.pathname === service) {
              assert.equal(route.request().method(), 'GET');
              lectures++;
              return route.fulfill(disponible ? { json: {
                demo, etat: 'ok', valeurs: [{ libelle: 'Mises à jour en attente', valeur: nombre }],
              } } : { status: 503, json: {} });
            }
            if (!/^\/app\/[a-z0-9-]+\.(js|css)$/.test(url.pathname)) return route.abort();
            const body = await readFile(new URL('../web/public/' + url.pathname.slice(5), import.meta.url));
            return route.fulfill({ body, contentType: url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css' });
          });
          await page.clock.install();
          await page.goto(origine);
          await page.waitForFunction(() => window.centre);
          if (colorScheme === 'dark') await page.evaluate(() => document.body.classList.add('sombre'));
          assert.equal(lectures, 0);
          const icones = selecteurs.map((selecteur) => page.locator(selecteur));
          const badges = icones.map((icone) => icone.locator('.badge-notifications'));
          const absence = async () => {
            for (const badge of badges) await badge.waitFor({ state: 'detached' });
          };
          const cycle = async () => {
            const reponse = page.waitForResponse(origine + service);
            await page.clock.fastForward(60_000);
            await reponse;
          };
          const premier = page.waitForResponse(origine + service);
          await page.evaluate(() => window.centre.actualiser(true));
          await premier;
          await page.waitForFunction(() => window.centre.nonLues() === 2);
          await absence();
          assert.equal(lectures, 1);

          nombre = 3;
          await cycle();
          for (const icone of icones) {
            const badge = icone.locator('.badge-notifications');
            await badge.waitFor({ state: 'attached' });
            assert.equal(await badge.textContent(), '3');
            assert.equal(await badge.getAttribute('aria-label'), '3 mises à jour de conteneurs disponibles');
            assert.equal(await icone.getAttribute('aria-describedby'), await badge.getAttribute('id'));
          }
          await page.evaluate(() => {
            document.body.classList.add('sans-pastilles-biblio');
            dispatchEvent(new Event('bibliotheque-rendue'));
          });
          await badges[2].waitFor({ state: 'detached' });
          assert.equal(await icones[2].getAttribute('aria-describedby'), null);
          await page.evaluate(() => {
            document.body.classList.remove('sans-pastilles-biblio');
            dispatchEvent(new Event('bibliotheque-rendue'));
          });
          await badges[2].waitFor({ state: 'attached' });
          lu = true;
          await page.clock.fastForward(8_000);
          await page.waitForFunction(() => window.centre.nonLues() === 0);
          assert.equal(await badges[0].textContent(), '3');

          nombre = 1;
          await cycle();
          await icones[0].locator('[aria-label="1 mise à jour de conteneur disponible"]').waitFor({ state: 'attached' });
          nombre = 0;
          await cycle();
          await absence();
          nombre = 2;
          await cycle();
          await icones[0].locator('[aria-label="2 mises à jour de conteneurs disponibles"]').waitFor({ state: 'attached' });
          demo = true;
          await cycle();
          await absence();
          demo = false;
          await cycle();
          await badges[0].waitFor({ state: 'attached' });
          disponible = false;
          await cycle();
          await absence();
        } finally { await contexte.close(); }
      }
    }
    console.log(moteur.name(), navigateur.version(), '· Dockhand vérifié en trois formats, clair et sombre');
  } finally { await navigateur.close(); }
}
