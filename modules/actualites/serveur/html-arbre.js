// Lecture tolérante d’une page HTML non fiable, côté serveur, pour l’article complet (#872).
// Aucun nœud n’est jamais rendu tel quel : l’extraction n’en tire que du texte et des adresses d’images.
// Tout se fait par indexOf et par expressions ancrées : le temps reste linéaire, même sur une page piégée
// (milliers de « < », guillemet jamais fermé, imbrication démesurée).
import { decoderHtml } from './xml.js';

const VIDES = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
// Contenu ignoré jusqu’à la balise fermante : code, médias, champs, en-tête du document.
const IGNORES = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'svg', 'math', 'textarea', 'title',
  'select', 'object', 'canvas', 'video', 'audio', 'head']);
// Une balise de bloc ferme un paragraphe resté ouvert, comme dans un navigateur.
const BLOCS = new Set(['p', 'div', 'section', 'article', 'main', 'ul', 'ol', 'li', 'table', 'blockquote', 'pre', 'figure',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'footer', 'nav', 'aside', 'form', 'hr', 'dl']);
// Seuls ces attributs servent à l’extraction ; les autres (événements, styles inline sauf masquage) sont jetés.
const ATTRIBUTS = new Set(['class', 'id', 'role', 'itemprop', 'hidden', 'aria-hidden', 'style', 'src', 'srcset', 'data-src',
  'data-lazy-src', 'data-original', 'data-srcset', 'width', 'height', 'href']);
const MAX_NOEUDS = 200_000;
const MAX_PROFONDEUR = 400;
const NOM = /[a-zA-Z][a-zA-Z0-9-]{0,40}/y;
const ATTRIBUT = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function lireAttributs(brut) {
  const attrs = Object.create(null);
  if (brut.length > 8192) brut = brut.slice(0, 8192);
  for (const [, nom, d, s, nu] of brut.matchAll(ATTRIBUT)) {
    const cle = nom.toLowerCase();
    if (ATTRIBUTS.has(cle) && !(cle in attrs)) attrs[cle] = decoderHtml(d ?? s ?? nu ?? '').slice(0, 4096);
  }
  return attrs;
}

// Fin d’une balise : le premier « > » hors guillemets. Un guillemet jamais fermé consomme la fin du texte.
function finBalise(html, i) {
  let guillemet = null;
  for (; i < html.length; i++) {
    const c = html[i];
    if (guillemet) { if (c === guillemet) guillemet = null; }
    else if (c === '"' || c === "'") guillemet = c;
    else if (c === '>') return i;
  }
  return -1;
}

export function analyserHtml(html) {
  const racine = { nom: '#racine', attrs: Object.create(null), enfants: [] };
  if (typeof html !== 'string' || !html) return racine;
  const bas = html.toLowerCase();
  const pile = [racine];
  let i = 0, noeuds = 0;
  const texte = (brut) => {
    if (!/\S/.test(brut)) { if (brut) pile.at(-1).enfants.push(' '); return; }
    pile.at(-1).enfants.push(decoderHtml(brut));
  };
  while (i < html.length && noeuds < MAX_NOEUDS) {
    noeuds++;
    const chevron = html.indexOf('<', i);
    if (chevron < 0) { texte(html.slice(i)); break; }
    if (chevron > i) texte(html.slice(i, chevron));
    if (html.startsWith('<!--', chevron)) {
      const f = html.indexOf('-->', chevron + 4);
      i = f < 0 ? html.length : f + 3;
      continue;
    }
    if (html[chevron + 1] === '!' || html[chevron + 1] === '?') {
      const f = html.indexOf('>', chevron);
      i = f < 0 ? html.length : f + 1;
      continue;
    }
    const fermante = html[chevron + 1] === '/';
    NOM.lastIndex = chevron + 1 + Number(fermante);
    const m = NOM.exec(html);
    if (!m) { texte('<'); i = chevron + 1; continue; }
    const fin = finBalise(html, NOM.lastIndex);
    if (fin < 0) break;
    const nom = m[0].toLowerCase();
    i = fin + 1;
    if (fermante) {
      // On remonte au plus quarante niveaux : une fermante orpheline est ignorée.
      for (let n = pile.length - 1; n > 0 && n >= pile.length - 40; n--) {
        if (pile[n].nom === nom) { pile.length = n; break; }
      }
      continue;
    }
    if (IGNORES.has(nom)) {
      const f = bas.indexOf('</' + nom, i);
      i = f < 0 ? html.length : f;
      continue;
    }
    if (BLOCS.has(nom) && pile.at(-1).nom === 'p') pile.pop();
    if (nom === 'li' && pile.at(-1).nom === 'li') pile.pop();
    const parent = pile.at(-1);
    const noeud = { nom, attrs: lireAttributs(html.slice(NOM.lastIndex, fin)), enfants: [], parent };
    parent.enfants.push(noeud);
    if (VIDES.has(nom) || html[fin - 1] === '/') continue;
    // Au-delà de la profondeur maximale, le nouvel élément devient le frère du plus profond.
    if (pile.length > MAX_PROFONDEUR) {
      pile.pop();
      parent.enfants.pop();
      noeud.parent = pile.at(-1);
      noeud.parent.enfants.push(noeud);
    }
    pile.push(noeud);
  }
  return racine;
}

// Parcours en profondeur sans récursion, utile sur un arbre de 400 niveaux.
export function* elements(noeud) {
  const pile = [noeud];
  while (pile.length) {
    const n = pile.pop();
    if (typeof n === 'string') continue;
    yield n;
    for (let k = n.enfants.length - 1; k >= 0; k--) pile.push(n.enfants[k]);
  }
}
