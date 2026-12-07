import { el } from './dom.js';

const OPTIONS_SYSTEME = [
  ['animations', '(prefers-reduced-motion: reduce)'],
  ['contraste', '(prefers-contrast: more)'],
  ['transparenceReduite', '(prefers-reduced-transparency: reduce)'],
];
const CLE = 'nexus-accessibilite';
let locaux;

function choixLocaux() {
  if (!locaux) {
    try { locaux = JSON.parse(localStorage.getItem(CLE)) || {}; }
    catch { locaux = {}; }
    if (typeof locaux !== 'object' || Array.isArray(locaux)) locaux = {};
  }
  return locaux;
}

export function memoriserAccessibilite(cle, valeur) {
  choixLocaux()[cle] = valeur;
  try { localStorage.setItem(CLE, JSON.stringify(locaux)); }
  catch { /* le choix reste disponible dans cet onglet */ }
}

// Raccourcis à une touche (N, C… sur l'accueil) : actifs par défaut, coupables sur cet appareil (WCAG 2.1.4).
// Clé commune avec l'app Notifications.
export function raccourcisTouche() { return choixLocaux().raccourcisTouche !== false; }

export function optionAccessibilite(a, cle) {
  const local = choixLocaux()[cle];
  const explicite = a.choixVisiteur?.[cle] ?? local;
  if (cle === 'etiquettesIO' || typeof explicite === 'boolean') return explicite === true;
  if (a[cle] === true) return true;
  const systeme = OPTIONS_SYSTEME.find(([nom]) => nom === cle)?.[1];
  return Boolean(systeme && typeof matchMedia === 'function' && matchMedia(systeme).matches);
}

const PALIERS = [
  [70, 'Minuscule', 44, 32],
  [78, 'Compact', 46, 35],
  [85, 'Très petit', 49, 38],
  [92, 'Petit', 50, 40],
  [100, 'Standard', 52, 44],
  [115, 'Grand', 54, 48],
  [140, 'Accessibilité', 63, 68],
];

export const libelleTailleTexte = (valeur = 100) =>
  PALIERS.find(([v]) => v === valeur)?.[1] ?? valeur + ' %';

export function mesuresTexte(valeur = 100) {
  const taille = Number.isInteger(valeur) && valeur >= 70 && valeur <= 140 ? valeur : 100;
  const haut = PALIERS.findIndex(([v]) => v >= taille);
  const [v, , ligne, recherche] = PALIERS[haut];
  if (v === taille) return { taille, ligne, recherche };
  const [bas, , ligneBasse, rechercheBasse] = PALIERS[haut - 1];
  const part = (taille - bas) / (v - bas);
  return { taille, ligne: ligneBasse + part * (ligne - ligneBasse),
    recherche: rechercheBasse + part * (recherche - rechercheBasse) };
}

export function controleTailleTexte(valeur, changer) {
  // Comme sur iPadOS : un seul curseur « A … A » (de 70 % à 140 %), avec le nom du palier le plus proche ; plus de menu déroulant.
  const curseur = el('input', { type: 'range', min: PALIERS[0][0], max: PALIERS.at(-1)[0], step: 1, value: valeur ?? 100, 'aria-label': 'Taille du texte' });
  const mesure = el('output', { classe: 'taille-texte-valeur', 'aria-hidden': 'true' });
  const nomProche = (v) => PALIERS.reduce((meilleur, p) => (Math.abs(p[0] - v) < Math.abs(meilleur[0] - v) ? p : meilleur))[1];
  function synchroniser(v) {
    mesure.textContent = nomProche(v) + ' · ' + v + ' %';
    curseur.value = String(v);
    curseur.setAttribute('aria-valuetext', nomProche(v) + ', ' + v + ' %');
    const min = Number(curseur.min), max = Number(curseur.max);
    curseur.style.setProperty('--taille-texte-progression', String((v - min) / (max - min)));
  }
  const appliquer = (v) => { synchroniser(v); changer(v); };
  curseur.addEventListener('input', () => appliquer(Number(curseur.value)));
  synchroniser(mesuresTexte(valeur).taille);
  return el('div', { classe: 'taille-texte-controles' },
    mesure,
    el('div', { classe: 'taille-texte-rangee' }, el('span', { classe: 'taille-texte-petit', 'aria-hidden': 'true', texte: 'A' }), curseur,
      el('span', { classe: 'taille-texte-grand', 'aria-hidden': 'true', texte: 'A' })));
}

