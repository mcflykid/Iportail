import { svg, monterAppareilMultimedia } from '/app/socle.js';

const profilConsole = {
  marque: 'playstation', nomScore: 'Niveau', trophees: true, titreRealisations: 'Trophées récents',
  distinctions: [['Platine', 'Platine'], ['Or', 'Or'], ['Argent', 'Argent'], ['Bronze', 'Bronze']],
};

export function monter(noeud, w, format) {
  const logo = svg('svg', { class: 'console-logo', viewBox: '0 0 52 24', 'aria-hidden': 'true' },
    svg('g', { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      svg('path', { d: 'M8 7l5 9H3z M29 8h8v8h-8z M43 8l7 8m0-8-7 8' }),
      svg('circle', { cx: 21, cy: 12, r: 4 })));
  monterAppareilMultimedia(noeud, format, { nom: w.label || 'PlayStation', logo,
    chemin: '/admin/api/prive/service/playstation', profilConsole });
}
