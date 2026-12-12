import { monterAppareilMultimedia } from '/app/socle.js';

const profilConsole = {
  marque: 'xbox', nomScore: 'Gamerscore', trophees: false, titreRealisations: 'Réalisations récentes',
  distinctions: [['Amis', 'Amis'], ['Abonnés', 'Abonnés'], ['Abonnem.', 'Abonnements']],
};

export function monter(noeud, w, format) {
  monterAppareilMultimedia(noeud, format, { nom: w.label || 'Xbox',
    chemin: '/admin/api/prive/service/xbox', profilConsole });
}
