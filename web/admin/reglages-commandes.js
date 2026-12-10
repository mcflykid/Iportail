import { peindreApercuFond } from '/app/affichage.js';
import { el, svg } from '/app/dom.js';
import { groupesAlphabetiques } from './reglages-modele.js';

function listeAlphabetique(entrees, nom, rendre) {
  const index = el('nav', { classe: 'ios-index', 'aria-label': 'Index alphabétique' });
  const titres = new Map();
  const groupes = groupesAlphabetiques(entrees, nom, { chiffresFin: true }).map(([lettre, elements]) => {
    const titre = el('h3', { classe: 'ios-lettre', id: 'ios-apps-lettre-' + (lettre === '#' ? 'autres' : lettre), tabindex: '-1', texte: lettre });
    titres.set(lettre, titre);
    return el('section', { classe: 'ios-lettre-section' }, titre, el('div', { classe: 'ios-liste' }, elements.map(rendre)));
  });
  for (const lettre of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#') {
    const titre = titres.get(lettre);
    index.append(titre ? el('button', { type: 'button', texte: lettre, 'aria-controls': titre.id,
      'aria-label': lettre === '#' ? 'Chiffres et autres caractères' : `Lettre ${lettre}`, onclick: () => {
      titre.focus({ preventScroll: true }); titre.scrollIntoView({ block: 'start' });
    } }) : el('span', { 'aria-hidden': 'true', texte: lettre }));
  }
  return el('div', { classe: 'ios-alphabetique' }, el('div', { classe: 'ios-lettres' }, groupes), index);
}

const ETATS_SOURCES = { ok: 'Répond', demo: 'Démonstration', inconnu: 'Inconnu', indisponible: 'Indisponible', 'hors-ligne': 'Hors ligne' };
const ETATS_DOCKER = { running: 'En marche', exited: 'Arrêté', dead: 'Arrêté', created: 'Arrêté',
  paused: 'En pause', restarting: 'Redémarrage', removing: 'Retrait en cours' };
const ETATS_ACCES = { coffre: 'Défini', absent: 'Non défini', serveur: 'Fourni par le serveur' };
function pastilleEtat(etat, docker = false) {
  const libelles = docker ? ETATS_DOCKER : ETATS_SOURCES;
  const libelle = Object.hasOwn(libelles, etat) ? libelles[etat] : 'État inconnu';
  return el('span', { classe: 'ios-etat', 'data-etat': etat, texte: libelle });
}

function apercuFond(r, classe, premierPlan) {
  const couche = el('div', { classe: 'ios-apercu-fond' });
  peindreApercuFond(couche, r.fond, { sombre: classe === 'ios-mode-sombre' });
  const fond = classe === 'ios-verre-apercu'
    ? el('div', { classe: 'ios-apercu-refraction' }, couche)
    : couche;
  return el('div', { classe: 'ios-echantillon ' + classe, 'aria-hidden': 'true' }, fond, premierPlan);
}

// Une borne du curseur : un texte ou un petit dessin (nœud SVG).
const borne = (b) => (typeof b === 'string' ? el('span', { 'aria-hidden': 'true', texte: b }) : el('span', { 'aria-hidden': 'true', classe: 'ios-borne-dessin' }, b));
// Petit dock dessiné : n icônes de côté c dans une barre arrondie (sert aux deux bouts du curseur « Taille du dock »).
const dessinDock = (n, c) => {
  const largeur = n * c + (n + 1) * 2, haut = c + 6;
  return svg('svg', { viewBox: `0 0 ${largeur} ${haut}`, width: largeur, height: haut, 'aria-hidden': 'true' },
    [svg('rect', { x: 0, y: 0, width: largeur, height: haut, rx: Math.min(6, haut / 2.4), fill: 'currentColor', opacity: '.22' }),
      ...Array.from({ length: n }, (_, i) => svg('rect', { x: 2 + i * (c + 2), y: 3, width: c, height: c, rx: c * 0.28, fill: 'currentColor', opacity: '.85' }))]);
};
function curseur(titre, min, max, valeur, bornes, modifier, format = (v) => v + ' %') {
  const controle = el('input', { type: 'range', classe: 'ios-curseur', min, max, value: valeur, 'aria-label': titre, 'aria-valuetext': format(valeur) });
  const affiche = el('output', { texte: format(valeur), 'aria-hidden': 'true' });
  controle.addEventListener('input', () => {
    const v = Number(controle.value);
    affiche.value = format(v); controle.setAttribute('aria-valuetext', format(v)); modifier(v);
  });
  return el('div', { classe: 'ios-reglage-curseur' }, el('span', { texte: titre }), affiche,
    el('div', { classe: 'ios-rail' }, borne(bornes[0]), controle, borne(bornes[1])));
}

