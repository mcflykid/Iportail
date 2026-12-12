// Recette autonome sans serveur local. CHROMIUM_BIN désigne un Chromium déjà installé.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { creerBoutique } from '../server/prive/boutique.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
// Temps réel (Playwright) : les widgets d’app se chargent à la demande (import), ce que le temps virtuel de --dump-dom
// n’attend pas (lot 7, #884).
const { playwright } = await exigerNavigateur('Freebox', { playwright: true });

const dossier = await mkdtemp(fileURLToPath(new URL('./.freebox-rendu-', import.meta.url)));
const url = (chemin) => new URL('../' + chemin, import.meta.url).href;
try {
  const catalogue = await creerBoutique({ dossier, env: {} }).lister();
  const fiche = catalogue.find(({ id }) => id === 'freebox');
  const page = join(dossier, 'index.html');
  // L’import CSS absolu n’utilise pas la table des imports JavaScript sous file:.
  const style = await readFile(new URL('../web/public/style.css', import.meta.url), 'utf8');
  await writeFile(join(dossier, 'style.css'), style.replace('"/app/widgets-energie.css"', JSON.stringify(url('web/public/widgets-energie.css'))));
  await writeFile(page, `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Recette Freebox</title>
<link rel="stylesheet" href="${url('web/public/jetons.css')}">
<link rel="stylesheet" href="./style.css">
<link rel="stylesheet" href="${url('web/admin/atelier.css')}">
<link rel="stylesheet" href="${url('modules/freebox/portail/widgets/freebox.css')}">
<body><output id="resultat"></output>
<script>window.addEventListener("error", (e) => document.querySelector("#resultat").textContent = String(e.message || e.target.src || e.target.href || e.target.tagName), true)</script>
  <script type="importmap">${JSON.stringify({ imports: {
    "/app/modules/freebox/widgets/": url("modules/freebox/portail/widgets/"),
    "/app/": url("web/public/"),
  } })}</script>
<script type="module" src="./recette.js"></script>`);
  await writeFile(join(dossier, 'recette.js'), `
import { fabriquerWidget } from ${JSON.stringify(url('web/public/widgets.js'))};
import { definirModules, definirWidgetsModules } from ${JSON.stringify(url('web/public/modules-apps.js'))};
definirModules(['freebox']);
definirWidgetsModules({ freebox: { module: 'freebox', script: '/app/modules/freebox/widgets/freebox.js' } });
const fiche = ${JSON.stringify({ ...fiche, icone: url('assets/icons/freebox.svg') })};
const exemple = fiche.apercuRiche;
window.fetch = async (chemin) => {
  if (chemin === '/admin/api/prive/service/freebox') return Response.json(exemple);
  if (chemin.startsWith('/admin/api/prive/supervision/freebox')) return Response.json(exemple.historique);
  return new Response(null, { status: 503 });
};
const widget = (type) => ({ type, label: 'Freebox', config: { appareil: 'freebox' } });
const cadre = (noeud, w, h, cellule) => {
  const n = document.createElement('div');
  n.className = 'atelier-cadre';
  n.style.width = (w * cellule + (w - 1) * 12) + 'px';
  n.style.height = (h * cellule + (h - 1) * 12) + 'px';
  n.append(noeud);
  zone.append(n);
  return noeud;
};
const zone = document.createElement('main');
document.body.append(zone);
const erreurs = [];
const verifie = (condition, message) => { if (!condition) erreurs.push(message); };
const cartes = [];
for (const cellule of [62, 72]) {
  for (const [w, h] of fiche.tailles) {
    const noeud = cadre(fabriquerWidget(widget('prive-appareil'), { w, h }), w, h, cellule);
    cartes.push({ cellule, w, h, noeud, total: w === 2 ? 2 : h === 2 ? 4 : 6, graph: w >= 4 });
  }
}
const debits = cadre(fabriquerWidget(widget('prive-stats-freebox'), { w: 4, h: 2 }), 4, 2, 72);
// Les widgets d’une même source partagent une collecte cadencée (#145, premier rendu) : les derniers créés reçoivent
// leurs données plus tard. On attend que chaque carte soit remplie plutôt qu’un délai fixe (borné, en temps virtuel).
const rendus = () => cartes.every(({ noeud }) => noeud.querySelector('.freebox-mesure'))
  && debits.querySelectorAll('.viz-duo .viz-heros-valeur').length === 2;
for (let i = 0; i < 300 && !rendus(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
verifie(rendus(), 'cartes et débits rendus avant la mesure');
for (const theme of ['clair', 'sombre']) {
  document.body.classList.toggle('sombre', theme === 'sombre');
  document.documentElement.style.colorScheme = theme === 'sombre' ? 'dark' : 'light';
  await new Promise((resolve) => setTimeout(resolve, 60));
  for (const { cellule, w, h, noeud, total, graph } of cartes) {
    const contexte = theme + ' · ' + cellule + ' · ' + w + '×' + h;
    verifie(noeud.querySelectorAll('.freebox-mesure').length === total, contexte + ' · mesures');
    verifie(Boolean(noeud.querySelector('.freebox-courbe svg')) === graph, contexte + ' · courbe');
    verifie(noeud.querySelector('.freebox-statut').textContent.includes('En ligne'), contexte + ' · état');
    if (w === 2 && h === 2) {
      const titre = noeud.querySelector('h3').getBoundingClientRect();
      const etat = noeud.querySelector('.freebox-statut').getBoundingClientRect();
      verifie(titre.right <= etat.left || etat.right <= titre.left || titre.bottom <= etat.top || etat.bottom <= titre.top,
        contexte + ' · le nom et l’état ne se chevauchent pas');
    }
    verifie(!noeud.querySelector('button, input, [role="switch"]'), contexte + ' · lecture seule');
    const limites = noeud.getBoundingClientRect();
    for (const n of noeud.querySelectorAll('header, .freebox-mesure, .freebox-courbe svg, .freebox-legende, h4')) {
      const r = n.getBoundingClientRect();
      verifie(r.width > 0 && r.height > 0 && r.right <= limites.right + 1 && r.bottom <= limites.bottom + 1,
        contexte + ' · débordement ' + (n.className.baseVal ?? n.className) + ' · ' + n.textContent +
        ' (' + [r.width, r.height, r.right - limites.right, r.bottom - limites.bottom].map(Math.round).join(', ') + ')');
    }
    for (const n of noeud.querySelectorAll('.freebox-mesure > *, .freebox-statut')) {
      verifie(n.scrollWidth <= n.clientWidth + 1, contexte + ' · texte tronqué ' + n.textContent);
    }
  }
  // Format 4×2 : « le chiffre d’abord » du socle de visualisation (deux chiffres et une mini-courbe), sans grand
  // graphique interactif. Les unités restent justes et le tableau accessible donne les mêmes valeurs.
  const valeurs = [...debits.querySelectorAll('.viz-duo .viz-heros-valeur')].map((n) => n.textContent);
  verifie(valeurs.length === 2 && /Mo\\/s/.test(valeurs[0]) && /Ko\\/s/.test(valeurs[1]), theme + ' · Débits Freebox : chiffres et unités ' + valeurs.join(' / '));
  verifie(Boolean(debits.querySelector('svg.viz-courbe .viz-trait')), theme + ' · Débits Freebox : mini-courbe');
  const tableau = debits.querySelector('table.sr-only')?.textContent ?? '';
  verifie(/Mo\\/s/.test(tableau) && /Ko\\/s/.test(tableau), theme + ' · Débits Freebox : tableau accessible');
}
document.querySelector('#resultat').textContent = erreurs.length ? JSON.stringify(erreurs) : 'OK';
`);
  const navigateur = await playwright.chromium.launch({ args: ['--allow-file-access-from-files'] });
  let rendu;
  try {
    const onglet = await navigateur.newPage({ viewport: { width: 1100, height: 2400 } });
    await onglet.goto(pathToFileURL(page).href);
    await onglet.waitForFunction(() => document.querySelector('#resultat')?.textContent, null, { timeout: 30_000 });
    rendu = '<output id="resultat">' + await onglet.textContent('#resultat') + '</output>';
  } finally { await navigateur.close(); }
  assert.equal(rendu.match(/<output id="resultat">(.*?)<\/output>/s)?.[1], 'OK');
  console.log('Freebox · Petit, Moyen, Grand et débits (chiffres, mini-courbe, tableau accessible) · clair et sombre.');
} finally {
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
