// Socle de visualisation des widgets (choix du propriétaire, 1er décembre 2026 : planche d’idées 1 à 9).
// Petits composants en SVG et CSS, sans bibliothèque. Règles communes :
// - une seule teinte pour les grandeurs (l’accent), du gris pour le contexte, les couleurs d’état réservées aux états ;
// - un état porte toujours une forme (✓ ! ×) ET un mot : la couleur ne suffit jamais (vert et rouge se confondent pour les daltoniens) ;
// - chaque figure a un nom accessible ou un tableau caché ; les noms sont insérés comme texte (jamais de balisage) ;
// - les entrées sont bornées (ratios entre 0 et 1, valeurs finies, valeurs manquantes à null) ;
// - couleurs et textes viennent des jetons (style.css, .viz-*), clair et sombre compris.
import { el, svg } from './dom.js';

const nombre = (v) => typeof v === 'number' && Number.isFinite(v);
const liste = (v) => (Array.isArray(v) ? v : []);
// Mot du niveau, dit aussi aux lecteurs d’écran (la couleur ne suffit jamais).
const MOTS_NIVEAU = { attention: 'à surveiller', critique: 'critique' };
const borner = (v, min, max) => Math.min(max, Math.max(min, v));
const fr = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const valeurTexte = (v, unite) => (nombre(v) ? fr.format(v) + (unite ? ' ' + unite : '') : '—');
const NIVEAUX = { ok: ['✓', 'ok'], attention: ['!', 'attention'], critique: ['×', 'critique'], neutre: ['•', 'neutre'] };

// Niveau d’un ratio selon des seuils facultatifs { attention, critique } (de 0 à 1). Par défaut, plus c’est haut, plus c’est grave
// (occupation d’un volume) ; avec sens: 'bas', plus c’est bas, plus c’est grave (encre restante d’une cartouche).
export function niveauRatio(ratio, seuils = {}) {
  const atteint = (seuil) => nombre(seuil) && (seuils.sens === 'bas' ? ratio <= seuil : ratio >= seuil);
  if (atteint(seuils.critique)) return 'critique';
  if (atteint(seuils.attention)) return 'attention';
  return 'normal';
}

// Tracés d’une série : une valeur manquante (null) coupe la courbe plutôt que de relier deux points éloignés.
function traces(valeurs, largeur, hauteur, min, max) {
  const n = valeurs.length, x = (i) => (n > 1 ? (i * largeur) / (n - 1) : largeur / 2);
  const y = (v) => hauteur - 2 - ((v - min) / (max - min || 1)) * (hauteur - 4);
  const morceaux = [];
  let courant = [];
  valeurs.forEach((v, i) => {
    if (nombre(v)) courant.push(`${x(i).toFixed(1)} ${y(v).toFixed(1)}`);
    else if (courant.length) { morceaux.push(courant); courant = []; }
  });
  if (courant.length) morceaux.push(courant);
  const dernier = valeurs.findLastIndex(nombre);
  return { morceaux, point: dernier >= 0 ? [x(dernier), y(valeurs[dernier])] : null };
}

// Idée 1 : mini-courbe (24 h) dans la teinte d’accent, repère sur la valeur actuelle. Nom : valeur actuelle, minimum, maximum.
export function miniCourbe(valeurs, { libelle = '', unite = '', hauteur = 40, largeur = 300, min, max, formater } = {}) {
  // formater(valeur, unite) : le format des widgets (octets par seconde, etc.) ; sinon un nombre français et l’unité.
  const texte = (v) => (formater && nombre(v) ? formater(v, unite) : valeurTexte(v, unite));
  const points = liste(valeurs).slice(-2000).map((v) => (nombre(v) ? v : null));
  const connues = points.filter(nombre);
  const bas = nombre(min) ? min : Math.min(...connues), haut = nombre(max) ? max : Math.max(...connues);
  const actuelle = connues.at(-1);
  // Une série qui finit par un trou n’a pas de valeur « actuelle » : on annonce la dernière valeur connue.
  const qualificatif = nombre(points.at(-1)) ? '' : 'dernière valeur connue ';
  const nom = connues.length
    ? `${libelle} : ${qualificatif}${texte(actuelle)}, minimum ${texte(Math.min(...connues))}, maximum ${texte(Math.max(...connues))}`
    : `${libelle} : aucune donnée`;
  const figure = svg('svg', { class: 'viz-courbe', viewBox: `0 0 ${largeur} ${hauteur}`, role: 'img', 'aria-label': nom });
  if (!connues.length) return figure;
  // Échelle verticale exposée : deux courbes comparées doivent partager le même minimum et le même maximum.
  figure.dataset.min = String(bas); figure.dataset.max = String(haut);
  const { morceaux, point } = traces(points, largeur, hauteur, bas, haut);
  for (const m of morceaux) {
    if (m.length === 1) {
      // Un relevé isolé ne forme aucun trait. Le dernier a déjà son propre repère.
      if (m !== morceaux.at(-1)) {
        const [cx, cy] = m[0].split(' ');
        figure.append(svg('circle', { class: 'viz-point', cx, cy, r: 2.5 }));
      }
      continue;
    }
    figure.append(svg('path', { class: 'viz-aire', d: `M${m[0].split(' ')[0]} ${hauteur} L${m.join(' L')} L${m.at(-1).split(' ')[0]} ${hauteur} Z` }));
    figure.append(svg('path', { class: 'viz-trait', d: 'M' + m.join(' L') }));
  }
  if (point) figure.append(svg('circle', { class: 'viz-point', cx: point[0], cy: point[1], r: 3.5 }));
  return figure;
}