function choixVisuels(nom, options, valeur, changer, apparence = false) {
  const classe = 'ios-choix-visuels' + (apparence ? ' ios-choix-apparence' : '');
  return el('fieldset', { classe }, el('legend', { classe: 'ios-visuellement-cache', texte: nom }),
    ...options.map(([id, texte, image]) => {
      const input = el('input', { type: 'radio', name: nom, value: id, checked: id === valeur });
      input.addEventListener('change', () => changer(id));
      const libelle = el('span', { texte });
      return el('label', { classe: 'ios-choix-visuel' }, image, ...(apparence ? [libelle, input] : [input, libelle]));
    }));
}


// Tracés Tabler (licence MIT) pour les icônes colorées de la liste.
const TRACES = {
  grille: ['M4 4h6v6h-6z', 'M14 4h6v6h-6z', 'M4 14h6v6h-6z', 'M14 14h6v6h-6z'],
  photo: ['M15 8h.01', 'M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12z', 'M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5', 'M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3'],
  pages: ['M7 7m0 2.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z', 'M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1'],
  dock: ['M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z', 'M4 15h16'],
  cadenas: ['M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6z', 'M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0', 'M8 11v-4a4 4 0 1 1 8 0v4'],
  oeil: ['M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0', 'M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6'],
  roue: ['M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z', 'M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0'],
  acces: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M10 16.5l2 -3l2 3m-2 -3v-2l3 -1m-6 0l3 1', 'M12 7.5l0 .01'],
  contraste: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 3v18', 'M12 9l4.65 -4.65', 'M12 14.3l7.37 -7.37'],
  cloche: ['M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6', 'M9 17v1a3 3 0 0 0 6 0v-1'],
  plus: ['M12 5l0 14', 'M5 12l14 0'],
  loupe: ['M10 10m-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M21 21l-6 -6'],
  activite: ['M3 12h4l3-8l4 16l3-8h4'],
  info: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 11v5', 'M12 8h.01'],
  langue: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M3 12h18', 'M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0 -18'],
  reseau: ['M9 3h6v5H9z M12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z'],
  routeur: ['M3 15h18v5H3z M6 15V7m12 8V7M7 17.5h.1m3 0h.1'],
  wifi: ['M3 8a14 14 0 0 1 18 0M6 12a9 9 0 0 1 12 0M9 16a4 4 0 0 1 6 0m-3 4h.01'],
  ordinateur: ['M3 4h18v12H3z M8 21h8m-4-5v5'],
  telephone: ['M7 2h10v20H7z M11 19h2'],
  tablette: ['M4 3h16v18H4z M11 18h2'],
  montre: ['M7 7h10v10H7z M10 7V3h4v4m-4 10v4h4v-4m-2-10v3l2 1'],
  manette: ['M7 7h10c3 0 4 4 4 8s-3 4-5 0H8c-2 4-5 4-5 0s1-8 4-8zm0 2v5m-2-2h4m7-2h.1m2 3h.1'],
  imprimante: ['M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7zM6 11h.1'],
  nas: ['M4 3h16v18H4z M4 12h16M7 8h.1m3 0h.1M7 16h.1m3 0h.1'],
  lampe: ['M9 17h6m-5 4h4M9 15c0-2-3-2-3-6a6 6 0 1 1 12 0c0 4-3 4-3 6'],
  camera: ['M3 6h13v12H3z M16 10l5-3v10l-5-3'],
  'appareil-reseau': ['M5 5h14v14H5z M9 9h6v6H9zM3 9h2m-2 6h2m14-6h2m-2 6h2'],
  redemarrer: ['M3 12a9 9 0 1 1 2.6 6.4', 'M3 4v8h8'],
  liste: ['M9 6h11M9 12h11M9 18h11', 'M4 6h.01M4 12h.01M4 18h.01'],
};
const pictogramme = (nom, couleur) => el('span', { classe: 'ios-pict', style: null, 'data-c': couleur },
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, TRACES[nom].map((d) => svg('path', { d }))));

export { listeAlphabetique, ETATS_ACCES, pastilleEtat, apercuFond, dessinDock, curseur, choixVisuels, pictogramme };
