import { cleRecherche } from './bibliotheque.js';

const CLE_RECENTES = 'nexus-recherches-recentes';
const NB_RECENTES = 8;

// Une nouvelle page ne peut pas prouver que le compte précédent est toujours le même.
let privees = [];
export function viderRecherchesPrivees() {
  privees = [];
  // L'ancien historique commun à tous les comptes ne doit jamais être repris.
  try { localStorage.removeItem(CLE_RECENTES + '-privees'); } catch { /* Stockage facultatif. */ }
}

export function lireRecentes(sessionPrivee) {
  if (sessionPrivee) return privees.slice();
  try {
    const liste = JSON.parse(localStorage.getItem(CLE_RECENTES) ?? '[]');
    return Array.isArray(liste) ? liste.filter((v) => typeof v === 'string' && v.length <= 100).slice(0, NB_RECENTES) : [];
  } catch { return []; }
}
export function memoriser(requete, sessionPrivee) {
  const texte = requete.trim().slice(0, 100);
  if (!texte) return;
  const liste = [texte, ...lireRecentes(sessionPrivee).filter((v) => cleRecherche(v) !== cleRecherche(texte))].slice(0, NB_RECENTES);
  if (sessionPrivee) { privees = liste; return; }
  try { localStorage.setItem(CLE_RECENTES, JSON.stringify(liste)); } catch { /* Stockage facultatif. */ }
}
