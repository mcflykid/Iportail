import { el, svg } from '/app/socle.js';
import { nombre } from './cartes-suivi.js';

const HEURE = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const CADRE = { gauche: 42, droite: 388, haut: 12, bas: 115 };

function trace(points, colonne, x, y, consigne) {
  let precedente = null;
  const segments = [];
  const isoles = [];
  for (const [index, point] of points.entries()) {
    const [seconde] = point;
    const valeur = point[colonne];
    if (!Number.isFinite(valeur)) {
      precedente = null;
      continue;
    }
    const cx = x(seconde), cy = y(valeur);
    const debut = precedente === null || seconde - precedente > 60;
    segments.push((debut ? 'M' : 'L') + cx + ',' + cy);
    const suivante = points[index + 1];
    if (debut && (!Number.isFinite(suivante?.[colonne]) || suivante[0] - seconde > 60)) {
      isoles.push(svg('circle', { cx, cy, r: 3, class: 'atelier3d-point-thermique', 'data-consigne': consigne }));
    }
    precedente = seconde;
  }
  return [svg('path', { d: segments.join(' '), class: 'atelier3d-trace-thermique', 'data-consigne': consigne,
    'data-serie': consigne ? 'consigne' : 'mesure' }), ...isoles];
}

function courbe(nom, points, mesure, consigne) {
  const valeurs = points.flatMap(point => [point[mesure], point[consigne]]).filter(Number.isFinite);
  if (!valeurs.length) return null;
  const premier = points[0][0];
  const dernier = points.at(-1)[0];
  const amplitude = Math.max(60, dernier - premier);
  const minimum = 10 * Math.floor(Math.min(...valeurs) / 10);
  const maximum = Math.max(minimum + 10, 10 * Math.ceil(Math.max(...valeurs) / 10));
  const { gauche, droite, haut, bas } = CADRE;
  const x = t => Math.round(gauche + (t - premier) * (droite - gauche) / amplitude);
  const y = v => Math.round(bas - (v - minimum) * (bas - haut) / (maximum - minimum));
  const graduations = [minimum, maximum].flatMap(valeur => [
    svg('line', { x1: gauche, x2: droite, y1: y(valeur), y2: y(valeur), class: 'atelier3d-axe-thermique' }),
    svg('text', { x: 0, y: y(valeur), dy: '.35em', texte: valeur + '°' }),
  ]);
  const courbes = [trace(points, consigne, x, y, 'oui'), trace(points, mesure, x, y, null)];
  const mesures = points.filter(point => Number.isFinite(point[mesure]));
  const dernierReleve = mesures.at(-1);
  const resume = dernierReleve
    ? nom + ', dernier relevé à ' + HEURE.format(dernierReleve[0] * 1000) + ', ' + dernierReleve[mesure] + ' °C'
    : nom + ', consigne seule';
  return el('figure', {}, el('figcaption', { texte: nom }),
    svg('svg', { viewBox: '0 0 400 148', role: 'img', 'aria-label': resume },
      graduations, ...courbes,
      svg('text', { x: gauche, y: 138, texte: HEURE.format(premier * 1000) }),
      dernier !== premier && svg('text', { x: droite, y: 138, 'text-anchor': 'end', texte: HEURE.format(dernier * 1000) })));
}

function valeursReleve([seconde, buse, plateau, cibleBuse, ciblePlateau]) {
  const temperature = (nom, valeur, cible) => el('div', {}, el('dt', { texte: nom }),
    el('dd', { texte: Number.isFinite(valeur) ? nombre(valeur, ' °C') : 'mesure inconnue' },
      Number.isFinite(cible) ? ' · consigne ' + nombre(cible, ' °C') : null));
  const instant = new Date(seconde * 1000);
  return [
    el('p', { role: 'status' }, 'Un seul relevé reçu à ',
      el('time', { datetime: instant.toISOString(), texte: HEURE.format(instant) }),
      '. Les courbes apparaîtront au suivant.'),
    el('dl', { classe: 'atelier3d-chaleur' }, temperature('Buse', buse, cibleBuse),
      temperature('Plateau', plateau, ciblePlateau)),
  ];
}

export function carteThermique(releves = [], archive = false) {
  if (!Array.isArray(releves) || !releves.length) return null;
  const contenu = releves.length < 2
    ? valeursReleve(releves[0])
    : [el('p', { texte: 'Mesure en trait plein. Consigne en pointillés. Les points isolés signalent des relevés espacés.' }),
      el('div', { classe: 'atelier3d-courbes-thermiques' }, [courbe('Buse', releves, 1, 3), courbe('Plateau', releves, 2, 4)])];
  return el('section', { classe: 'atelier3d-carte atelier3d-thermique', 'aria-labelledby': 'atelier3d-thermique' },
    el('h2', { id: 'atelier3d-thermique', texte: 'Courbes de température' }),
    el('p', { texte: archive ? 'Derniers relevés avant interruption' : 'Relevés des deux dernières heures' }),
    ...contenu);
}
