// Jeux, trophées et succès des consoles (#877, #844) : projection sûre vers le navigateur et petit cache des fiches.
// Rien ici ne parle au réseau : les lecteurs PlayStation et Xbox fournissent les réponses déjà lues.
import { dateConsole, entierConsole, listeConsole, pourcentageConsole } from './appareils-riches.js';

export const MAX_JEUX = 48;
export const MAX_REALISATIONS = 12;
const MAX_TROPHEES_JEU = 150;
// Identifiant de jeu envoyé au navigateur pour ouvrir sa fiche : identifiant de catalogue public, jamais une URL.
export const CLE_JEU = /^(?:NPWR\d{5}_\d{2}|\d{1,10})$/;
const PLATEFORMES = new Set(['PS5', 'PS4', 'PS3', 'PS Vita', 'PC', 'Xbox Series', 'Xbox One', 'Xbox 360', 'Mobile']);
const PLATEFORMES_PS = { PS5: 'PS5', PS4: 'PS4', PS3: 'PS3', PSVITA: 'PS Vita', PSPC: 'PC' };
const METAUX = { platinum: 'platine', gold: 'or', silver: 'argent', bronze: 'bronze' };
const NOMS_METAUX = ['platine', 'or', 'argent', 'bronze'];

export const metalPlayStation = (type) => Object.hasOwn(METAUX, type) ? METAUX[type] : null;
// Rareté en pour cent, à un chiffre après la virgule : Sony la donne en texte (« 12.5 »), Xbox en nombre.
export function rarete(valeur) {
  const n = typeof valeur === 'string' && /^\d{1,3}(?:\.\d{1,4})?$/.test(valeur) ? Number(valeur) : valeur;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 10) / 10 : null;
}
// Compteurs par métal fournis par Sony ({ bronze, silver, gold, platinum }).
export function metaux(objet) {
  if (!objet || typeof objet !== 'object') return null;
  const valeurs = Object.entries(METAUX).map(([cle, nom]) => [nom, entierConsole(objet[cle])]);
  return valeurs.every(([, v]) => v !== null) ? Object.fromEntries(valeurs) : null;
}
export function plateformePlayStation(texte) {
  const premiere = typeof texte === 'string' ? texte.split(',')[0].trim() : '';
  return Object.hasOwn(PLATEFORMES_PS, premiere) ? PLATEFORMES_PS[premiere] : null;
}
export function plateformeXbox(appareils) {
  const liste = listeConsole(appareils);
  if (liste.includes('XboxSeries')) return 'Xbox Series';
  if (liste.includes('XboxOne')) return 'Xbox One';
  if (liste.includes('Xbox360')) return 'Xbox 360';
  return liste.includes('PC') || liste.includes('Win32') ? 'PC' : null;
}

const compteurs = (objet) => objet && typeof objet === 'object' && NOMS_METAUX.every((cle) => entierConsole(objet[cle]) !== null)
  ? Object.fromEntries(NOMS_METAUX.map((cle) => [cle, objet[cle]])) : null;

// Projection d’un jeu ou d’une réalisation : seuls des textes nettoyés, des nombres, des dates et des identifiants opaques.
function elementConsole(element, texte, type) {
  const titre = texte(element?.titre);
  if (!titre) return null;
  const nombres = ['minutes', 'score', 'total', 'succes', 'succesTotal'].map((cle) => [cle, entierConsole(element[cle])]);
  const sortie = { titre, ...Object.fromEntries(nombres.filter(([, v]) => v !== null)) };
  const progression = pourcentageConsole(element.progression);
  if (progression !== null) sortie.progression = progression;
  const date = dateConsole(element.date);
  if (date) sortie.date = date;
  if (typeof element.imageId === 'string' && /^[a-f0-9]{24}$/.test(element.imageId)) sortie.imageId = element.imageId;
  if (type === 'jeu') {
    if (typeof element.cle === 'string' && CLE_JEU.test(element.cle)) sortie.cle = element.cle;
    if (PLATEFORMES.has(element.plateforme)) sortie.plateforme = element.plateforme;
    if (element.duCatalogue === true) sortie.duCatalogue = true;
    for (const cle of ['obtenus', 'definis']) { const c = compteurs(element[cle]); if (c) sortie[cle] = c; }
  } else {
    if (NOMS_METAUX.includes(element.metal)) sortie.metal = element.metal;
    const jeu = texte(element.jeu);
    if (jeu) sortie.jeu = jeu;
    const r = rarete(element.rarete);
    if (r !== null) sortie.rarete = r;
  }
  return sortie;
}

export function elementsConsole(libelle, elements, texte) {
  const type = libelle === 'Jeux récents' ? 'jeu' : libelle === 'Réalisations récentes' ? 'fait' : null;
  if (!type) return [];
  return elements.slice(0, type === 'jeu' ? MAX_JEUX : MAX_REALISATIONS).flatMap((e) => elementConsole(e, texte, type) ?? []);
}

// Fiche d’un jeu : trophées ou succès obtenus d’abord (du plus récent), puis les autres du plus courant au plus rare.
export function trierFiche(elements) {
  return elements.slice(0, MAX_TROPHEES_JEU).sort((a, b) => Number(b.obtenu) - Number(a.obtenu)
    || (b.date ?? '').localeCompare(a.date ?? '') || (b.rarete ?? -1) - (a.rarete ?? -1));
}

// Fiches à la demande : 12 jeux au plus, 10 minutes ; un échec n’est pas retenté avant une minute.
export function creerCacheFiches(horloge = Date.now, { duree = 10 * 60_000, echec = 60_000, max = 12 } = {}) {
  const fiches = new Map();
  return function obtenir(cle, charger) {
    const maintenant = horloge();
    const presente = fiches.get(cle);
    if (presente && presente.fin > maintenant) {
      fiches.delete(cle); fiches.set(cle, presente);
      return presente.promesse;
    }
    const entree = { fin: maintenant + duree };
    entree.promesse = Promise.resolve().then(charger).catch((erreur) => {
      entree.fin = Math.min(entree.fin, horloge() + echec);
      throw erreur;
    });
    fiches.delete(cle);
    fiches.set(cle, entree);
    while (fiches.size > max) fiches.delete(fiches.keys().next().value);
    return entree.promesse;
  };
}

// Nom comparable entre la liste des jeux et la liste des trophées (marques ™ ® et ponctuation ignorées).
export const nomComparable = (nom) => typeof nom === 'string'
  ? nom.replace(/[\u2122\u00ae\u00a9]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() : '';
export { dateConsole, entierConsole, listeConsole, pourcentageConsole };
