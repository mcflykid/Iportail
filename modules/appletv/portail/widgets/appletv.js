import { boutonTelecommande, el, monterAppareilMultimedia } from '/app/socle.js';

export function monter(noeud, w, format) {
  const logo = el('img', { classe: 'ctr-icone', src: '/assets/icons-v2/appletv.svg', alt: '', draggable: 'false' });
  noeud.classList.add('widget-appletv');
  monterAppareilMultimedia(noeud, format, { nom: w.label || 'Apple TV', logo,
    chemin: '/admin/api/prive/service/appletv', creerTelecommande: () => boutonTelecommande('appletv', { compact: true }) });
}
