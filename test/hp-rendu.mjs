// Rendu Imprimante hors réseau, avec les fichiers réels du socle et des réponses fictives.
// PLAYWRIGHT_BROWSER=webkit rejoue la recette sur le moteur de Safari. CAPTURES=<dossier> garde des images.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { trouverChromium } from '../outils/banc/chromium.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
const { playwright } = await exigerNavigateur('HP', { playwright: true });

const moteur = process.env.PLAYWRIGHT_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const racine = new URL('..', import.meta.url);
const v = (o) => Object.entries(o).map(([libelle, valeur]) => ({ libelle, valeur }));
const donnees = { valeurs: v({ Modèle: 'Imprimante de démo', État: 'Au repos', 'Encre N.': 64, 'Encre coul': 12, Connexion: 'En ligne', Impressions: 1284 }) };
const historique = Array.from({ length: 90 }, (_, i) => ({ jour: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), noir: 100 - Math.floor(i * .4), couleur: 92 - Math.floor(i * .9) }));
let horsLigne = false;
const page0 = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Essai</title><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><link rel="stylesheet" href="/app/verre-reflets.css"><body class="session-ouverte"><button id="source">Ouvrir</button><script src="/recette.js" type="module"></script></body></html>`;
const serveur = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const envoyer = (type, corps, statut = 200) => { res.writeHead(statut, { 'content-type': type }); res.end(corps); };
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-hashes'; img-src 'self' data:");
  if (url.pathname === '/') { horsLigne = url.searchParams.has('hors-ligne'); return envoyer('text/html; charset=utf-8', page0); }
  if (url.pathname === '/recette.js') return envoyer('text/javascript', `import { ouvrirHP } from '/app/modules/hp/hp.js';
    if (matchMedia('(prefers-color-scheme: dark)').matches) document.body.classList.add('sombre');
    const source = document.getElementById('source'); const autorise = () => !location.search.includes('verrouille');
    source.onclick = () => ouvrirHP({ source, autorise }); source.focus(); await ouvrirHP({ source, autorise });`);
  if (url.pathname === '/admin/api/prive/service/imprimante') return horsLigne ? envoyer('application/json', '{}', 503) : envoyer('application/json', JSON.stringify(donnees));
  if (url.pathname === '/admin/api/prive/hp/historique') return envoyer('application/json', JSON.stringify({ historique }));
  const fichier = /^\/app\/modules\/hp\/(hp\.(?:js|css))$/.exec(url.pathname) ? 'distribution/hp/portail/' + url.pathname.split('/').pop()
    : /^\/app\/[a-z0-9-]+\.(?:js|css)$/.test(url.pathname) ? 'web/public' + url.pathname.slice(4) : null;
  if (fichier) {
    try { return envoyer(fichier.endsWith('.css') ? 'text/css' : 'text/javascript', await readFile(new URL(fichier, racine))); } catch { /* 404 */ }
  }
  envoyer('text/plain', '', 404);
});
await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
const origine = `http://127.0.0.1:${serveur.address().port}`;
const navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { executablePath: await trouverChromium() } : {});
try {
  for (const [width, height] of [[390, 844], [320, 568], [820, 1180], [1180, 820], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const page = await navigateur.newPage({ viewport: { width, height }, colorScheme: theme, hasTouch: width < 900 });
    const erreurs = [];
    page.on('pageerror', (e) => erreurs.push(e.message));
    const cas = `${moteur} ${width} × ${height} ${theme}`;
    await page.goto(origine);
    const dialogue = page.locator('.hp-fenetre');
    await dialogue.getByRole('meter').first().waitFor();
    await dialogue.getByRole('img', { name: /Depuis le/ }).waitFor();
    await page.waitForTimeout(700);   // fin de l’animation d’ouverture
    assert.equal(await dialogue.getByRole('heading', { level: 2, name: 'Prête' }).count(), 1, cas);
    assert.deepEqual(await dialogue.getByRole('meter').evaluateAll((n) => n.map((e) => e.getAttribute('aria-valuenow'))), ['64', '12']);
    assert.match(await dialogue.locator('.hp-alerte').textContent(), /couleur presque vide/);
    const contenu = dialogue.locator('.hp-contenu');
    assert.equal(await contenu.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), true, `pas de débordement horizontal ${cas}`);
    if (width >= 800 && height >= 800) assert.equal(await contenu.evaluate((e) => e.scrollHeight <= e.clientHeight + 1), true, `un seul écran ${cas}`);
    for (const nom of ['Fermer l’imprimante', 'Actualiser l’imprimante']) {
      const boite = await dialogue.getByRole('button', { name: nom }).boundingBox();
      assert.ok(boite.width >= 43.5 && boite.height >= 43.5, `cible de 44 px : ${nom} ${cas}`);
    }
    if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/hp-${moteur}-${width}-${theme}.png` });
    // Clavier : Avancé, retour, focus rendu à la rangée puis au déclencheur.
    await dialogue.locator('.hp-rangee').focus();
    await page.keyboard.press('Enter');
    const lien = dialogue.getByRole('link', { name: 'Ouvrir la page de l’imprimante' });
    assert.equal(await lien.getAttribute('href'), '/admin/api/prive/hp/dashboard');
    assert.match(await lien.getAttribute('rel'), /noopener/);
    await dialogue.getByRole('button', { name: 'Revenir à l’imprimante' }).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('hp-rangee')), true, `focus sur Avancé ${cas}`);
    await dialogue.getByRole('button', { name: 'Fermer l’imprimante' }).click();
    await page.waitForFunction(() => !document.querySelector('.hp-fenetre'));
    await page.waitForFunction(() => document.activeElement?.id === 'source', null, { timeout: 5000 });
    assert.deepEqual(erreurs, [], cas);
    await page.close();
  }
  const hors = await navigateur.newPage({ viewport: { width: 390, height: 844 } });
  await hors.goto(origine + '?hors-ligne');
  await hors.getByRole('heading', { name: 'Lecture impossible' }).waitFor();
  assert.equal(await hors.locator('[role="meter"][aria-valuenow]').count(), 0, 'une panne ne fabrique pas un niveau');
  await hors.close();
  const verrouille = await navigateur.newPage();
  await verrouille.goto(origine + '?verrouille');
  assert.equal(await verrouille.locator('.hp-fenetre').count(), 0, 'aucune fenêtre sans session');
  console.log(`Imprimante ${moteur} : OK`);
} finally {
  await navigateur.close();
  await new Promise((ok) => serveur.close(ok));
}
