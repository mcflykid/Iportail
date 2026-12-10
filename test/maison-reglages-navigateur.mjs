// Génère une recette Safari autonome. Aucun serveur, paquet ou appareil réel n'est nécessaire.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { styleFenetre } from './sources-reglages.mjs';
import { posix } from 'node:path';
import { Buffer } from 'node:buffer';

const racine = new URL('../', import.meta.url);
const lire = (chemin) => readFile(new URL(chemin, racine), 'utf8');
const modules = {};

async function inclure(chemin) {
  if (Object.hasOwn(modules, 'nexus:' + chemin)) return;
  const cle = 'nexus:' + chemin;
  modules[cle] = '';
  const source = await lire(chemin.replace(/^\/app\/modules\/([a-z0-9-]+)\//, 'modules/$1/portail/').replace(/^\/admin\/app\//, 'web/admin/').replace(/^\/app\//, 'web/public/'));
  const dependances = new Set();
  const texte = source.replace(/(\bfrom\s+|\bimport\s*\(\s*)(['"])([./][^'"]+\.js)\2/g, (_, avant, guillemet, nom) => {
    const suivant = nom.startsWith('/') ? nom : posix.join(posix.dirname(chemin), nom);
    dependances.add(suivant);
    return avant + guillemet + 'nexus:' + suivant + guillemet;
  });
  modules[cle] = 'data:text/javascript;base64,' + Buffer.from(texte).toString('base64');
  await Promise.all([...dependances].map(inclure));
}

await Promise.all(['/app/modules/maison/maison.js', '/app/connexion.js', '/admin/app/editeur.js'].map(inclure));
const [page, disposition, ...css] = await Promise.all([
  'web/public/index.html', 'data/disposition.defaut.json',
  'web/public/jetons.css', 'web/public/style.css', 'web/public/maison.css',
].map(lire));
css.push(styleFenetre());
const moduleEssai = `
import { ouvrirMaison } from 'nexus:/app/modules/maison/maison.js';
import { setCsrf } from 'nexus:/app/connexion.js';
import { lancerEditeur } from 'nexus:/admin/app/editeur.js';

// Les feuilles sont intégrées à la page d’essai. Le lien indique au chargeur qu’elle est déjà disponible.
Object.defineProperty(document.querySelector('[data-maison-prete]'), 'sheet', {
  value: document.querySelector('style[data-maison-css]').sheet,
});
const params = new URLSearchParams(location.search);
document.body.classList.toggle('sombre', params.get('theme') === 'sombre');
document.documentElement.style.setProperty('--echelle-texte', params.get('echelle') || '1');
const fenetres = params.get('mode') === 'fenetres';
localStorage.setItem('nexus-ouverture-apps', fenetres ? 'fenetres' : 'plein-ecran');
if (fenetres && innerWidth >= 760) localStorage.setItem('nexus-fenetre-maison', JSON.stringify({ x: 35, y: 30, w: innerWidth - 110, h: innerHeight - 95 }));
else localStorage.removeItem('nexus-fenetre-maison');
setCsrf('essai-local');
let modele = { ...${JSON.stringify(JSON.parse(disposition))}, rev: 3 };
modele.reglages.maison = { tarifKwh: 0.2 };
const appareils = ['Chevet', 'Lampadaire'].map((nom, i) => ({ id: String(i), nom, adresseRenseignee: i === 1 }));
let groupes = [];
let ecritures = [];
let appairagesHue = 0;
const copieAiDot = () => ({ appareils, groupes });
window.fetch = async (url, options = {}) => {
  const chemin = url.split('/admin/api/')[1];
  const corps = options.body && JSON.parse(options.body);
  if (corps) {
    if (options.headers['X-CSRF'] !== 'essai-local') return Response.json({}, { status: 403 });
    ecritures.push(corps);
  }
  if (chemin === 'disposition') {
    if (corps) {
      if (corps.rev !== modele.rev) return Response.json({}, { status: 409 });
      modele = { ...corps, rev: corps.rev + 1 };
    }
    return Response.json(modele);
  }
  if (chemin === 'prive/maison/energie') return Response.json({ tarifKwh: modele.reglages.maison.tarifKwh, lampes: [] });
  if (chemin === 'prive/lumieres/aidot') {
    if (corps?.action === 'adresse') appareils.find((a) => a.id === corps.id).adresseRenseignee = true;
    if (corps?.action === 'groupe') groupes = [...groupes.filter((g) => g.slug !== corps.slug), corps];
    if (corps?.action === 'supprimer-groupe') groupes = groupes.filter((g) => g.slug !== corps.slug);
    return Response.json(copieAiDot());
  }
  if (chemin === 'prive/hue/appairer') {
    if (options.method !== 'POST' || options.headers['X-CSRF'] !== 'essai-local') return Response.json({}, { status: 403 });
    appairagesHue++;
    return Response.json({ etat: appairagesHue < 2 ? 'attente' : 'ok' });
  }
  if (chemin === 'ressources') return Response.json({ icones: [], fonds: [] });
  if (chemin === 'prive/scenes') return Response.json({ elements: [{ id: 'soir', nom: 'Lecture du soir' }] });
  return Response.json({ demo: true, elements: [] });
};
function verifier(condition, message) { if (!condition) throw new Error(message); }
const attendre = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const resultat = document.querySelector('#recette-resultat');
function resultatRecette(texte) {
  resultat.textContent = texte;
  if (window !== parent) parent.postMessage(texte, '*');
}
try {
  const reglagesFermes = new Promise((resolve) => lancerEditeur({ disposition: modele, surFin: resolve, verrouiller() {} }));
  await attendre();
  const reglages = document.querySelector('#reglages[open]');
  verifier(reglages && !reglages.querySelector('[data-destination=maison], .maison-reglages-dialogue'), 'Entrée Maison dans Réglages');
  reglages.close();
  await reglagesFermes;

  let derniereDisposition;
  const maison = await ouvrirMaison({ autorise: () => true, surDisposition: (d) => { derniereDisposition = d; } });
  verifier(maison.classList.contains('app-plein-ecran') !== fenetres, 'Mode d’ouverture non appliqué');
  await Promise.allSettled(maison.getAnimations().map((animation) => animation.finished));
  const engrenage = maison.querySelector('[aria-label="Réglages de Maison"]');
  engrenage.click();
  await attendre();
  const feuille = document.querySelector('.maison-feuille[open]');
  verifier(feuille && feuille.matches(':modal'), 'Feuille modale absente');
  verifier(feuille.textContent.includes('Lecture du soir'), 'Scène native absente');
  const cadre = maison.getBoundingClientRect(), position = feuille.getBoundingClientRect();
  verifier(position.left >= cadre.left - 1 && position.right <= cadre.right + 1 &&
    position.top >= cadre.top - 1 && position.bottom <= cadre.bottom + 1, 'La feuille dépasse de Maison');
  const panneau = feuille.querySelector('.maison-feuille-corps');
  verifier(panneau.scrollWidth === panneau.clientWidth, 'Débordement horizontal');
  verifier(getComputedStyle(feuille).fontSize === (16 * Number(params.get('echelle') || 1)) + 'px', 'Échelle de texte ignorée');
  verifier(getComputedStyle(feuille).colorScheme === (params.get('theme') === 'sombre' ? 'dark' : 'light'), 'Thème ignoré');

  const tarif = feuille.querySelector('input[type=number]');
  verifier(tarif.value === '0.2', 'Tarif initial absent');
  tarif.value = '';
  tarif.form.requestSubmit();
  await attendre();
  verifier(derniereDisposition?.reglages.maison.tarifKwh === null, 'Le tarif ne peut pas être effacé');
  tarif.value = '0.263';
  tarif.form.requestSubmit();
  await attendre();
  verifier(derniereDisposition?.reglages.maison.tarifKwh === 0.263, 'Tarif non enregistré ou modèle local périmé');
  const adresse = feuille.querySelector('input[aria-label="IPv4 locale de Chevet"]');
  const boutonAdresse = adresse.form.querySelector('button');
  verifier(adresse.getBoundingClientRect().right <= boutonAdresse.getBoundingClientRect().left, 'Le champ IPv4 recouvre le bouton');
  const avant = ecritures.length;
  adresse.value = '192.0.2.1';
  adresse.form.requestSubmit();
  await attendre();
  verifier(ecritures.length === avant && adresse.getAttribute('aria-invalid') === 'true', 'IPv4 publique acceptée');
  adresse.value = [10, 0, 0, 4].join('.');
  adresse.dispatchEvent(new Event('input'));
  adresse.form.requestSubmit();
  await attendre();
  verifier(adresse.value === '' && adresse.form.textContent.includes('Configurée'), 'État de la lampe non actualisé');
  // Appairage du pont Hue : explication, attente du bouton du pont, puis succès sans afficher de clé.
  const boutonHue = [...feuille.querySelectorAll('button')].find((b) => b.textContent === 'Appairer le pont Hue');
  verifier(boutonHue && boutonHue.getAttribute('aria-describedby') === 'maison-hue-aide' &&
    feuille.querySelector('#maison-hue-aide').textContent.includes('bouton'), 'Bouton ou explication Hue absents');
  verifier(boutonHue.getBoundingClientRect().height >= 44, 'Cible tactile Hue trop petite');
  boutonHue.focus();
  boutonHue.click();
  await attendre();
  verifier(boutonHue.disabled && boutonHue.closest('section').textContent.includes('En attente'), 'Attente du bouton du pont non annoncée');
  for (let i = 0; i < 60 && boutonHue.disabled; i++) await new Promise((r) => setTimeout(r, 100));
  verifier(!boutonHue.disabled && boutonHue.closest('section').textContent.includes('Pont appairé'), 'Appairage Hue non terminé');
  verifier(appairagesHue === 2, 'Nombre de tentatives Hue inattendu');
  const ajouter = [...feuille.querySelectorAll('summary')].find((s) => s.textContent === 'Ajouter un groupe');
  ajouter.click();
  const formulaire = ajouter.parentElement.querySelector('form');
  const [nom, piece] = formulaire.querySelectorAll('input[type=text]');
  nom.value = 'Lampes du salon';
  piece.value = 'Salon';
  for (const caseMembre of formulaire.querySelectorAll('input[type=checkbox]')) caseMembre.checked = true;
  formulaire.requestSubmit();
  await attendre();
  verifier(groupes[0]?.nom === 'Lampes du salon' && groupes[0]?.membres.length === 2, 'Groupe non enregistré');
  const groupe = [...feuille.querySelectorAll('summary')].find((s) => s.textContent === 'Lampes du salon');
  groupe.click();
  const modification = groupe.parentElement.querySelector('form');
  modification.querySelector('input').value = 'Duo du salon';
  modification.requestSubmit();
  await attendre();
  verifier(groupes.length === 1 && groupes[0].nom === 'Duo du salon', 'Renommage non enregistré');
  const renomme = [...feuille.querySelectorAll('summary')].find((s) => s.textContent === 'Duo du salon');
  renomme.click();
  const supprimer = renomme.parentElement.querySelector('.maison-supprimer');
  window.confirm = () => false;
  supprimer.click();
  verifier(groupes.length === 1, 'La suppression ignorait l’annulation');
  window.confirm = () => true;
  supprimer.click();
  await attendre();
  verifier(groupes.length === 0 && !renomme.isConnected, 'Groupe non supprimé');

  feuille.querySelector('button').click();
  await attendre();
  verifier(!feuille.open && maison.open, 'Terminé ne ferme pas uniquement la feuille');
  resultatRecette('Réussi. Échap doit maintenant fermer uniquement la feuille.');
  engrenage.click();
  document.querySelector('.maison-feuille[open]').addEventListener('close', () => {
    resultatRecette(maison.open ? 'Réussi, y compris Échap.' : 'Échec : Maison fermée avec sa feuille.');
  });
} catch (e) { resultatRecette('Échec : ' + e.message); document.querySelector('.maison-feuille[open]')?.close(); }
`;
const html = page.replace(/<link [^>]+>|<script [^>]+><\/script>/g, '')
  .replace('</head>', `${css.map((feuille, i) => `<style${i === 2 ? ' data-maison-css' : ''}>${feuille}</style>`).join('\n')}
  <style>
    #recette-resultat { position: fixed; left: 10px; bottom: 6px; z-index: 10000; background: #fff; color: #222; padding: 5px; }
  </style>
  <link href="/app/maison.css" data-maison-prete="1">
  <script type="importmap">${JSON.stringify({ imports: modules })}</script></head>`)
  .replace('</body>', `<p id="recette-resultat" role="status">Recette en cours…</p><script type="module">${moduleEssai}</script></body>`);

const dossier = new URL('../data/runtime/recette-95/', import.meta.url);
await mkdir(dossier, { recursive: true });
await writeFile(new URL('maison.html', dossier), html);
await writeFile(new URL('index.html', dossier), `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Recette Maison</title>
<nav>${[1280, 390].flatMap((l) => ['clair', 'sombre'].map((t) =>
  `<button type="button" data-largeur="${l}" data-theme="${t}">${l} · ${t}</button>`)).join(' ')}
<label><input type="checkbox" id="mode"> Mode fenêtre</label> <label><input type="checkbox" id="echelle"> Texte à 125 %</label></nav>
<output style="display:block">Recette en cours…</output>
<iframe title="Recette Maison" width="1280" height="800" src="maison.html"></iframe>
<script>
const cadre = document.querySelector('iframe');
const sortie = document.querySelector('output');
addEventListener('message', (e) => { if (e.source === cadre.contentWindow) sortie.textContent = e.data; });
for (const bouton of document.querySelectorAll('button')) bouton.onclick = () => {
  sortie.textContent = 'Recette en cours…';
  cadre.width = Number(bouton.dataset.largeur);
  cadre.height = cadre.width === '1280' ? 800 : 780;
  const mode = document.querySelector('#mode').checked ? '&mode=fenetres' : '';
  const echelle = document.querySelector('#echelle').checked ? '&echelle=1.25' : '';
  cadre.src = 'maison.html?theme=' + bouton.dataset.theme + mode + echelle;
};
</script></html>`);
console.log(new URL('index.html', dossier).href);
console.log('Page générée pour une vérification manuelle dans Safari : rien n’a été vérifié automatiquement.');
