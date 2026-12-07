import { contenu, decoderHtml, echapperXml, enfant, lireXml, texteBrut } from './xml.js';
import { urlPublique } from './reseau.js';

const texte = (n, nom) => contenu(enfant(n, nom)).trim();
const description = (n, nom) => contenu(enfant(n, nom), true).trim();
const baseXml = (n, base) => n?.attrs['xml:base'] ? urlPublique(n.attrs['xml:base'], base)?.href : base;
const imagesHtml = (html, base) => {
  const decoded = decoderHtml(html);
  const image = /<img\b/gi;
  while (image.exec(decoded)) {
    const fin = decoded.indexOf('>', image.lastIndex);
    if (fin < 0) break;
    const balise = decoded.slice(image.lastIndex, fin);
    const attributs = /(?:^|\s)(?:src|data-src|data-original)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+))/gi;
    for (let attribut; (attribut = attributs.exec(balise));) {
      const adresse = attribut[1] ?? attribut[2] ?? attribut[3];
      const url = urlPublique(adresse, base);
      if (url) return url.href;
    }
    image.lastIndex = fin + 1;
  }
  return null;
};
function imageNoeud(noeud, base) {
  if (!noeud) return null;
  const courant = baseXml(noeud, base);
  if (noeud.local === 'img') {
    for (const nom of ['src', 'data-src', 'data-original']) {
      const url = urlPublique(noeud.attrs[nom], courant);
      if (url) return url.href;
    }
  }
  for (const valeur of noeud.contenu) {
    const url = typeof valeur === 'string' ? imagesHtml(valeur, courant) : imageNoeud(valeur, courant);
    if (url) return url;
  }
  return null;
}
const IMAGE = /^image\/(?:jpeg|png|webp)$/i;
function imageMedia(noeud, base, miniaturesSeulement) {
  if (!noeud) return null;
  const courant = baseXml(noeud, base);
  const type = String(noeud.attrs.type || '').split(';', 1)[0].trim();
  const media = noeud.nom.includes(':');
  const miniature = noeud.local === 'thumbnail';
  const enclosureAtom = noeud.local === 'link' && noeud.attrs.rel === 'enclosure';
  const contenuMedia = noeud.local === 'content' && media;
  const enclosure = noeud.local === 'enclosure' || enclosureAtom;
  const adresse = noeud.attrs.url ?? noeud.attrs.href ?? noeud.attrs.src;
  const url = urlPublique(adresse, courant);
  const extensionImage = url && /\.(?:jpe?g|png|webp)$/i.test(url.pathname);
  if (url && (miniaturesSeulement ? miniature : !miniature) &&
      (miniature || enclosure || contenuMedia) &&
      (miniature || IMAGE.test(type) || noeud.attrs.medium === 'image' || !type && extensionImage)) return url.href;
  for (const enfant of noeud.enfants) {
    const resultat = imageMedia(enfant, courant, miniaturesSeulement);
    if (resultat) return resultat;
  }
  return null;
}
export const MAX_FLUX = 100;
// Articles gardés par chaîne, favoris non compris (comme le vidage de FreshRSS).
export const MAX_ARTICLES = 300;

