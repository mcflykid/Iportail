import { imageSiDisponible } from './images.js';
// Socle de visualisation des widgets (choix du propriétaire, 1er décembre 2026 : planche d’idées 1 à 9).
// Petits composants en SVG et CSS, sans bibliothèque. Règles communes :
// - une seule teinte pour les grandeurs (l’accent), du gris pour le contexte, les couleurs d’état réservées aux états ;
// - un état porte toujours une forme (✓ ! ×) ET un mot : la couleur ne suffit jamais (vert et rouge se confondent pour les daltoniens) ;
// - chaque figure a un nom accessible ou un tableau caché ; les noms sont insérés comme texte (jamais de balisage) ;
// - les entrées sont bornées (ratios entre 0 et 1, valeurs finies, valeurs manquantes à null) ;
// - couleurs et textes viennent des jetons (style.css, .viz-*), clair et sombre compris.
// Le socle dessine aussi le cadre, les états et les gabarits des widgets d’app (étude, § 5.3) : l’app fournit les données.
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
function traces(valeurs, largeur, hauteur, min, max, dates, pas) {
  const n = valeurs.length, duree = dates ? dates.at(-1) - dates[0] : 0;
  const x = duree > 0
    ? (i) => ((dates[i] - dates[0]) * largeur) / duree
    : (i) => (n > 1 ? (i * largeur) / (n - 1) : largeur / 2);
  const y = (v) => hauteur - 2 - ((v - min) / (max - min || 1)) * (hauteur - 4);
  const morceaux = [];
  let courant = [];
  valeurs.forEach((v, i) => {
    const manque = dates && pas && i > 0 && Math.floor(dates[i] / pas) - Math.floor(dates[i - 1] / pas) > 1;
    if (courant.length && (manque || !nombre(v))) { morceaux.push(courant); courant = []; }
    if (nombre(v)) courant.push(`${x(i).toFixed(1)} ${y(v).toFixed(1)}`);
  });
  if (courant.length) morceaux.push(courant);
  const dernier = valeurs.findLastIndex(nombre);
  return { morceaux, point: dernier >= 0 ? [x(dernier), y(valeurs[dernier])] : null };
}

