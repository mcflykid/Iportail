// Icônes, couleurs et dessin des dossiers de Fichiers (séparés de fichiers.js pour garder chaque fichier lisible).
import { svg, el } from '/app/dom.js';
import { imageIconeApp } from '/app/icones-apps.js';

export const dessin = (chemins) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'fi-ico' }, chemins.map((d) => svg('path', { d })));
export const ICO = {
  retour: ['M15 5l-7 7 7 7'], avance: ['M9 5l7 7-7 7'],
  lateral: ['M3 5h18v14H3z', 'M10 5v14'],
  recherche: ['M16 16l5 5', 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0z'],
  recents: ['M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z', 'M12 7v5l4 2'],
  dossierPlus: ['M3 7h7l2 2h9v11H3z', 'M12 11v6M9 14h6'],
  icones: ['M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
  liste: ['M4 6h.1M8 6h12M4 12h.1M8 12h12M4 18h.1M8 18h12'],
  colonnes: ['M3 5h18v14H3z', 'M9 5v14M15 5v14'],
  coche: ['M5 12l4 4L19 6'], fermer: ['M6 6l12 12M18 6L6 18'],
  copie: ['M8 8h12v13H8z', 'M16 5V3H4v14'],
  info: ['M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z', 'M12 11v6M12 7h.01'],
  crayon: ['M4 20l5-1L20 8l-4-4L5 15z', 'M13 7l4 4'],
  favori: ['M12 3l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z'],
  dossier: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  fichier: ['M7 3h7l5 5v13H7z', 'M14 3v5h5'],
  image: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 3-3 4 4', 'M9 9.5h.01'],
  plus: ['M12 5v14M5 12h14'], envoi: ['M12 16V4', 'M7 9l5-5 5 5', 'M5 20h14'],
  haut: ['M12 19V5', 'M6 11l6-6 6 6'], plus3: ['M5 12h.01M12 12h.01M19 12h.01'],
  lien: ['M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1', 'M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1'],
  corbeille: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6M14 11v6'], fichierPlus: ['M7 3h7l5 5v13H7z', 'M14 3v5h5', 'M12 12v6M9 15h6'],
};
// Apparence des dossiers (couleur + symbole), comme dans l'app Fichiers d'iPadOS 26. Les listes sont celles du serveur.
export const COULEURS = [
  ['bleu', 'Bleu', 'c-bleu'], ['rouge', 'Rouge', 'c-rouge'], ['orange', 'Orange', 'c-orange'], ['jaune', 'Jaune', 'c-jaune'],
  ['vert', 'Vert', 'c-vert'], ['violet', 'Violet', 'c-violet'], ['rose', 'Rose', 'c-rose'], ['gris', 'Gris', 'c-gris'],
];
export const GLYPHES = {
  etoile: ['M12 4l2.4 5 5.4.7-4 3.8 1 5.4L12 16.3 7.2 19l1-5.4-4-3.8 5.4-.7z'], coeur: ['M12 20s-7-4.4-7-10a4 4 0 017-2.5A4 4 0 0119 10c0 5.6-7 10-7 10z'],
  musique: ['M9 18V6l10-2v12', 'M9 18a2 2 0 11-4 0 2 2 0 014 0z', 'M19 16a2 2 0 11-4 0 2 2 0 014 0z'], film: ['M4 6h16v12H4z', 'M8 6v12', 'M16 6v12'],
  photo: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 3-3 4 4'], document: ['M7 3h7l5 5v13H7z', 'M14 3v5h5'], maison: ['M4 11l8-7 8 7', 'M6 10v9h12v-9'],
  jeu: ['M6 9h12a3 3 0 013 3v3a2 2 0 01-3.5 1.3L16 15H8l-1.5 1.3A2 2 0 013 15v-3a3 3 0 013-3z', 'M8 12h3', 'M9.5 10.5v3'],
  telechargement: ['M12 5v10', 'M8 11l4 4 4-4', 'M5 19h14'], outil: ['M14 6a4 4 0 00-5 5l-6 6 2 2 6-6a4 4 0 005-5l-2.5 2.5-2-2z'],
};
export const NOMS_ICONES = [['aucune', 'Aucun'], ['etoile', 'Étoile'], ['coeur', 'Cœur'], ['musique', 'Musique'], ['film', 'Film'], ['photo', 'Photo'], ['document', 'Document'], ['maison', 'Maison'], ['jeu', 'Jeu'], ['telechargement', 'Téléchargement'], ['outil', 'Outil']];
export function dessinDossier(style) {
  const { couleur = 'bleu', icone = 'aucune' } = style ?? {};
  const [id, , classe] = COULEURS.find(([c]) => c === couleur) ?? COULEURS[0];
  const repli = svg('svg', { viewBox: '0 0 24 24', class: 'fi-dossier ' + classe },
    svg('path', { d: ICO.dossier[0], class: 'fi-dossier-fond' }));
  const glyphe = Object.hasOwn(GLYPHES, icone) ? svg('svg', { viewBox: '0 0 24 24', class: 'fi-dossier-symbole' },
    svg('g', { class: 'fi-glyphe' }, GLYPHES[icone].map((d) => svg('path', { d })))) : null;
  const tuile = el('span', { classe: 'fi-ico fi-dossier-tuile', 'aria-hidden': 'true' }, repli);
  const image = imageIconeApp('/assets/icons-v2/dossiers/' + id + '.svg', {
    classe: 'fi-dossier-image', onload: () => tuile.classList.add('fi-dossier-charge'),
    onerror: () => tuile.classList.remove('fi-dossier-charge'),
  });
  tuile.append(image, ...(glyphe ? [glyphe] : []));
  return tuile;
}