// « Zoom de l’écran » : échelle globale de l’interface, propre à chaque appareil (comme sur iPadOS, ce n’est pas un réglage partagé).
export const PALIERS_ZOOM = [['espace', 'Plus d’espace', 0.9], ['standard', 'Standard', 1], ['agrandi', 'Agrandi', 1.15]];
export function zoomEcran() {
  const choix = choixLocaux().zoomEcran;
  return PALIERS_ZOOM.some(([id]) => id === choix) ? choix : 'standard';
}
// Format de référence 1280 × 800 (décision du propriétaire, 25 novembre 2026) : en paysage, sous cette taille la page entière est
// réduite d'un même facteur (la grille reste 12 × 6), jusqu'au passage en portrait. Au-dessus, rien ne grossit (du vide sur les côtés).
export const REFERENCE = Object.freeze({ largeur: 1280, hauteur: 800 });
export function echelleReference(largeur, hauteur) {
  if (hauteur > largeur) return 1;   // portrait : mise en page propre (8 ou 4 colonnes), pas de réduction
  return Math.round(Math.min(1, largeur / REFERENCE.largeur, hauteur / REFERENCE.hauteur) * 1000) / 1000;
}
let zoomApplique = 'standard', echelleAppliquee = 1;
// Portrait étroit (téléphone, tablette debout) : toute la page est réduite d'un même facteur pour que la grille tienne dans la hauteur,
// sans défilement vertical (décision du propriétaire, 25 novembre 2026). Plancher à 0,5 pour rester lisible.
// Plancher relevé de 0,5 à 0,75 (choix du propriétaire, 26/11/2026) : en dessous, le texte devenait illisible ; une page plus
// longue défile verticalement, comme sur un iPhone, au lieu de tout réduire.
export const PLANCHER_PORTRAIT = 0.75;
let echellePortrait = 1;
export function definirEchellePortrait(facteur) {
  const f = Math.round(Math.max(PLANCHER_PORTRAIT, Math.min(1, facteur)) * 1000) / 1000;
  if (Math.abs(f - echellePortrait) < 0.02) return false;
  echellePortrait = f;
  appliquerZoomEcran();
  return true;
}
export const lireEchellePortrait = () => echellePortrait;
export function appliquerZoomEcran() {
  const id = zoomEcran(), palier = PALIERS_ZOOM.find(([nom]) => nom === id)[2];
  const reference = typeof innerWidth === 'number' ? echelleReference(innerWidth, innerHeight) : 1;   // sans fenêtre (tests Node) : pas de réduction
  const zoom = Math.round(palier * reference * echellePortrait * 1000) / 1000;
  document.documentElement.style.setProperty('zoom', String(zoom));
  // Taille réelle d'une cible tactile (44 pt) malgré la réduction de la page : les Réglages s'en servent pour ne pas passer sous 44 pt.
  document.documentElement.style.setProperty('--zoom-page', String(zoom));
  if (id !== zoomApplique || reference * echellePortrait !== echelleAppliquee) {
    zoomApplique = id;
    echelleAppliquee = reference * echellePortrait;
    dispatchEvent(new Event('resize'));   // la grille d’accueil se recalcule avec la nouvelle surface disponible
  }
}
if (typeof addEventListener === 'function') {   // absent dans les tests Node
  addEventListener('resize', () => { if (echelleReference(innerWidth, innerHeight) * echellePortrait !== echelleAppliquee) appliquerZoomEcran(); });
}

let appliquerSysteme;
export function appliquerAccessibilite(a = {}) {
  if (!appliquerSysteme) {
    const medias = OPTIONS_SYSTEME.map(([, requete]) => matchMedia(requete));
    let preferences;
    const actualiser = () => {
      document.body.classList.toggle('reduire-animations', optionAccessibilite(preferences, 'animations'));
      document.body.classList.toggle('contraste', optionAccessibilite(preferences, 'contraste'));
      // Le réglage « Réduire la transparence » du système (Mac, iPad) est suivi aussi, comme sur iOS (26/11/2026).
      document.body.classList.toggle('transparence-reduite', optionAccessibilite(preferences, 'transparenceReduite')
        || matchMedia('(prefers-reduced-transparency: reduce)').matches);
    };
    for (const media of medias) media.addEventListener('change', actualiser);
    appliquerSysteme = (choix) => { preferences = choix; actualiser(); };
  }
  appliquerSysteme(a);
  appliquerZoomEcran();
  document.body.classList.toggle('gras', a.gras === true);
  document.body.classList.toggle('etiquettes-io', optionAccessibilite(a, 'etiquettesIO'));
  const { taille, ligne, recherche } = mesuresTexte(a.tailleTexte);
  document.body.classList.toggle('texte-accessibilite', taille === 140);
  const style = document.documentElement.style;
  const echelle = taille / 100;
  style.setProperty('--echelle-texte', String(echelle));
  style.setProperty('--ligne-reglages', ligne / (16 * echelle) + 'rem');
  style.setProperty('--recherche-reglages', recherche / (16 * echelle) + 'rem');
}