// Idée 1 : mini-courbe (24 h) dans la teinte d’accent, repère sur la valeur actuelle. Nom : valeur actuelle, minimum, maximum.
export function miniCourbe(valeurs, { libelle = '', unite = '', hauteur = 40, largeur = 300, min, max, formater, dates, pas } = {}) {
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
  const { morceaux, point } = traces(points, largeur, hauteur, bas, haut, dates?.slice(-points.length), pas);
  for (const m of morceaux) {
    if (m.length === 1) {
      // Un relevé isolé ne forme aucun trait. Le dernier a déjà son propre repère.
      if (m !== morceaux.at(-1)) {
        const [cx, cy] = m[0].split(' ');
        figure.append(svg('circle', { class: 'viz-point', 'data-isole': Boolean(pas), cx, cy, r: 2.5 }));
      }
      continue;
    }
    figure.append(svg('path', { class: 'viz-aire', d: `M${m[0].split(' ')[0]} ${hauteur} L${m.join(' L')} L${m.at(-1).split(' ')[0]} ${hauteur} Z` }));
    figure.append(svg('path', { class: 'viz-trait', d: 'M' + m.join(' L') }));
  }
  if (point) figure.append(svg('circle', { class: 'viz-point', 'data-isole': Boolean(pas) && morceaux.at(-1).length === 1,
    cx: point[0], cy: point[1], r: 3.5 }));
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

// Idée 7 : état = forme + mot + couleur. Niveaux : ok, attention, critique, neutre.
export function etat(niveau, mot) {
  const [forme, cle] = NIVEAUX[niveau] ?? NIVEAUX.neutre;
  return el('span', { classe: 'viz-etat', 'data-niveau': cle }, el('i', { classe: 'viz-forme', 'aria-hidden': 'true', texte: forme }), el('span', { texte: String(mot ?? '') }));
}

// ---------- Cadre, états et gabarits des widgets (docs/etude/architecture-modules.md, § 5.3 ; fiche #883) ----------
// Une app ne redessine pas ces éléments : elle les reçoit par /app/socle.js et y range ses données.

// Cadre : la carte de verre commune à tous les widgets. L’app y ajoute sa classe, puis son en-tête et son contenu.
export const cadreWidget = (classe, ...contenu) => el('article', { classe: 'carte verre-reflet ' + classe }, ...contenu);
// Icône monochrome du titre, à partir de tracés 24 × 24.
export const iconeWidget = (traces) => svg('svg', { viewBox: '0 0 24 24', class: 'ctr-icone ctr-icone-defaut', 'aria-hidden': 'true' },
  traces.map((d) => svg('path', { d })));
// Titre : icône puis libellé, et à la suite ce que l’en-tête porte en plus (onglets, boutons).
export const enteteWidget = (icone, libelle, ...suite) => el('header', {}, el('h3', {}, icone, ...[libelle].flat()), ...suite);

// États : chargement, sans données, erreur (avec « Réessayer » si l’app sait relancer la lecture) ; « ok » n’affiche
// que le texte donné.
export const TEXTES_ETATS = Object.freeze({ chargement: 'Chargement…', vide: 'Aucune donnée', erreur: 'Indisponible pour le moment' });
export function montrerEtat(noeud, cas, { texte, reessayer } = {}) {
  const message = texte ?? TEXTES_ETATS[cas] ?? '';
  noeud.textContent = message;
  noeud.hidden = !message;
  if (cas === 'erreur' && typeof reessayer === 'function') {
    noeud.append(' ', el('button', { type: 'button', classe: 'widget-reessayer', texte: 'Réessayer', onclick: reessayer }));
  }
  return noeud;
}
export const etatWidget = (classe, cas = 'chargement', options) => montrerEtat(el('p', { classe, role: 'status' }), cas, options);

// Gabarit liste : lignes d’attente pendant le chargement (taille réservée, cachées aux lecteurs d’écran), puis une ligne par
// élément, ou une seule ligne « vide » quand il n’y en a aucun.
export function attendreListe(liste, nombre, ligne) {
  liste.setAttribute('aria-busy', 'true');
  for (let i = 0; i < nombre; i += 1) liste.append(ligne(i));
  return liste;
}
export function remplirListe(liste, elements, ligne, { vide = TEXTES_ETATS.vide, classeVide } = {}) {
  liste.replaceChildren(...(elements.length ? elements.map(ligne) : [el('li', { classe: classeVide, texte: vide })]));
  liste.removeAttribute('aria-busy');
  return liste;
}

// Gabarit grille d’affiches : jaquette (ou initiale sur une teinte tirée du titre) et légende.
const teinte = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
export function affiche(e, cheminImage = '/api/image/') {
  if (e.imageId) return el('img', { classe: 'affiche', src: cheminImage + e.imageId, alt: '', loading: 'lazy', decoding: 'async' });
  const p = el('div', { classe: 'affiche vide', 'aria-hidden': 'true' }, el('span', { texte: [...e.titre][0] || '?' }));
  p.style.setProperty('--t', teinte(e.titre));
  return p;
}
export function afficheClassement({ imageId }, cheminImage) {
  const repli = () => el('span', { classe: 'affiche', 'aria-hidden': 'true' });
  return (imageId && imageSiDisponible(cheminImage + imageId, { classe: 'affiche', loading: 'lazy' }, {
    auEchec: image => image.replaceWith(repli()), memoriserEchec: false,
  })) || repli();
}
export const figureAffiche = (e, { cheminImage, sousTitre = true } = {}) => el('figure', {}, affiche(e, cheminImage),
  el('figcaption', {}, el('strong', { texte: e.titre, title: e.titre }),
    !sousTitre || !e.sousTitre ? null : el('span', { texte: e.sousTitre, title: e.sousTitre })));
