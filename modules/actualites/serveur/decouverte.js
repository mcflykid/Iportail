import { lireDocumentFlux } from './formats.js';
import { telechargerFlux, urlPublique } from './reseau.js';
import { decoderHtml } from './xml.js';
import { erreur } from './stockage.js';

const HTML = new Set(['text/html', 'application/xhtml+xml']);
const FLUX = new Set(['application/rss+xml', 'application/atom+xml', 'application/rdf+xml']);

// Lit uniquement des déclarations de flux. Aucun document HTML n'est exécuté ni transmis au navigateur.
function fluxAnnonce(html, base) {
  const balises = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z][\w:-]*(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
  const attributs = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g;
  let balise;
  while ((balise = balises.exec(html))) {
    const texte = balise[0];
    if (/^<\/head\b|^<body\b/i.test(texte)) break;
    const ignorer = /^<(script|style|title|template|noscript)(?=[\s/>])/i.exec(texte)?.[1];
    if (ignorer) {
      const fin = new RegExp('</' + ignorer + '\\s*>', 'ig');
      fin.lastIndex = balises.lastIndex;
      if (!fin.exec(html)) break;
      balises.lastIndex = fin.lastIndex;
      continue;
    }
    if (!/^<link(?=[\s/>])/i.test(texte)) continue;
    const a = Object.create(null);
    for (const [, nom, d, s, brut] of texte.slice(5, -1).matchAll(attributs))
      a[nom.toLowerCase()] ??= d ?? s ?? brut ?? '';
    if (!a.rel?.toLowerCase().split(/\s+/).includes('alternate') || !FLUX.has(a.type?.toLowerCase().split(';')[0].trim())) continue;
    // Les références d'attribut (par exemple &amp;) sont décodées sans interpréter de balises.
    const url = urlPublique(decoderHtml(a.href ?? ''), base);
    if (url) return url.href;
  }
  return null;
}

export async function decouvrirFlux(brut, { telecharger = telechargerFlux, maintenant = Date.now() } = {}) {
  const initiale = urlPublique(brut);
  if (!initiale) throw erreur(400, 'Saisissez une adresse HTTP(S) publique.');
  const annulation = AbortSignal.timeout(8000);
  try {
    let adresse = initiale.href;
    let document = await telecharger(adresse, {}, { annulation, accepterHtml: true });
    if (HTML.has(document.type)) {
      const annonce = fluxAnnonce(document.texte, document.url);
      if (!annonce) throw erreur(422, 'Ce site n’annonce aucun flux RSS ou Atom public.');
      adresse = annonce;
      document = await telecharger(adresse, {}, { annulation });
    }
    const flux = lireDocumentFlux(document.texte, document.url, maintenant);
    return { url: adresse, titre: flux.titre || new URL(document.url).hostname, articles: flux.articles };
  } catch (e) {
    if (e.statut === 422) throw e;
    if (e.statut === 400) throw erreur(400, 'Cette adresse ou sa destination n’est pas publique.');
    throw erreur(422, 'Le flux RSS ou Atom est introuvable, invalide ou indisponible.');
  }
}
