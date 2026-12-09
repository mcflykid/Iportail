// Extraction du texte principal d’une page d’article (#872).
// Démarche inspirée de FreshRSS (AGPL-3.0) pour le réglage par flux et le repli sur le contenu du flux, et des
// heuristiques publiées de Readability (Mozilla, Apache-2.0) pour le choix du bloc principal : poids des classes,
// densité de liens, score des paragraphes. Aucune ligne n’est recopiée ; crédits dans docs/credits-interface.md.
// Sortie : une liste de blocs { p } (paragraphe), { h } (intertitre) ou { img } (adresse HTTPS publique).
import { analyserHtml, elements } from './html-arbre.js';
import { adresseImg } from './formats.js';

const MAX_TEXTE = 30_000;
const MAX_IMAGES = 12;
const MAX_BLOCS = 400;
const TEXTE_MIN = 250;
// Seuil retenu par l’issue : un flux dont la plupart des articles dépassent 1 500 caractères est complet.
const LONGUEUR_COMPLETE = 1500;

// Toujours retirés : partages, commentaires, recommandations, publicités nommées.
const INTRUS = /comment|share|partag|social|related|similaire|recommand|newsletter|outbrain|taboola|advert|sponsor|cookie|breadcrumb|ariane|popup|modal|paywall|promo/i;
// Retirés seulement sans indice de contenu (mots entiers, séparés par espace, tiret ou souligné).
const SUSPECTS = /(?:^|[\s_-])(?:ads?|pub|publicite|banner|banniere|sidebar|widget|meta|footer|foot|nav|menu|tags?|author|auteur|byline|signature|print|rss|subscribe|abonnement|masthead)(?:[\s_-]|$)/i;
const CONTENU = /article|body|content|contenu|entry|main|post|story|text|chapo|corps|recit/i;
const RETIRES = new Set(['nav', 'header', 'footer', 'aside', 'button', 'dialog', 'menu', 'input', 'label']);
const STRUCTURE = new Set(['html', 'body', 'article', 'main', '#racine']);
const PARAGRAPHES = new Set(['p', 'pre', 'td', 'blockquote', 'dd', 'li']);
const COUPURES = new Set(['p', 'div', 'section', 'article', 'main', 'li', 'blockquote', 'pre', 'figcaption', 'dd', 'dt', 'tr',
  'table', 'ul', 'ol', 'figure', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dl', 'header', 'footer']);

const signature = (n) => (n.attrs.class ?? '') + ' ' + (n.attrs.id ?? '');
const masque = (n) => 'hidden' in n.attrs || n.attrs['aria-hidden'] === 'true' ||
  /display\s*:\s*none|visibility\s*:\s*hidden/i.test(n.attrs.style ?? '');

function poidsClasse(n) {
  const s = signature(n);
  return (CONTENU.test(s) ? 25 : 0) - (INTRUS.test(s) || SUSPECTS.test(s) ? 25 : 0);
}

// Texte d’un sous-arbre et part de ce texte placée dans des liens.
function mesurer(noeud) {
  let texte = 0, liens = 0;
  const pile = [[noeud, false]];
  while (pile.length) {
    const [n, lien] = pile.pop();
    if (typeof n === 'string') { texte += n.length; if (lien) liens += n.length; continue; }
    if (masque(n) || RETIRES.has(n.nom)) continue;
    for (const e of n.enfants) pile.push([e, lien || n.nom === 'a']);
  }
  return { texte, liens, densite: texte ? liens / texte : 0 };
}

function texteDe(n) {
  let s = '';
  const pile = [n];
  while (pile.length && s.length < 4000) {
    const e = pile.pop();
    if (typeof e === 'string') s += e;
    else for (let k = e.enfants.length - 1; k >= 0; k--) pile.push(e.enfants[k]);
  }
  return s;
}

// Bloc principal : d’abord les balises qui le désignent, sinon le parent des paragraphes les mieux notés.
function choisirBloc(racine) {
  const tous = [...elements(racine)];
  const utile = (n) => { const m = mesurer(n); return m.texte * (1 - m.densite); };
  const meilleur = (liste) => liste.map((n) => [n, utile(n)]).toSorted((a, b) => b[1] - a[1])[0];
  const designe = meilleur(tous.filter((n) => /\barticleBody\b/.test(n.attrs.itemprop ?? '')))
    ?? meilleur(tous.filter((n) => n.nom === 'article' || n.nom === 'main' || n.attrs.role === 'main'));
  if (designe && designe[1] >= TEXTE_MIN * 2) return designe[0];
  const scores = new Map();
  for (const p of tous) {
    if (!PARAGRAPHES.has(p.nom) || !p.parent) continue;
    const texte = texteDe(p).replace(/\s+/g, ' ').trim();
    if (texte.length < 25) continue;
    const points = 1 + texte.split(',').length - 1 + Math.min(Math.floor(texte.length / 100), 3);
    for (const [ancetre, part] of [[p.parent, 1], [p.parent.parent, 0.5]]) {
      if (!ancetre || ancetre.nom === '#racine') continue;
      if (!scores.has(ancetre)) scores.set(ancetre, poidsClasse(ancetre) + (ancetre.nom === 'div' ? 5 : 0));
      scores.set(ancetre, scores.get(ancetre) + points * part);
    }
  }
  let choisi = null, record = -Infinity;
  for (const [n, score] of scores) {
    const final = score * (1 - mesurer(n).densite);
    if (final > record) { record = final; choisi = n; }
  }
  return choisi ?? designe?.[0] ?? null;
}

function aRetirer(n) {
  if (RETIRES.has(n.nom) || masque(n)) return true;
  if (STRUCTURE.has(n.nom) || /\barticleBody\b/.test(n.attrs.itemprop ?? '')) return false;
  const s = signature(n);
  return INTRUS.test(s) || (SUSPECTS.test(s) && !CONTENU.test(s));
}

// Transforme le bloc choisi en paragraphes, intertitres et images, en retirant ce qui n’est pas l’article.
function convertir(bloc, base) {
  const blocs = [];
  let tampon = '', liens = 0, total = 0, images = 0;
  const vues = new Set();
  function vider() {
    const texte = tampon.replace(/\s+/g, ' ').trim();
    // Un paragraphe presque entièrement fait de liens (« Lire aussi… ») n’appartient pas au récit.
    // Le total compte aussi la ligne vide qui sépare deux blocs.
    if (texte && liens / texte.length < 0.7 && total + 2 < MAX_TEXTE && blocs.length < MAX_BLOCS) {
      const p = texte.slice(0, MAX_TEXTE - total - 2);
      if (blocs.at(-1)?.p !== p) { blocs.push({ p }); total += p.length + 2; }
    }
    tampon = '';
    liens = 0;
  }
  const pile = [[bloc, false]];
  while (pile.length) {
    const [n, lien] = pile.pop();
    if (n === null) { vider(); continue; }
    if (typeof n === 'string') { tampon += n; if (lien) liens += n.length; continue; }
    if (n !== bloc && aRetirer(n)) continue;
    if (n.nom === 'img') {
      const url = adresseImg(n.attrs, base);
      if (url?.startsWith('https://') && images < MAX_IMAGES && !vues.has(url) && blocs.length < MAX_BLOCS) {
        vider();
        blocs.push({ img: url });
        vues.add(url);
        images++;
      }
      continue;
    }
    if (/^h[1-6]$/.test(n.nom)) {
      vider();
      const h = texteDe(n).replace(/\s+/g, ' ').trim().slice(0, 300);
      if (h && n.nom !== 'h1' && total + h.length + 2 <= MAX_TEXTE && blocs.length < MAX_BLOCS) { blocs.push({ h }); total += h.length + 2; }
      continue;
    }
    const coupe = COUPURES.has(n.nom);
    if (coupe) { vider(); pile.push([null]); }
    if (n.nom === 'li') tampon += '• ';
    for (let k = n.enfants.length - 1; k >= 0; k--) pile.push([n.enfants[k], lien || n.nom === 'a']);
  }
  vider();
  return blocs;
}

export function extraireArticle(html, base) {
  const racine = analyserHtml(html);
  const bloc = choisirBloc(racine);
  if (!bloc) return null;
  const blocs = convertir(bloc, base);
  const texte = blocs.reduce((n, b) => n + (b.p?.length ?? 0), 0);
  return texte >= TEXTE_MIN && blocs.some((b) => b.p?.length >= 80) ? blocs : null;
}

export const texteDesBlocs = (blocs) => (blocs ?? []).filter((b) => b.p || b.h).map((b) => b.p ?? b.h).join('\n\n');

// Relit les blocs enregistrés avec l’article. Une valeur inattendue est ignorée (le résumé du flux reste affiché).
export function lireBlocs(valeur) {
  if (typeof valeur !== 'string' || !valeur) return null;
  try {
    const blocs = JSON.parse(valeur);
    if (!Array.isArray(blocs) || !blocs.every((b) => b && typeof b === 'object' && Object.keys(b).length === 1 &&
      ['p', 'h', 'img'].some((cle) => typeof b[cle] === 'string'))) return null;
    return blocs;
  } catch { return null; }
}

// Contrôle d’un flux : true s’il envoie déjà l’article complet, false s’il n’envoie qu’un résumé, null sans article.
// Une seule page témoin est lue, et seulement si la longueur des textes du flux ne suffit pas à trancher.
export async function fluxDejaComplet(articles, { telecharger }) {
  if (!articles?.length) return null;
  const longs = articles.filter((a) => (a.texte?.length ?? 0) >= LONGUEUR_COMPLETE).length;
  if (longs * 2 > articles.length) return true;
  const temoin = articles.filter((a) => a.lien).toSorted((a, b) => (b.date ?? 0) - (a.date ?? 0))[0];
  if (!temoin) return false;
  try {
    const page = await telecharger(temoin.lien);
    const blocs = page && extraireArticle(page.texte, page.url);
    return Boolean(blocs) && (temoin.texte?.length ?? 0) >= 0.8 * texteDesBlocs(blocs).length;
  } catch { return false; }
}
