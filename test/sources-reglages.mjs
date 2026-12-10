// Les contrôles de source suivent les rubriques issues du découpage de Réglages.
import { readFileSync } from 'node:fs';

const lire = nom => readFileSync(new URL('../web/admin/' + nom, import.meta.url), 'utf8');
const assembler = noms => noms.map(lire).join('\n');

export const sourceEditeur = () => assembler(['editeur.js', 'editeur-formats.js', 'editeur-placement.js',
  'editeur-glisser.js', 'editeur-widgets.js', 'editeur-galerie.js', 'editeur-fond.js', 'editeur-pages.js']);
export const sourceFenetre = () => assembler(['fenetre-reglages.js', 'reglages-commandes.js', 'reglages-general.js',
  'reglages-acces-services.js', 'reglages-activite.js', 'reglages-affichage.js']);
export const styleFenetre = () => lire('fenetre-reglages.css').replace(/^@import "\.\/([^"]+)";$/gm, (_, nom) => lire(nom));
