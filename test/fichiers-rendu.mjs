// Recette autonome dans Safari ou Chromium, avec les modules et CSS du portail.
// Les réponses simulées restent en mémoire dans la page et peuvent être réinitialisées en la rechargeant.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';

const lire = (chemin) => readFile(new URL('../' + chemin, import.meta.url), 'utf8');
const imports = {};
async function inclure(chemin) {
  const cle = 'nexus:' + chemin;
  if (Object.hasOwn(imports, cle)) return;
  imports[cle] = '';
  const source = await lire(chemin.replace(/^\/app\/modules\/([a-z0-9-]+)\//, 'modules/$1/portail/').replace(/^\/admin\/app\//, 'web/admin/').replace(/^\/app\//, 'web/public/'));
  const dependances = new Set();
  const texte = source.replace(/(\bfrom\s+)(['"])([./][^'"]+\.js)\2/g, (_, avant, quote, cible) => {
    const suivant = cible.startsWith('/') ? cible : posix.join(posix.dirname(chemin), cible);
    dependances.add(suivant);
    return avant + quote + 'nexus:' + suivant + quote;
  });
  imports[cle] = 'data:text/javascript;base64,' + Buffer.from(texte).toString('base64');
  await Promise.all([...dependances].map(inclure));
}
await inclure('/app/modules/fichiers/fichiers.js');
const css = await Promise.all(['web/public/jetons.css', 'web/public/style.css', 'modules/fichiers/portail/fichiers.css'].map(lire));

const script = String.raw`
import { ouvrirFichiers } from 'nexus:/app/modules/fichiers/fichiers.js';
const params = new URLSearchParams(location.search);
document.body.classList.toggle('sombre', params.get('theme') === 'sombre');
document.documentElement.style.setProperty('--echelle-texte', params.get('echelle') || '1');
try {
  localStorage.setItem('nexus-ouverture-apps', 'plein-ecran');
  localStorage.setItem('nexus-fichiers-vue', 'liste');
} catch { /* fichier ouvert sans stockage */ }
const dossier = (nom) => ({ nom, type: 'dossier', taille: null, modifie: Date.now() });
const fichier = (nom, taille) => ({ nom, type: 'fichier', taille, modifie: Date.now() - taille });
const elements = new Map([
  ['Albums', dossier('Albums')], ['Albums/Souvenirs', dossier('Souvenirs')],
  ['Notes.txt', fichier('Notes.txt', 120)], ['Inventaire.csv', fichier('Inventaire.csv', 12)],
]);
if (params.has('vide')) elements.clear();
const supprimes = new Map(), liens = [];
const ecritures = [];
let numero = 0;
const parentDe = (rel) => rel.split('/').slice(0, -1).join('/');
const api = (donnees, status = 200) => Response.json(donnees, { status });
window.fetch = async (adresse, options = {}) => {
  const url = new URL(adresse, 'https://recette.invalid');
  const action = url.pathname.split('/').at(-1), chemin = url.searchParams.get('chemin') || '';
  const corps = options.body && JSON.parse(options.body);
  if (corps) {
    if (options.headers['X-CSRF'] !== 'essai-local') return api({}, 403);
    ecritures.push([action, corps]);
  }
  if (action === 'etat') return api({ actif: true, connecte: true, csrf: 'essai-local' });
  if (action === 'reglages') return api({ favoris: [], styles: {} });
  if (action === 'liste') return api({ chemin, elements: [...elements].filter(([rel]) => parentDe(rel) === chemin).map(([, e]) => e), tronque: params.has('tronque') });
  if (action === 'corbeille') return api({ elements: [...supprimes.values()].map(({ e, entree, rel }) => ({ ...e, entree, origine: parentDe(rel), supprime: Date.now() })), tronque: params.has('tronque') });
  if (action === 'partages') return api({ partages: liens, urlPublique: '' });
  if (action === 'partager') {
    const id = String(++numero);
    liens.push({ id, actif: true, nom: elements.get(corps.chemin).nom, protege: Boolean(corps.motDePasse), telechargements: 0 });
    return api({ id });
  }
  if (action === 'dossier') {
    if (elements.has(corps.chemin)) return api({ erreur: 'Ce nom existe déjà.' }, 409);
    elements.set(corps.chemin, dossier(corps.chemin.split('/').at(-1)));
  } else if (action === 'renommer') {
    const e = elements.get(corps.chemin), rel = (parentDe(corps.chemin) + '/' + corps.nom).replace(/^\//, '');
    if (elements.has(rel)) return api({ erreur: 'Ce nom existe déjà.' }, 409);
    elements.delete(corps.chemin); elements.set(rel, { ...e, nom: corps.nom });
  } else if (action === 'supprimer') {
    const rel = corps.chemin, entree = String(++numero);
    supprimes.set(entree, { rel, entree, e: elements.get(rel) }); elements.delete(rel);
  } else if (action === 'purger') supprimes.delete(corps.nom);
  else if (action === 'restaurer') {
    const { rel, e } = supprimes.get(corps.nom);
    supprimes.delete(corps.nom); elements.set(rel, e);
  } else if (action === 'contenu') return new Response('Texte de recette');
  return api({ ok: true });
};

const sortie = document.querySelector('output');
function resultat(texte) {
  sortie.textContent = texte;
  if (window !== parent) parent.postMessage(texte, '*');
}
const chercher = (s) => document.querySelector(s);
const bouton = (nom, parent = document) => [...parent.querySelectorAll('button')]
  .find((b) => b.textContent.trim() === nom || b.getAttribute('aria-label') === nom || b.querySelector(':scope > span > span')?.textContent === nom);
const cliquer = (nom, parent) => {
  const b = bouton(nom, parent);
  verifier(b && !b.disabled, 'Commande indisponible « ' + nom + ' »');
  b.click();
};
const touche = (el, key, options = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
const noms = () => [...document.querySelectorAll('.fi-liste [data-fi-element]')].map((b) => b.getAttribute('aria-label'));
function verifier(ok, message) { if (!ok) throw new Error(message); }
function verifierMenu(ancre, menu, auDessus = false) {
  const origine = ancre.getBoundingClientRect();
  const cadre = menu.getBoundingClientRect();
  const gauche = Math.max(12, Math.min(origine.right - cadre.width, innerWidth - 12 - cadre.width));
  const ecart = auDessus ? origine.top - cadre.bottom : cadre.top - origine.bottom;
  verifier(Math.abs(ecart - 6) <= 1 && Math.abs(cadre.left - gauche) <= 1 &&
    cadre.top >= 11 && cadre.bottom <= innerHeight - 11,
  'Menu « ' + menu.getAttribute('aria-label') + ' » près de son bouton (menu : ' + cadre.x + ', ' + cadre.y + ')');
}
async function attendre(condition, message) {
  for (let i = 0; i < 40; i++) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(message);
}

async function tester(fenetre) {
  await Promise.allSettled(fenetre.getAnimations().map((animation) => animation.finished));
  verifier(fenetre.classList.contains('app-plein-ecran') && chercher('.commandes-flottantes').hidden, 'Plein écran avec barre de fenêtre');
  verifier(fenetre.offsetWidth === innerWidth && fenetre.offsetHeight === innerHeight, 'Dimensions du plein écran');
  verifier(!chercher('.fi-barre') && chercher('.fi-commandes .fi-pilule'), 'Organisation des actions');
  verifier(chercher('.fi-commandes').scrollWidth === chercher('.fi-commandes').clientWidth, 'Débordement de la barre');
  verifier(getComputedStyle(fenetre).fontSize === (16 * Number(params.get('echelle') || 1)) + 'px', 'Échelle de texte');
  verifier(getComputedStyle(fenetre).colorScheme === (params.get('theme') === 'sombre' ? 'dark' : 'light'), 'Couleurs système');
  if (params.has('tronque')) {
    const messageTronque = chercher('.fi-message');
    verifier(messageTronque.textContent === 'Liste tronquée : certains éléments ne sont pas affichés.' &&
      messageTronque.getAttribute('role') === 'status' && messageTronque.getClientRects().length > 0,
    'Avertissement visible et accessible de liste ordinaire tronquée');
    cliquer('Autres actions');
    cliquer('Suppressions récentes', chercher('.fi-menu[open]'));
    await attendre(() => chercher('h1').textContent === 'Suppressions récentes', 'Vue de récupération tronquée');
    const messageCorbeilleTronquee = chercher('.fi-message');
    verifier(messageCorbeilleTronquee.textContent === 'Liste tronquée : certains éléments ne sont pas affichés.' &&
      messageCorbeilleTronquee.getAttribute('role') === 'status' && messageCorbeilleTronquee.getClientRects().length > 0,
    'Avertissement visible et accessible de suppressions récentes tronquées');
    return;
  }
  const commandes = chercher('.fi-commandes');
  const lateral = chercher('.fi-lateral');
  const actions = bouton('Autres actions');
  actions.click();
  const menuActions = chercher('.fi-menu[open]');
  verifierMenu(actions, menuActions);
  menuActions.close();
  await attendre(() => !menuActions.isConnected, 'Menu fermé');
  verifier(document.activeElement === actions, 'Focus rendu au bouton Autres actions');
  // Place le même bouton dans un coin que la barre du haut n’occupe pas.
  const piluleActions = actions.parentElement;
  fenetre.append(actions);
  Object.assign(actions.style, { position: 'fixed', inset: 'auto auto 0 0' });
  actions.click();
  const menuRetourne = chercher('.fi-menu[open]');
  verifierMenu(actions, menuRetourne, true);
  menuRetourne.close();
  actions.removeAttribute('style');
  piluleActions.append(actions);
  const portrait = innerWidth < innerHeight;
  verifier((getComputedStyle(lateral).display === 'none') === portrait, 'Barre latérale au démarrage');
  const basculeLateral = bouton('Barre latérale');
  basculeLateral.click();
  if (portrait) verifier(getComputedStyle(lateral).position === 'absolute' && chercher('.fi-zone').inert, 'Navigation superposée en portrait');
  else verifier(getComputedStyle(lateral).display === 'none', 'Navigation escamotable en paysage');
  basculeLateral.click();
  verifier(commandes.getBoundingClientRect().right <= innerWidth, 'Barre du haut contenue dans la fenêtre');
  cliquer('Taille');
  verifier(noms().join(',') === 'Inventaire.csv,Notes.txt,Albums', 'Tri croissant par taille');
  cliquer('Taille');
  verifier(noms().join(',') === 'Notes.txt,Inventaire.csv,Albums', 'Tri décroissant par taille');
  verifier(chercher('th[aria-sort=descending]').textContent.includes('Taille'), 'État accessible du tri');
  bouton('Notes.txt').focus();
  touche(bouton('Notes.txt'), 'ArrowDown');
  verifier(document.activeElement === bouton('Inventaire.csv'), 'Navigation par flèche');
  const options = bouton('Options de présentation');
  options.click();
  verifierMenu(options, chercher('.fi-menu[open]'));
  cliquer('Type', chercher('.fi-menu[open]'));
  verifier(![...document.querySelectorAll('th')].some((th) => th.textContent.trim() === 'Type'), 'Masquer une colonne');
  cliquer('Options de présentation');
  cliquer('Type', chercher('.fi-menu[open]'));
  cliquer('Déplier Albums');
  await attendre(() => noms().includes('Souvenirs'), 'Dossier déplié');
  cliquer('Replier Albums');
  cliquer('Albums');
  await attendre(() => chercher('h1').textContent === 'Albums', 'Ouverture de dossier');
  cliquer('Précédent');
  await attendre(() => chercher('h1').textContent === 'Partage', 'Retour dans l’historique');
  verifier(!bouton('Suivant').disabled, 'Avance dans l’historique');
  cliquer('Rechercher');
  const recherche = chercher('input[type=search]');
  recherche.value = 'inven'; recherche.dispatchEvent(new Event('input'));
  verifier(document.activeElement === recherche && noms().join(',') === 'Inventaire.csv' && !bouton('Explorer'), 'Recherche et barre réduite');
  touche(recherche, 'Escape');
  verifier(!chercher('input[type=search]'), 'Fermeture de la recherche');
  cliquer('Autres actions');
  cliquer('Nouveau dossier', chercher('.fi-menu[open]'));
  await attendre(() => chercher('.fi-renommage input'), 'Création et saisie en place');
  const champ = chercher('.fi-renommage input');
  verifier(champ.value === 'dossier sans titre' && champ.selectionEnd === champ.value.length, 'Nom par défaut présélectionné');
  champ.value = 'Albums'; champ.form.requestSubmit();
  await attendre(() => chercher('.fi-message').textContent.includes('existe déjà'), 'Conflit conservé dans la saisie');
  champ.value = 'Archives'; champ.form.requestSubmit();
  await attendre(() => noms().includes('Archives') && !chercher('.fi-renommage input'), 'Renommage en place');
  const archives = bouton('Archives');
  archives.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  let menu = chercher('.fi-menu[open]');
  verifierMenu(archives, menu);
  verifier(menu && [...menu.querySelectorAll('button')].map((b) => b.textContent.trim()).join('|') ===
    'Copier|Déplacer|Partager|Lire les informations|Renommer|Dupliquer|Personnaliser le dossier…|Ajouter aux favoris|Supprimer', 'Menu du dossier et ordre');
  verifier(bouton('Supprimer', menu).classList.contains('danger'), 'Action destructive en rouge');
  const cadreMenu = menu.getBoundingClientRect();
  const marge = { clientX: cadreMenu.left + 3, clientY: cadreMenu.top + 3, bubbles: true };
  menu.dispatchEvent(new PointerEvent('pointerdown', { ...marge, isPrimary: true, pointerId: 1 }));
  menu.dispatchEvent(new PointerEvent('pointerup', { ...marge, isPrimary: true, pointerId: 1 }));
  menu.dispatchEvent(new MouseEvent('click', marge));
  verifier(menu.open, 'Un clic dans la marge intérieure garde le menu ouvert');
  menu.close();
  await attendre(() => !chercher('.fi-menu'), 'Fermeture du menu');
  const notes = bouton('Notes.txt');
  notes.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true, isPrimary: true }));
  await attendre(() => chercher('.fi-menu[open]'), 'Appui long tactile');
  menu = chercher('.fi-menu[open]');
  verifier(bouton('Aperçu', menu) && bouton('Télécharger', menu) && bouton('Modifier', menu), 'Menu du fichier');
  cliquer('Partager', menu);
  const partage = chercher('.fi-boite-partage[open]');
  verifier(partage && partage.querySelector('select[aria-label="Mode de partage"]').options.length === 2, 'Modes de partage');
  partage.querySelector('input[type=password]').value = 'essai';
  cliquer('Créer le lien', partage);
  await attendre(() => chercher('dialog[aria-label="Lien créé"][open]'), 'Lien fictif créé');
  verifier(ecritures.some(([action, corps]) => action === 'partager' && corps.motDePasse === 'essai'), 'Protection transmise à l’API');
  verifier(!chercher('dialog[aria-label="Lien créé"] .fi-actions').textContent.includes('Annuler'), 'Lien créé : seulement « Terminé »');
  cliquer('Terminé', chercher('dialog[aria-label="Lien créé"][open]'));
  cliquer('Partagé');
  await attendre(() => chercher('h1').textContent === 'Partagé' && chercher('.fi-partage-texte strong')?.textContent === 'Notes.txt', 'Onglet des liens existants');
  cliquer('Explorer');
  await attendre(() => chercher('h1').textContent === 'Partage', 'Retour à Explorer');
  bouton('Archives').focus();
  touche(bouton('Archives'), 'a', { ctrlKey: true });
  verifier(chercher('.fi-compteur').textContent.includes('4 éléments sélectionnés'), 'Tout sélectionner au clavier');
  cliquer('Tout désélect.');
  cliquer('Archives'); cliquer('Notes.txt');
  verifier(chercher('.fi-compteur').textContent.includes('2 éléments') && document.querySelectorAll('.selectionne').length === 2, 'Sélection multiple');
  const actionsSelection = bouton('Autres actions de sélection');
  actionsSelection.click();
  menu = chercher('.fi-menu[open]');
  verifierMenu(actionsSelection, menu);
  menu.close();
  touche(bouton('Archives'), 'Delete');
  await attendre(() => !noms().includes('Archives') && supprimes.size === 2, 'Suppression vers la corbeille sans boîte');
  verifier(!chercher('.fi-boite[open]'), 'Aucune alerte de purge pour la mise à la corbeille');
  touche(chercher('.fi-tout'), 'Escape');
  cliquer('Autres actions');
  cliquer('Suppressions récentes', chercher('.fi-menu[open]'));
  await attendre(() => chercher('h1').textContent === 'Suppressions récentes', 'Vue de récupération');
  cliquer('Autres actions');
  menu = chercher('.fi-menu[open]');
  verifier(!chercher('.fi-avertissement').hidden && !bouton('Nouveau dossier', menu), 'Commandes et alerte de récupération');
  menu.close();
  bouton('Archives').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  cliquer('Supprimer', chercher('.fi-menu[open]'));
  verifier(chercher('.fi-purge[open]').textContent.includes('Cette action est irréversible.'), 'Confirmation définitive');
  cliquer('Annuler', chercher('.fi-purge[open]'));
  await attendre(() => !chercher('.fi-purge'), 'Annulation de la purge');
  verifier(supprimes.size === 2, 'Aucune purge après annulation');
  bouton('Notes.txt').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  cliquer('Récupérer', chercher('.fi-menu[open]'));
  await attendre(() => elements.has('Notes.txt') && !noms().includes('Notes.txt'), 'Restauration');
  bouton('Archives').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  cliquer('Supprimer', chercher('.fi-menu[open]'));
  cliquer('Supprimer', chercher('.fi-purge[open]'));
  await attendre(() => supprimes.size === 0 && chercher('.fi-etat-vide'), 'Purge confirmée et état vide');
  verifier(chercher('.fi-etat-vide svg'), 'Illustration de l’état vide');
  cliquer('Explorer');
  await attendre(() => chercher('h1').textContent === 'Partage', 'Explorer après restauration');
  const boutonVue = bouton('Autres actions');
  boutonVue.click();
  cliquer('Présentation', chercher('.fi-menu[open]'));
  verifierMenu(boutonVue, chercher('.fi-menu[open]'));
  cliquer('Icônes', chercher('.fi-menu[open]'));
  verifier(chercher('.fi-icones') && noms().includes('Notes.txt'), 'Vue Icônes');
  cliquer('Autres actions');
  cliquer('Présentation', chercher('.fi-menu[open]'));
  cliquer('Colonnes', chercher('.fi-menu[open]'));
  await attendre(() => chercher('.fi-colonnes'), 'Vue Colonnes');
  cliquer('Notes.txt');
  verifier(chercher('.fi-info h2').textContent === 'Notes.txt', 'Fiche de la vue Colonnes');
}

try {
  await ouvrirFichiers();
  const fenetre = chercher('.fichiers-fenetre[open]');
  verifier(fenetre, 'Fichiers a été ouvert');
  if (params.has('manuel')) resultat('Ouvert. Données fictives.');
  else {
    await tester(fenetre);
    resultat('Réussi · ' + innerWidth + ' × ' + innerHeight + ' · ' + (params.get('theme') || 'clair'));
  }
} catch (e) {
  resultat('Échec · ' + e.message);
  console.error(e);
}
`;
const dossier = new URL('../data/runtime/recette-99/', import.meta.url);
await mkdir(dossier, { recursive: true });
await writeFile(new URL('fichiers.html', dossier), `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recette Fichiers</title>
${css.map((feuille) => '<style>' + feuille + '</style>').join('\n')}
<style>output { position: fixed; bottom: 3px; left: 8px; color: #161b34; background: #fff; padding: 4px; }</style>
<script type="importmap">${JSON.stringify({ imports })}</script></head>
<body class="pret reduire-animations"><div id="ecran"><div id="dock"></div></div><output>Recette en cours…</output><script type="module">${script}</script></body></html>`);
await writeFile(new URL('index.html', dossier), `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Recette Fichiers</title>
<p>Recette Fichiers · données fictives</p>
<output id="portrait">Portrait en cours…</output> · <output id="paysage">Paysage en cours…</output>
<p><a href="fichiers.html?manuel">Ouvrir la recette manuelle</a> · <a href="fichiers.html?tronque">Vérifier les avertissements de listes tronquées</a></p>
<iframe title="Portrait" width="1080" height="1920" src="fichiers.html?theme=sombre&echelle=1.25"></iframe>
<iframe title="Paysage" width="1920" height="1080" src="fichiers.html?theme=clair"></iframe>
<script>
addEventListener('message', (e) => {
  const cadres = document.querySelectorAll('iframe');
  if (e.source === cadres[0].contentWindow) document.querySelector('#portrait').textContent = e.data;
  if (e.source === cadres[1].contentWindow) document.querySelector('#paysage').textContent = e.data;
});
</script></html>`);
console.log(new URL('index.html', dossier).href);
console.log('Page générée pour une vérification manuelle dans Safari : rien n’a été vérifié automatiquement.');
