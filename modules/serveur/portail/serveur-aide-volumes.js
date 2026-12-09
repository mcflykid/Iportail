import { el } from '/app/dom.js';
import { AIDE_VOLUMES } from './serveur-modele.js';

// État vide de la carte Stockage : ce qu’il faut ajouter au compose, avec un exemple et la raison, pour un débutant.
// Tout est rendu par nœuds texte (aucune donnée du serveur n’entre ici).
export function aideVolumes(aide = AIDE_VOLUMES) {
  return el('div', { classe: 'srv-aide', role: 'group', 'aria-label': 'Comment mesurer l’espace d’un volume' },
    el('p', { classe: 'srv-aide-titre', texte: aide.titre }),
    el('ol', {}, aide.etapes.map((texte) => el('li', { texte }))),
    el('pre', {}, el('code', { texte: aide.exemple })),
    el('p', { classe: 'srv-aide-pourquoi' }, el('strong', { texte: aide.pourquoi[0] }), ' ', aide.pourquoi[1]),
    el('a', { href: aide.guide, target: '_blank', rel: 'noopener noreferrer', texte: 'Voir le guide pas à pas',
      'aria-label': 'Voir le guide pas à pas pour mesurer un volume (nouvel onglet)' }));
}
