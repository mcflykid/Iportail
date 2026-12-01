// PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs node test/fond-sombre-rendu.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

if (!process.env.PLAYWRIGHT_MODULE) throw new Error('Indiquer PLAYWRIGHT_MODULE.');
const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE);
const origine = 'https://recette.invalid';
const pageFond = '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body><div id="ecran"><div id="fond"></div></div></body></html>';
const imageFond = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#f04040" d="M0 0h50v100H0z"/><path fill="#40b0f0" d="M50 0h50v100H50z"/></svg>';

async function servir(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origine) return route.abort();
  if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: pageFond });
  if (url.pathname === '/fonds/0123456789abcdef.svg') return route.fulfill({ contentType: 'image/svg+xml', body: imageFond });
  if (!/^\/app\/[a-z0-9-]+\.(?:css|js)$/.test(url.pathname)) return route.fulfill({ status: 404 });
  const fichier = new URL('../web/public/' + url.pathname.slice('/app/'.length), import.meta.url);
  const contentType = url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
  return route.fulfill({ contentType, body: await readFile(fichier) });
}

async function peindre(page, apparence) {
  await page.evaluate(async (apparence) => {
    const { appliquerFond } = await import('/app/affichage.js');
    appliquerFond({ apparence, fond: { mode: 'image', chemin: '/fonds/0123456789abcdef.svg', flou: 12 } });
  }, apparence);
  await page.waitForFunction((sombre) => {
    const fond = document.querySelector('#fond');
    return getComputedStyle(fond).opacity === '1'
      && getComputedStyle(fond, '::after').opacity === (sombre ? '1' : '0');
  }, apparence === 'sombre');
  const filtres = await page.locator('#fond').evaluate((fond) => ({
    image: getComputedStyle(fond).filter,
    voile: getComputedStyle(fond, '::after').filter,
  }));
  assert.match(filtres.image, /blur\(3px\)/);
  assert.equal(filtres.voile, 'none');
  const capture = await page.screenshot();
  return page.evaluate(async (donnees) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + donnees;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return [.25, .75].map((x) => [...ctx.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height / 2), 1, 1).data].slice(0, 3));
  }, capture.toString('base64'));
}

for (const moteur of [chromium, webkit]) {
  const navigateur = await moteur.launch();
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1280, height: 800 }]) {
      const page = await navigateur.newPage({ viewport, reducedMotion: 'reduce' });
      await page.route('**/*', servir);
      await page.goto(origine);
      const clair = await peindre(page, 'clair');
      const sombre = await peindre(page, 'sombre');
      for (const [[rouge], [, , bleu]] of [clair, sombre]) {
        assert.ok(rouge > 100 && bleu > 100, 'les deux moitiés de l’image sont visibles');
      }
      assert.ok(sombre[0][0] > sombre[1][0] + 50, 'la moitié rouge reste visible');
      assert.ok(sombre[1][2] > sombre[0][2] + 50, 'la moitié bleue reste visible');
      assert.ok(sombre[0][0] < clair[0][0] - 40 && sombre[1][2] < clair[1][2] - 40, 'le voile assombrit l’image');
      console.log(moteur.name(), navigateur.version(), `${viewport.width} × ${viewport.height}`, { clair, sombre });
      await page.close();
    }
  } finally { await navigateur.close(); }
}