export function lireDocumentFlux(xml, url, maintenant = Date.now()) {
  const racine = lireXml(xml);
  const atom = racine.local === 'feed';
  const parent = atom ? racine : racine.local === 'rss' && racine.attrs.version === '2.0' ? enfant(racine, 'channel') : null;
  if (!parent) throw new Error('Flux RSS 2.0 ou Atom attendu.');
  const articles = [];
  for (const entree of parent.enfants) {
    if (entree.local !== (atom ? 'entry' : 'item')) continue;
    const titre = texteBrut(texte(entree, 'title'), 240);
    if (!titre) continue;
    const noeudLien = atom ? entree.enfants.find((n) => n.local === 'link' && (!n.attrs.rel || n.attrs.rel === 'alternate'))
      : enfant(entree, 'link');
    const baseFlux = baseXml(parent, baseXml(racine, url));
    const baseEntree = baseXml(entree, baseFlux);
    const base = baseXml(noeudLien, baseEntree);
    const lien = urlPublique(atom ? noeudLien?.attrs.href : contenu(noeudLien).trim(), base)?.href ?? null;
    const image = imageMedia(entree, baseFlux, true) ?? imageMedia(entree, baseFlux, false) ?? imageNoeud(entree, baseFlux);
    const identifiant = (texte(entree, atom ? 'id' : 'guid') || lien || titre).slice(0, 1024);
    const date = Date.parse(atom ? texte(entree, 'published') || texte(entree, 'updated') : texte(entree, 'pubDate'));
    const corps = atom ? description(entree, 'content') || description(entree, 'summary') :
      description(entree, 'encoded') || description(entree, 'description');
    articles.push({ identifiant, titre, lien, date: Number.isFinite(date) ? Math.min(date, maintenant) : null,
      texte: texteBrut(corps, 8000), ...(image && { image }) });
  }
  // Logo de la chaîne : <image><url> en RSS, <logo> ou <icon> en Atom. Adresse publique seulement ; le portail la
  // télécharge lui-même plus tard (le navigateur ne la contacte jamais).
  const noeudLogo = atom ? enfant(parent, 'logo') ?? enfant(parent, 'icon') : enfant(enfant(parent, 'image'), 'url');
  const logo = noeudLogo ? urlPublique(contenu(noeudLogo).trim(), baseXml(parent, baseXml(racine, url)))?.href : undefined;
  return { titre: texteBrut(texte(parent, 'title'), 100), articles, ...(logo && { logo }) };
}

export function lireFlux(xml, url, maintenant) {
  return lireDocumentFlux(xml, url, maintenant).articles;
}

export function abonnement(brut) {
  const url = urlPublique(brut?.url);
  if (!url || typeof brut.titre !== 'string' || typeof brut.categorie !== 'string' ||
      brut.titre.length > 4096 || brut.categorie.length > 4096) throw new Error('Abonnement invalide.');
  return { url: url.href, titre: texteBrut(brut.titre, 100) || url.hostname, categorie: /^uncategorized$/i.test(texteBrut(brut.categorie, 100)) ? '' : texteBrut(brut.categorie, 100) };   // « Uncategorized » (défaut anglais d'autres lecteurs) = sans catégorie
}

export function analyserOpml(xml, { bornerOccurrences = false } = {}) {
  const racine = lireXml(xml), corps = enfant(racine, 'body');
  if (racine.local !== 'opml' || !corps) throw new Error('Document OPML invalide.');
  const sources = new Map();
  let occurrences = 0, doublonsDocument = 0;
  function parcourir(parent, categorie) {
    for (const n of parent.enfants) {
      if (n.local !== 'outline') continue;
      const titre = n.attrs.title || n.attrs.text || '';
      const url = n.attrs.xmlUrl ?? n.attrs.xmlurl;
      if (url !== undefined) {
        if (bornerOccurrences && ++occurrences > MAX_FLUX) throw new Error('Trop de flux dans le fichier OPML.');
        const source = abonnement({ url, titre, categorie });
        if (!sources.has(source.url)) sources.set(source.url, source);
        else doublonsDocument++;
        if (sources.size > MAX_FLUX) throw new Error('Trop de flux dans le fichier OPML.');
      } else {
        parcourir(n, [categorie, titre].filter(Boolean).join(' / ').slice(0, 100));
      }
    }
  }
  parcourir(corps, '');
  return { sources: [...sources.values()], doublonsDocument };
}

export function importerOpml(xml) {
  return analyserOpml(xml).sources;
}

export function exporterOpml(sources) {
  const groupes = Map.groupBy(sources, (source) => source.categorie);
  const lignes = ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">', '  <head><title>Actualités</title></head>', '  <body>'];
  for (const [categorie, flux] of groupes) {
    if (categorie) lignes.push('    <outline text="' + echapperXml(categorie) + '">');
    for (const { titre, url } of flux) {
      lignes.push((categorie ? '      ' : '    ') + '<outline type="rss" text="' + echapperXml(titre) + '" xmlUrl="' + echapperXml(url) + '"/>');
    }
    if (categorie) lignes.push('    </outline>');
  }
  return [...lignes, '  </body>', '</opml>', ''].join('\n');
}