// Idée 1 : le chiffre d’abord. Libellé facultatif au-dessus (12 px), valeur en grand (34 px), à l’échelle du texte du portail.
// court : libellé visible quand la place manque (une flèche au petit format) ; le libellé complet reste dit aux lecteurs d’écran.
export function chiffreHeros(valeur, libelle = '', { court } = {}) {
  const etiquette = !libelle ? null : court
    ? el('span', { classe: 'viz-heros-libelle', title: String(libelle) }, el('span', { 'aria-hidden': 'true', texte: String(court) }),
      el('span', { classe: 'sr-only', texte: String(libelle) }))
    : el('span', { classe: 'viz-heros-libelle', texte: String(libelle) });
  return el('div', { classe: 'viz-heros' }, etiquette,
    el('b', { classe: 'viz-heros-valeur', texte: String(valeur ?? '—') }));
}

// Idée 2 : barre de capacité (un ratio) sur une piste de la même teinte ; au-delà d’un seuil, la couleur d’état.
export function barreCapacite(ratio, { libelle = '', texte = '', seuils = {} } = {}) {
  const r = nombre(ratio) ? borner(ratio, 0, 1) : 0;
  const niveau = niveauRatio(r, seuils);
  const remplissage = el('span', { classe: 'viz-remplissage' });
  remplissage.style.inlineSize = Math.round(r * 100) + '%';
  return el('div', { classe: 'viz-capacite', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(r * 100),
    'aria-label': [[libelle, texte].filter(Boolean).join(' : '), MOTS_NIVEAU[niveau]].filter(Boolean).join(', '), 'data-niveau': niveau }, remplissage);
}

// Idée 3 : liste de barres alignées (nom, barre, chiffre) ; chaque ligne garde son niveau (et une forme si elle dépasse un seuil).
export function listeBarres(lignes, { seuils = {} } = {}) {
  const ul = el('ul', { classe: 'viz-liste' });
  for (const { nom, ratio, texte } of liste(lignes).slice(0, 48)) {
    const r = nombre(ratio) ? borner(ratio, 0, 1) : 0, niveau = niveauRatio(r, seuils);
    const etiquette = niveau === 'normal' ? el('span', { classe: 'viz-nom', texte: String(nom ?? '') })
      : el('span', { classe: 'viz-nom' }, el('span', { classe: 'viz-forme', 'aria-hidden': 'true', texte: NIVEAUX[niveau][0] }), String(nom ?? ''));
    ul.append(el('li', { classe: 'viz-ligne', 'data-niveau': niveau }, etiquette,
      barreCapacite(r, { libelle: String(nom ?? ''), texte: texte ?? '', seuils }), el('span', { classe: 'viz-texte', texte: texte ?? '' })));
  }
  return ul;
}

// Idée 6 : barre segmentée fine (un tout en 2 à 4 parts), 2 px entre les parts ; montants dans le nom accessible (et à côté, dans le widget).
export function barreSegmentee(parts, { unite = '', libelle = '' } = {}) {
  // 4 parts au plus : chacune garde une teinte distincte et contrastée (3:1) ; au-delà, regrouper en « Autres » avant l’appel.
  const valides = liste(parts).filter((p) => nombre(p?.valeur) && p.valeur > 0).slice(0, 4);
  const total = valides.reduce((t, p) => t + p.valeur, 0);
  const nom = valides.map((p) => `${p.nom} ${valeurTexte(p.valeur, unite)} (${Math.round((p.valeur / total) * 100)} %)`).join(', ');
  const barre = el('div', { classe: 'viz-segmentee', role: 'img', 'aria-label': [libelle, nom].filter(Boolean).join(' : ') || 'Aucune donnée' });
  valides.forEach((p, i) => {
    const segment = el('span', { classe: 'viz-segment', 'data-rang': i });
    segment.style.flexGrow = String(p.valeur);
    barre.append(segment);
  });
  return barre;
}

