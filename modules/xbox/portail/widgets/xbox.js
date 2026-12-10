import { svg, monterAppareilMultimedia } from '/app/socle.js';

const profilConsole = {
  marque: 'xbox', nomScore: 'Gamerscore', trophees: false, titreRealisations: 'Réalisations récentes',
  distinctions: [['Amis', 'Amis'], ['Abonnés', 'Abonnés'], ['Abonnem.', 'Abonnements']],
};

export function monter(noeud, w, format) {
  const logo = svg('svg', { class: 'console-logo', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('circle', { cx: 12, cy: 12, r: 10, fill: 'currentColor' }),
    svg('path', { d: 'M5 6c4-1 8 2 14 12M19 6c-4-1-8 2-14 12', fill: 'none', stroke: 'var(--console-fond)', 'stroke-width': 2.3 }));
  monterAppareilMultimedia(noeud, format, { nom: w.label || 'Xbox', logo,
    chemin: '/admin/api/prive/service/xbox', profilConsole });
}
