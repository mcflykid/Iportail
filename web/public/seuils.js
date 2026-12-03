// Seuils partagés de l’interface. Les feuilles CSS recopient la même valeur dans leurs
// requêtes @container (elles ne lisent pas les variables) : voir --seuil-compact dans jetons.css.

// Largeur utile (px CSS) à partir de laquelle une fenêtre passe de « barre latérale + détail »
// à un volet à la fois, comme une app iPad en espace réduit.
export const SEUIL_COMPACT = 760;

export const estCompact = (largeur) => largeur <= SEUIL_COMPACT;