// Idée 7 : état = forme + mot + couleur. Niveaux : ok, attention, critique, neutre.
export function etat(niveau, mot) {
  const [forme, cle] = NIVEAUX[niveau] ?? NIVEAUX.neutre;
  return el('span', { classe: 'viz-etat', 'data-niveau': cle }, el('i', { classe: 'viz-forme', 'aria-hidden': 'true', texte: forme }), el('span', { texte: String(mot ?? '') }));
}

// Idée 8 : petits multiples, une mini-courbe par élément, TOUTES à la même échelle (minimum et maximum communs).
export function petitsMultiples(series, { unite = '', min, max } = {}) {
  const elements = liste(series).slice(0, 24);
  const toutes = elements.flatMap((s) => liste(s?.valeurs)).filter(nombre);
  const bas = nombre(min) ? min : Math.min(0, ...toutes), haut = nombre(max) ? max : Math.max(1, ...toutes);
  return el('ul', { classe: 'viz-multiples' }, elements.map((s) => {
    const connues = liste(s?.valeurs).filter(nombre);
    return el('li', { classe: 'viz-multiple' }, el('span', { classe: 'viz-nom', texte: String(s.nom ?? '') }),
      miniCourbe(liste(s?.valeurs), { libelle: String(s.nom ?? ''), unite, hauteur: 22, largeur: 200, min: bas, max: haut }),
      el('span', { classe: 'viz-texte', texte: valeurTexte(connues.at(-1), unite) }));
  }));
}

// Idée 5 : carte de chaleur (lignes × colonnes), une seule teinte de plus en plus soutenue ; cases vides marquées ; tableau caché.
export function carteChaleur({ colonnes = [], lignes = [] } = {}, { unite = '', libelle = '', max } = {}) {
  const cols = liste(colonnes).slice(0, 48), rangs = liste(lignes).slice(0, 31);
  const toutes = rangs.flatMap((l) => liste(l?.valeurs).slice(0, cols.length)).filter(nombre);
  const haut = nombre(max) ? max : Math.max(1, ...toutes);
  const c = 10, e = 2, gauche = 40;
  const figure = svg('svg', { class: 'viz-chaleur', viewBox: `0 0 ${gauche + cols.length * (c + e)} ${rangs.length * (c + e)}`, 'aria-hidden': 'true' });
  rangs.forEach((l, j) => {
    figure.append(svg('text', { x: 0, y: j * (c + e) + c - 1, class: 'viz-chaleur-nom', texte: String(l?.nom ?? '') }));
    cols.forEach((_, i) => {
      const v = liste(l?.valeurs)[i];
      const cellule = svg('rect', { x: gauche + i * (c + e), y: j * (c + e), width: c, height: c, rx: 2 });
      if (nombre(v)) cellule.style.setProperty('--intensite', (0.12 + 0.88 * borner(v / haut, 0, 1)).toFixed(2));
      else cellule.setAttribute('data-vide', '');
      figure.append(cellule);
    });
  });
  const table = el('table', { classe: 'viz-chaleur-table sr-only' }, el('caption', { texte: libelle }),
    el('tr', {}, el('th', { texte: '' }), cols.map((col) => el('th', { texte: String(col) }))),
    rangs.map((l) => el('tr', {}, el('th', { texte: String(l?.nom ?? '') }), cols.map((_, i) => el('td', { texte: valeurTexte(liste(l?.valeurs)[i], unite) })))));
  return el('figure', { classe: 'viz-chaleur-figure' }, figure, table);
}

// Idée 9 : tableau dense (une ligne par événement), chiffres alignés, filets fins ; 50 lignes au plus.
export function tableauDense(entetes, lignes, { legende = '' } = {}) {
  return el('table', { classe: 'viz-tableau' }, legende ? el('caption', { classe: 'sr-only', texte: legende }) : null,
    el('thead', {}, el('tr', {}, liste(entetes).map((t) => el('th', { scope: 'col', texte: String(t) })))),
    el('tbody', {}, liste(lignes).slice(0, 50).map((ligne) => el('tr', {}, liste(ligne).map((cellule) =>
      cellule instanceof Node ? el('td', {}, cellule) : el('td', { texte: String(cellule ?? '') }))))));
}
