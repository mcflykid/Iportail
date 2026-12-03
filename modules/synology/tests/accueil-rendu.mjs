// Recette de la sortie par la barre d'accueil avec le VRAI fenetres.js (aucun substitut), données fictives.
// Couvre Synology, Freebox et HP : les trois apps dont la croix propre est retirée en plein écran.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { trouverChromium } from '../../../outils/banc/chromium.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Accueil Synology', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const racine = new URL('../../../', import.meta.url);
const fichier = (chemin) => readFile(new URL(chemin, racine));
const donnees = { demo: true, nom: 'NAS fictif', mesures: [{ libelle: 'RAID', valeur: 'Normal' }], sections: [], volumes: [], disques: [], disquesDisponibles: true };
const APPS = [
  { id: 'synology', ouvrir: 'ouvrirSynology', croix: '.synology-fermer', nom: 'Fermer Synology', fenetre: '.synology-fenetre', entete: '.synology-entete' },
  { id: 'freebox', ouvrir: 'ouvrirFreebox', croix: '.freebox-fermer', nom: 'Fermer Freebox', fenetre: '.freebox-fenetre', entete: '.freebox-fenetre header' },
  { id: 'hp', ouvrir: 'ouvrirHP', croix: '.hp-fermer', nom: 'Fermer l’imprimante', fenetre: '.hp-fenetre', entete: '.hp-barre' },
];
const types = { js: 'text/javascript', css: 'text/css', html: 'text/html; charset=utf-8' };
const serveur = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  try {
    if (pathname === '/') {
      res.writeHead(200, { 'content-type': types.html });
      return res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><body class="session-ouverte"><main id="pages" tabindex="-1"><button id="lanceur" type="button">Synology</button></main>
<script type="module">localStorage.setItem('nexus-ouverture-apps', new URLSearchParams(location.search).get('mode') || 'plein-ecran');
const p = new URLSearchParams(location.search), mod = await import('/app/modules/' + p.get('app') + '/' + p.get('app') + '.js');
document.getElementById('lanceur').addEventListener('click', (e) => mod[p.get('ouvrir')]({ nom: 'Appareil fictif', source: e.currentTarget }));
if (p.has('source-stockage')) {
  const { ouvrirApp } = await import('/app/modules/serveur/serveur.js');
  const source = document.createElement('button');
  source.id = 'lancer-serveur';
  source.textContent = 'Serveur';
  const dock = document.createElement('div');
  dock.id = 'dock';
  document.querySelector('#pages').append(source, dock);
  source.addEventListener('click', () => ouvrirApp({ source, synologyDisponible: () => true }));
  addEventListener('click', (e) => {
    const lien = e.target.closest('[data-systeme="synology"][data-rubrique-synology]');
    if (lien) void mod.ouvrirSynology({ source: lien, rubrique: lien.dataset.rubriqueSynology });
  });
}
// ?auto=1 : essai manuel dans le simulateur iOS — ouvre, sort par la barre d'accueil, affiche le résultat dans la page.
if (p.get('auto')) {
  const sortie = document.createElement('pre'); sortie.id = 'resultat'; sortie.style.cssText = 'font-size:28px;padding:16px'; document.body.append(sortie);
  const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
  document.getElementById('lanceur').click(); await attendre(2500);
  const croix = document.querySelector('.synology-fermer,.freebox-fermer,.hp-fermer');
  const avant = { fenetres: document.querySelectorAll('dialog[open]').length, croix: croix ? getComputedStyle(croix).display : 'absente' };
  document.querySelector('dialog[open] .trait-accueil')?.click(); await attendre(1500);
  sortie.textContent = JSON.stringify({ moteur: navigator.userAgent.match(/(iPad|iPhone|Macintosh)/)?.[0], mode: p.get('mode'), app: p.get('app'), ...avant,
    fenetresApres: document.querySelectorAll('dialog[open]').length, focus: document.activeElement?.id || document.activeElement?.tagName }, null, 1);
}</script></body></html>`);
    }
    if (pathname === '/admin/api/prive/serveur/nexus') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ...donnees, volumes: [{ nom: 'Stockage fictif', total: 100, utilise: 40, libre: 60 }] })); }
    if (pathname === '/admin/api/prive/serveur/synology') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(donnees)); }
    if (pathname.startsWith('/admin/api/') || pathname.startsWith('/api/')) { res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{}'); }
    const module = pathname.split('/')[3];
    const chemin = pathname.startsWith('/app/modules/') ? `${module === 'hp' ? 'distribution' : 'modules'}/${module}/portail/` + pathname.split('/').pop()
      : pathname.startsWith('/app/') ? 'web/public/' + pathname.slice(5) : null;
    if (!chemin || chemin.includes('..')) { res.writeHead(404); return res.end(); }
    const contenu = await fichier(chemin);
    res.writeHead(200, { 'content-type': types[chemin.split('.').pop()] ?? 'application/octet-stream' });
    return res.end(contenu);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
const origine = `http://127.0.0.1:${serveur.address().port}`;
if (process.env.SYNOLOGY_SERVIR) { console.log('SERVI ' + origine); await new Promise(() => {}); }
const moteur = process.env.SYNOLOGY_MOTEUR === 'webkit' ? await webkit.launch() : await chromium.launch({ executablePath: await trouverChromium() });
let app = APPS[0];
const ouvert = (page) => page.locator(app.fenetre + '[open]');
async function ouvrir(page, mode, clavier = false) {
  await page.goto(`${origine}/?mode=${mode}&app=${app.id}&ouvrir=${app.ouvrir}`);
  if (clavier) { await page.locator('#lanceur').focus(); await page.keyboard.press('Enter'); } else await page.locator('#lanceur').click();
  await ouvert(page).waitFor();
  await page.waitForFunction(() => !document.querySelector('dialog[open].ouverture-en-attente'));   // fin de l'animation d'ouverture
}
const focusLanceur = (page) => page.evaluate(() => document.activeElement?.id);
try {
  for (const appCourante of APPS) for (const [largeur, hauteur, schema, tactile] of [[1280, 800, 'light', false], [820, 1180, 'dark', true], [430, 932, 'dark', true]]) {
    const contexte = await moteur.newContext({ viewport: { width: largeur, height: hauteur }, colorScheme: schema, hasTouch: tactile });
    const page = await contexte.newPage();
    app = appCourante;
    const nom = `${app.id} ${largeur}x${hauteur}-${schema}`;
    // 1. Plein écran : pas de croix, barre d'accueil nommée et dans la zone sûre.
    await ouvrir(page, 'plein-ecran');
    // La feuille de style du module se charge à l'ouverture : on attend qu'elle s'applique avant de juger.
    await page.waitForFunction(() => [...document.styleSheets].some((f) => f.href?.includes('/modules/')) || !document.querySelector('link[href*="/modules/"]'));
    assert.equal(await page.locator(app.croix).isVisible(), false, `pas de croix en plein écran (${nom})`);
    const barre = ouvert(page).locator('.trait-accueil');
    assert.equal(await barre.getAttribute('aria-label'), 'Accueil');
    const boite = await barre.boundingBox();
    assert.ok(boite && boite.y + boite.height <= hauteur + 0.5 && boite.width >= 100, `barre visible dans la fenêtre (${nom})`);
    // 2. Clic / toucher.
    if (tactile) await barre.tap(); else await barre.click();
    await ouvert(page).waitFor({ state: 'detached' });
    assert.equal(await focusLanceur(page), 'lanceur', `focus rendu au lanceur après clic (${nom})`);
    // 3. Clavier : ouverture au clavier, Tab jusqu'à la barre, Entrée.
    await ouvrir(page, 'plein-ecran', true);
    await barre.focus();
    await page.keyboard.press('Enter');
    await ouvert(page).waitFor({ state: 'detached' });
    assert.equal(await focusLanceur(page), 'lanceur', `focus rendu au lanceur après clavier (${nom})`);
    // 4. Glissement vers le haut depuis la barre.
    await ouvrir(page, 'plein-ecran');
    const b = await barre.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 60, { steps: 6 }); await page.mouse.up();
    await ouvert(page).waitFor({ state: 'detached' });
    assert.equal(await focusLanceur(page), 'lanceur', `focus rendu après glissement (${nom})`);
    // 5. Fenêtres de bureau : la croix reste et ferme.
    await ouvrir(page, 'fenetres');
    // HP ne montre sa croix qu'en largeur compacte (≤ 640 px) : conception d'origine conservée.
    if (app.id === 'hp' && largeur > 640) {
      assert.equal(await page.locator(app.croix).isVisible(), false, `HP sans croix en fenêtre large (${nom})`);
      await page.keyboard.press('Escape');
    } else {
      assert.equal(await page.locator(app.croix).isVisible(), true, `croix gardée en mode Fenêtres (${nom})`);
      await page.getByRole('button', { name: app.nom }).click({ timeout: 5000 });
    }
    await ouvert(page).waitFor({ state: 'detached' });
    await contexte.close();
  }
  const parcours = await moteur.newPage({ viewport: { width: 1440, height: 900 } });
  await parcours.goto(`${origine}/?mode=fenetres&app=synology&ouvrir=ouvrirSynology&source-stockage`);
  await parcours.locator('#lanceur').click();
  const synologyOuverte = parcours.locator('.synology-fenetre[open]');
  await synologyOuverte.getByRole('button', { name: 'Afficher les commandes de la fenêtre' }).click();
  await synologyOuverte.getByRole('button', { name: 'Réduire vers le dock' }).click();
  await parcours.locator('.synology-fenetre:not([open])').waitFor({ state: 'attached' });
  await parcours.locator('#lancer-serveur').click();
  const serveurOuvert = parcours.locator('.serveur-fenetre[open]');
  await serveurOuvert.getByRole('tab', { name: 'Stockage' }).click();
  await serveurOuvert.getByRole('button', { name: 'Ouvrir le stockage Synology' }).click();
  const stockage = parcours.locator('.synology-fenetre[open]').getByRole('tab', { name: 'Stockage' });
  await stockage.waitFor();
  assert.equal(await stockage.getAttribute('aria-selected'), 'true');
  assert.equal(await parcours.locator('.synology-fenetre').count(), 1, 'l’ouverture depuis Serveur ne duplique pas la fenêtre réduite');
  await parcours.close();
  console.log('Accueil Synology, Freebox et HP (vrai fenetres.js) : plein écran sans croix, clic/toucher, clavier, glissement, focus rendu, croix gardée en mode Fenêtres.');
} finally { await moteur.close(); serveur.close(); }
