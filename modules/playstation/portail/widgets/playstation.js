import { monterAppareilMultimedia } from '/app/socle.js';

const profilConsole = {
  marque: 'playstation', nomScore: 'Niveau', trophees: true, titreRealisations: 'Trophées récents',
  distinctions: [['Platine', 'Platine'], ['Or', 'Or'], ['Argent', 'Argent'], ['Bronze', 'Bronze']],
};

export function monter(noeud, w, format) {
  monterAppareilMultimedia(noeud, format, { nom: w.label || 'PlayStation',
    chemin: '/admin/api/prive/service/playstation', profilConsole });
}
