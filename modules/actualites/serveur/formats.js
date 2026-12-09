import { contenu, decoderHtml, echapperXml, enfant, lireXml, texteBrut } from './xml.js';
import { urlPublique } from './reseau.js';

const texte = (n, nom) => contenu(enfant(n, nom)).trim();
const description = (n, nom) => contenu(enfant(n, nom), true).trim();
const baseXml = (n, base) => n?.attrs['xml:base'] ? urlPublique(n.attrs['xml:base'], base)?.href : base;
// Les chargeurs paresseux gardent la vraie adresse dans data-* et un espace réservé dans src.
const ATTRIBUTS_IMAGE = ['data-lazy-src', 'data-src', 'data-original', 'src', 'data-srcset', 'srcset'];
// srcset : la plus grande variante jusqu’à 1 600 px de large (une densité x compte pour 800 px), sinon la plus petite.
function choisirSrcset(valeur) {
  const variantes = valeur.split(/,\s+/).map((v) => {
    const [adresse, descripteur = '1x'] = v.trim().split(/\s+/);
    const n = Number.parseFloat(descripteur);
    return { adresse, largeur: descripteur.endsWith('w') ? n : n * 800 };
  }).filter(({ adresse, largeur }) => adresse && Number.isFinite(largeur));
  variantes.sort((a, b) => a.largeur - b.largeur);
  return (variantes.findLast(({ largeur }) => largeur <= 1600) ?? variantes[0])?.adresse;
}
export function adresseImg(attrs, base) {
  // Un pixel de suivi (1 × 1) n’illustre pas l’article.
  if ([attrs.width, attrs.height].some((v) => /^\s*[01](?:px)?\s*$/.test(v ?? ''))) return null;
  for (const nom of ATTRIBUTS_IMAGE) {
    const valeur = nom.endsWith('srcset') && attrs[nom] ? choisirSrcset(attrs[nom]) : attrs[nom];
    const url = urlPublique(valeur, base);
    if (url) return url.href;
  }
  return null;
}
const imagesHtml = (html, base) => {
  const decoded = decoderHtml(html);
  const image = /<img\b/gi;
  while (image.exec(decoded)) {
    const fin = decoded.indexOf('>', image.lastIndex);
    if (fin < 0) break;
    const attrs = {};
    const attributs = /(?:^|\s)([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+))/gi;
    for (let a; (a = attributs.exec(decoded.slice(image.lastIndex, fin)));) attrs[a[1].toLowerCase()] ??= a[2] ?? a[3] ?? a[4];
    const url = adresseImg(attrs, base);
    if (url) return url;
    image.lastIndex = fin + 1;
  }
  return null;
};
function imageNoeud(noeud, base) {
  if (!noeud) return null;
  const courant = baseXml(noeud, base);
  if (noeud.local === 'img') {
    const url = adresseImg(noeud.attrs, courant);
    if (url) return url;
  }
  for (const valeur of noeud.contenu) {
    const url = typeof valeur === 'string' ? imagesHtml(valeur, courant) : imageNoeud(valeur, courant);
    if (url) return url;
  }
  return null;
}
const IMAGE = /^image\/(?:jpe?g|pjpeg|png|webp)$/i;
const AUTRE_MEDIA = /\.(?:mp[34]|m4[av]|mov|webm|og[gv]|aac|wav|pdf)$/i;
function imageMedia(noeud, base, miniaturesSeulement) {
  if (!noeud) return null;
  const courant = baseXml(noeud, base);
  const type = String(noeud.attrs.type || '').split(';', 1)[0].trim();
  const media = noeud.nom.includes(':');
  const miniature = noeud.local === 'thumbnail';
  const enclosureAtom = noeud.local === 'link' && noeud.attrs.rel === 'enclosure';
  const contenuMedia = noeud.local === 'content' && media;
  const enclosure = noeud.local === 'enclosure' || enclosureAtom;
  const itunes = noeud.local === 'image' && media;   // <itunes:image href="…">
  const adresse = noeud.attrs.url ?? noeud.attrs.href ?? noeud.attrs.src;
  const url = urlPublique(adresse, courant);
  const extensionImage = url && /\.(?:jpe?g|png|webp)$/i.test(url.pathname);
  // Un media:content sans type ni extension est le plus souvent une photo ; le téléchargement vérifie ses octets.
  const autreMedia = url && (AUTRE_MEDIA.test(url.pathname) || ['video', 'audio', 'document', 'executable'].includes(noeud.attrs.medium));
  if (url && (miniaturesSeulement ? miniature : !miniature) &&
      (miniature || enclosure || contenuMedia || itunes) &&
      (miniature || itunes || IMAGE.test(type) || noeud.attrs.medium === 'image' || !type && (extensionImage || contenuMedia && !autreMedia))) return url.href;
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
  // RSS 0.9x et 2.0 : <rss><channel><item>. RSS 1.0 (RDF) : <rdf:RDF><channel/><item>, les articles étant frères de la chaîne.
  const rdf = racine.local === 'RDF';
  const parent = atom ? racine : racine.local === 'rss' ? enfant(racine, 'channel') : rdf ? racine : null;
  if (!parent) throw new Error('Flux RSS, RDF ou Atom attendu.');
  const chaine = rdf ? enfant(racine, 'channel') ?? racine : parent;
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
    // Sans xml:base déclaré, une adresse relative du texte se lit contre le lien de l’article, comme dans un navigateur.
    const avecBase = [racine, parent, entree].some((n) => n.attrs['xml:base']);
    const baseImages = avecBase || !lien ? baseFlux : lien;
    const image = imageMedia(entree, baseImages, true) ?? imageMedia(entree, baseImages, false) ?? imageNoeud(entree, baseImages);
    const identifiant = (texte(entree, atom ? 'id' : 'guid') || lien || titre).slice(0, 1024);
    const date = Date.parse(atom ? texte(entree, 'published') || texte(entree, 'updated') : texte(entree, 'pubDate') || texte(entree, 'date'));   // RSS 1.0 : dc:date
    const corps = atom ? description(entree, 'content') || description(entree, 'summary') :
      description(entree, 'encoded') || description(entree, 'description');
    articles.push({ identifiant, titre, lien, date: Number.isFinite(date) ? Math.min(date, maintenant) : null,
      texte: texteBrut(corps, 8000), ...(image && { image }) });
  }
  // Logo de la chaîne : <image><url> en RSS, <logo> ou <icon> en Atom. Adresse publique seulement ; le portail la
  // télécharge lui-même plus tard (le navigateur ne la contacte jamais).
  const noeudLogo = atom ? enfant(parent, 'logo') ?? enfant(parent, 'icon') : enfant(enfant(parent, 'image') ?? enfant(chaine, 'image'), 'url');
  const logo = noeudLogo ? urlPublique(contenu(noeudLogo).trim(), baseXml(parent, baseXml(racine, url)))?.href : undefined;
  return { titre: texteBrut(texte(chaine, 'title'), 100), articles, ...(logo && { logo }) };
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
