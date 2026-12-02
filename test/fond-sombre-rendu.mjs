// PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs node test/fond-sombre-rendu.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Fond sombre', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const origine = 'https://recette.invalid';
const pageFond = `<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">
  <body><div id="ecran"><div id="fond"></div><div id="fond-prive" aria-hidden="true"></div>
  <div id="pages"><section class="page"></section><section class="page privee"></section></div>
  <div id="points"></div></div></body></html>`;
const imageFond = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#f04040" d="M0 0h50v100H0z"/><path fill="#40b0f0" d="M50 0h50v100H50z"/></svg>';
const jour = '/assets/fond/prive.jpg';
const nuit = '/assets/fonds/prive-nuit.jpg';

async function servir(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origine) return route.abort();
  if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: pageFond });
  if ([jour, nuit].includes(url.pathname)) {
    return route.fulfill({ contentType: 'image/jpeg', body: await readFile(new URL('..' + url.pathname, import.meta.url)) });
  }
  if (url.pathname === '/fonds/0123456789abcdef.svg') return route.fulfill({ contentType: 'image/svg+xml', body: imageFond });
  if (!/^\/app\/[a-z0-9-]+\.(?:css|js)$/.test(url.pathname)) return route.fulfill({ status: 404 });
  const fichier = new URL('../web/public/' + url.pathname.slice('/app/'.length), import.meta.url);
  const contentType = url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript';
  return route.fulfill({ contentType, body: await readFile(fichier) });
}

async function verifierFondPrive(page, apparence) {
  const fonds = [];
  page.on('request', (req) => {
    const chemin = new URL(req.url()).pathname;
    if ([jour, nuit].includes(chemin)) fonds.push(chemin);
  });
  await page.goto(origine);
  const choisirTheme = (mode) => page.evaluate(async (mode) => {
    const { appliquerApparence } = await import('/app/affichage.js');
    appliquerApparence(mode);
  }, mode);
  await choisirTheme(apparence);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(fonds, [], 'la visite publique ne demande aucun fond privé');

  const sombre = apparence === 'sombre';
  const actif = sombre ? nuit : jour;
  const autre = sombre ? jour : nuit;
  const ouvrir = () => page.evaluate(async () => (await import('/app/affichage.js')).allerPage(1, 'instant'));
  const premiereImage = page.waitForResponse(reponse => new URL(reponse.url()).pathname === actif);
  await ouvrir();
  assert.equal((await premiereImage).status(), 200);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(fonds, [actif]);
  const calque = page.locator('#fond-prive');
  const style = await calque.evaluate((element, sombre) => ({
    opacite: getComputedStyle(element).opacity,
    image: getComputedStyle(element, sombre ? '::after' : null).backgroundImage,
  }), sombre);
  assert.equal(style.opacite, '1');
  assert.ok(style.image.includes(actif));

  await page.evaluate(async () => (await import('/app/affichage.js')).allerPage(0, 'instant'));
  const autreTheme = sombre ? 'clair' : 'sombre';
  await choisirTheme(autreTheme);
  await page.waitForLoadState('networkidle');
  assert.deepEqual(fonds, [actif], 'changer le thème en public ne charge pas la seconde variante');

  await choisirTheme(apparence);
  await ouvrir();
  const deuxiemeImage = page.waitForResponse(reponse => new URL(reponse.url()).pathname === autre);
  await choisirTheme(autreTheme);
  assert.equal((await deuxiemeImage).status(), 200);
  assert.deepEqual(fonds, [actif, autre]);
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
      for (const apparence of ['clair', 'sombre']) {
        const pagePrivee = await navigateur.newPage({ viewport, reducedMotion: 'reduce' });
        await pagePrivee.route('**/*', servir);
        await verifierFondPrive(pagePrivee, apparence);
        await pagePrivee.close();
      }
    }
  } finally { await navigateur.close(); }
}
