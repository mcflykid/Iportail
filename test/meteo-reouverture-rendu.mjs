// Recette #494 : rouvrir la fiche Météo pendant son animation de fermeture (ou juste après close()) l'ouvre bien,
// sans double fenêtre. Chromium et WebKit, animations normales et réduites. Données entièrement fictives.
// Usage : PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs [CHROMIUM_BIN=…] node test/meteo-reouverture-rendu.mjs
// Sans Playwright, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { creerApplication } from './serveur-fixture.mjs';

process.on('unhandledRejection', (e) => { console.error(e); process.exitCode = 1; });
if (!process.env.PLAYWRIGHT_MODULE) {
  if (process.env.RECETTE_SANS_NAVIGATEUR === '1') {
    console.log('IGNORÉE · Réouverture de Météo : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié.');
    process.exit(77);
  }
  console.error('ÉCHEC · Réouverture de Météo : navigateur introuvable. Définir PLAYWRIGHT_MODULE '
    + '(ou RECETTE_SANS_NAVIGATEUR=1 pour sauter explicitement la recette).');
  process.exit(1);
}
const playwright = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const { chromium, webkit } = playwright.chromium ? playwright : playwright.default;

const METEO = { ville: 'Villefictive', temperature: 14, code: 2, jour: true, min: 9, max: 17,
  heures: Array.from({ length: 24 }, (_, i) => ({ h: (10 + i) % 24, code: 2, temperature: 14, pluie: 0 })),
  jours: Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-0${i + 1}`, code: 2, min: 6, max: 13, pluie: 0 })),
  details: { humidite: 72, vent: 18, rafales: 41, uv: 2, lever: '08:21', coucher: '16:56', pression: 1018 } };
const TEMOIN = '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css">'
  + '<body><main id="pages"></main></body></html>';

const dossier = await mkdtemp(join(tmpdir(), 'iportail-meteo-reouverture-'));
const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
const gerer = app.publique.listeners('request')[0];
app.publique.removeListener('request', gerer);
app.publique.on('request', (req, res) => {
  if (req.url === '/temoin-meteo') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(TEMOIN);
  if (req.url === '/api/meteo') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(METEO));
  return gerer(req, res);
});
let navigateur;

try {
  await new Promise((ok) => app.publique.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.publique.address().port;
  for (const [nomMoteur, moteur] of [['chromium', chromium], ['webkit', webkit]]) {
    navigateur = await moteur.launch(nomMoteur === 'chromium' && process.env.CHROMIUM_BIN ? { executablePath: process.env.CHROMIUM_BIN } : {});
    for (const mouvement of ['normal', 'réduit']) {
      const contexte = await navigateur.newContext({ viewport: { width: 1180, height: 820 }, reducedMotion: mouvement === 'réduit' ? 'reduce' : 'no-preference' });
      try {
        const page = await contexte.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(origine + '/temoin-meteo');
        if (mouvement === 'réduit') await page.evaluate(() => document.body.classList.add('reduire-animations'));
        const ouvrir = () => page.evaluate(async () => {
          const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
          await ouvrirApp({ autorise: () => true });
        });
        // Exactement une fiche, ouverte, et qui le reste une fois toutes les animations terminées.
        const verifierUneFiche = async (cas) => {
          await page.waitForFunction(() => document.querySelectorAll('#meteo-detail').length === 1
            && document.querySelector('#meteo-detail').open, null, { timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(900);
          const etat = await page.evaluate(() => ({ fiches: document.querySelectorAll('#meteo-detail').length,
            ouverte: Boolean(document.querySelector('#meteo-detail')?.open), dialogues: document.querySelectorAll('dialog[open]').length,
            visible: document.body.classList.contains('meteo-ouverte') }));
          assert.deepEqual(etat, { fiches: 1, ouverte: true, dialogues: 1, visible: true }, `${nomMoteur} ${mouvement} · ${cas}`);
        };
        const fermerVraiment = async () => {
          await page.evaluate(() => document.querySelector('#meteo-detail [data-commande="fermer"]').click());
          await page.waitForFunction(() => !document.querySelector('#meteo-detail'));
        };

        await ouvrir();
        await verifierUneFiche('première ouverture');
        // 1. Réouverture pendant l’animation de fermeture lancée par la croix.
        await page.evaluate(async () => {
          document.querySelector('#meteo-detail [data-commande="fermer"]').click();
          const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
          await ouvrirApp({ autorise: () => true });
        });
        await verifierUneFiche('réouverture pendant l’animation de fermeture');
        // 2. Réouverture juste après close(), avant le retrait de la fiche.
        await page.evaluate(async () => {
          document.querySelector('#meteo-detail').close();
          const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
          await ouvrirApp({ autorise: () => true });
        });
        await verifierUneFiche('réouverture juste après close()');
        // 2 bis. L’événement close de l’ancienne fiche peut arriver tard (machine chargée) : il ne doit pas masquer la
        // nouvelle fiche (relecture DeepSeek de #550 : fiche ouverte mais page plus marquée « meteo-ouverte »).
        await page.evaluate(async () => {
          const ancienne = document.querySelector('#meteo-detail');
          ancienne.close();
          const { ouvrirApp } = await import('/app/modules/meteo/meteo.js');
          await ouvrirApp({ autorise: () => true });
          await new Promise((r) => setTimeout(r, 700));
          ancienne.dispatchEvent(new Event('close'));
        });
        await verifierUneFiche('événement close tardif de l’ancienne fiche');
        // 3. Deux ouvertures d’une fiche déjà ouverte : toujours une seule fenêtre.
        await ouvrir();
        await ouvrir();
        await verifierUneFiche('double ouverture');
        await fermerVraiment();
        console.log(`${nomMoteur} ${mouvement} · réouvertures sans double fenêtre`);
      } finally { await contexte.close(); }
    }
    await navigateur.close();
    navigateur = undefined;
  }
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await navigateur?.close();
  await new Promise((ok) => app.publique.close(ok));
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
