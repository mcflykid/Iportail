import { boutonTelecommande, monterAppareilMultimedia } from '/app/socle.js';

export function monter(noeud, w, format) {
  noeud.classList.add('widget-appletv');
  monterAppareilMultimedia(noeud, format, { nom: w.label || 'Apple TV',
    chemin: '/admin/api/prive/service/appletv', creerTelecommande: () => boutonTelecommande('appletv', { compact: true }) });
}
