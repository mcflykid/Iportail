// Modalité d'entrée : souris/toucher ou clavier.
// Pourquoi : le portail donne souvent le focus par programme (titre d'une fenêtre, bouton de filtre, retour après un
// rafraîchissement). Selon le navigateur, l'anneau de focus (:focus-visible) s'affiche alors même quand on utilise
// le toucher ou la souris : des cadres de sélection apparaissent « tout seuls ». On note donc la dernière façon
// d'agir sur <html data-entree="pointeur|clavier"> ; la feuille de style masque les anneaux en mode « pointeur »
// (sauf dans les champs de saisie). Dès qu'une touche de navigation est utilisée, les anneaux reviennent :
// l'accessibilité au clavier est conservée. Voir docs/DECISIONS.md (25 novembre 2026).
const racine = document.documentElement;
const TOUCHES_NAVIGATION = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ']);

function regler(valeur) { if (racine.dataset.entree !== valeur) racine.dataset.entree = valeur; }

export function installerModaliteEntree() {
  if (racine.dataset.entree) return;
  regler('pointeur');   // à l'ouverture, rien n'est encadré tant qu'on n'a pas touché au clavier
  addEventListener('pointerdown', () => regler('pointeur'), true);
  addEventListener('touchstart', () => regler('pointeur'), { capture: true, passive: true });
  addEventListener('keydown', (e) => {
    // Échap ferme souvent une vue ouverte au toucher ou à la souris. Il conserve la modalité d’origine.
    if (!e.isTrusted || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key !== 'Tab' && e.target?.closest?.('textarea, [contenteditable], input:not([type]), input:is([type=text],[type=search],[type=password],[type=email],[type=url],[type=tel],[type=number])')) return;
    if (TOUCHES_NAVIGATION.has(e.key)) regler('clavier');
  }, true);
}
