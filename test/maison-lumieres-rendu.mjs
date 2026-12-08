import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Lumières de Maison', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const [captures] = process.argv.slice(2);
const dossier = await mkdtemp(join(tmpdir(), 'maison-lumieres-rendu-'));
const app = creerApplication({ modulesActifs: ['maison'], dossierDonnees: dossier, role: 'prive',
  env: { AUTH_DESACTIVEE: '1' }, journal() {}, sourcesPrivees: { lire: async () => ({ elements: [] }) } });
const lampes = ['Bureau', 'Chambre', 'Cuisine', 'Salon'].flatMap((piece, i) =>
  [1, 2].map(n => ({ id: 'lampe-' + i + '-' + n, nom: `Lampe ${piece} ${n}`, piece,
    etat: n === 1 ? 'on' : 'off', luminosite: 45, capacites: { luminosite: true } })));
const tailles = [[402, 874], [744, 1133], [1024, 768], [1280, 800], [1376, 1032]];

try {
  if (captures) await mkdir(captures, { recursive: true });
  await new Promise((ok, echec) => {
    app.admin.once('error', echec);
    app.admin.listen(0, '127.0.0.1', ok);
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  for (const [moteur, navigateur] of Object.entries({ chromium, webkit })) {
    const instance = await navigateur.launch();
    try {
      for (const [width, height] of tailles) for (const colorScheme of ['light', 'dark']) {
        const tactile = width <= 1024;
        const page = await instance.newPage({ viewport: { width, height }, colorScheme, hasTouch: tactile, reducedMotion: 'reduce' });
        try {
          await page.route('**/recette-lumieres', route => route.fulfill({ contentType: 'text/html', body:
            '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
            '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">' +
            '<body class="session-ouverte"><main id="ecran"></main></body></html>' }));
          await page.route('**/admin/api/prive/lumieres', route => route.fulfill({ json: { elements: lampes } }));
          await page.goto(origine + '/recette-lumieres');
          await page.evaluate(async (sombre) => {
            document.body.classList.toggle('sombre', sombre);
            const { ouvrirMaison } = await import('/app/modules/maison/maison.js');
            await ouvrirMaison({ onglet: 'Lumières' });
          }, colorScheme === 'dark');
          const contenu = page.locator('.maison-contenu');
          const cartes = contenu.locator('.maison-lumiere:visible');
          await cartes.last().waitFor();
          const nom = `${moteur} ${width} × ${height} ${colorScheme}`;
          assert.equal(await cartes.count(), 8, nom);
          const { x, y, cibles } = await contenu.evaluate((n) => ({
            x: n.scrollWidth - n.clientWidth, y: n.scrollHeight - n.clientHeight,
            cibles: [...n.querySelectorAll('.maison-bascule')].map(b => b.getBoundingClientRect().height),
          }));
          assert.ok(x <= 1 && cibles.every(h => h >= 44), nom);
          if (width >= 744) assert.ok(y <= 1, `Lumières défile en ${nom} (${y} px)`);
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}.png`) });
          const pieces = page.getByRole('navigation', { name: 'Pièces' });
          const bureau = pieces.getByRole('button', { name: 'Bureau', exact: true });
          if (tactile) await bureau.tap();
          else await bureau.press('Enter');
          assert.equal(await cartes.count(), 2);
          assert.equal(await bureau.getAttribute('aria-pressed'), 'true');
          await pieces.getByRole('button', { name: 'Toutes les pièces' }).press('Enter');
          assert.equal(await cartes.count(), 8);
          if (width === 1280) {
            await page.evaluate(async () => {
              const { choisirOuvertureApps } = await import('/app/fenetres.js');
              await choisirOuvertureApps('fenetres');
              localStorage.setItem('nexus-fenetre-maison', JSON.stringify({ x: 60, y: 40, w: 800, h: 680 }));
              const { ouvrirMaison } = await import('/app/modules/maison/maison.js');
              await ouvrirMaison({ onglet: 'Lumières' });
            });
            await page.getByRole('button', { name: 'Réglages de Maison', exact: true }).click();
            const feuille = page.getByRole('dialog', { name: 'Réglages de Maison', exact: true });
            const cadre = await page.locator('.maison-fenetre').boundingBox();
            const fiche = await feuille.boundingBox();
            assert.ok(Math.abs((fiche.x + fiche.width / 2) - (cadre.x + cadre.width / 2)) <= 2, nom);
            assert.ok(Math.abs((fiche.y + fiche.height / 2) - (cadre.y + cadre.height / 2)) <= 2, nom);
            // Appairage du pont Hue : explication, attente du bouton du pont, puis succès (faux pont, aucune clé affichée).
            let essaisHue = 0;
            await page.route('**/admin/api/prive/hue/appairer', route => {
              essaisHue++;
              return route.fulfill({ json: { etat: essaisHue < 2 ? 'attente' : 'ok' } });
            });
            const appairer = feuille.getByRole('button', { name: 'Appairer le pont Hue', exact: true });
            await appairer.waitFor();
            assert.match(await feuille.locator('#maison-hue-aide').innerText(), /bouton/, nom);
            assert.ok((await appairer.boundingBox()).height >= 44, nom);
            await appairer.press('Enter');
            await feuille.getByText('En attente : appuyez sur le bouton du pont Hue').waitFor();
            await feuille.getByText('Pont appairé').waitFor({ timeout: 6000 });
            assert.equal(essaisHue, 2, nom);
            // Pont injoignable : l'échec est annoncé et le bouton redevient disponible.
            await page.unroute('**/admin/api/prive/hue/appairer');
            await page.route('**/admin/api/prive/hue/appairer', route => route.abort());
            await appairer.click();
            await feuille.getByText('Le pont Hue ne répond pas').waitFor();
            assert.equal(await appairer.isEnabled(), true, nom);
            await page.keyboard.press('Escape');
            await feuille.waitFor({ state: 'detached' });
          }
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
