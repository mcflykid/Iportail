import { decoderHtml } from './xml.js';
import { urlPublique } from './reseau.js';

// Seul le véritable en-tête est parcouru. Les commentaires et les blocs de script restent inertes.
export function* attributsEntete(html, nom, documentEntier = false) {
  const balises = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z][\w:-]*(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
  const attributs = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g;
  let balise;
  while ((balise = balises.exec(html))) {
    const texte = balise[0];
    if (!documentEntier && /^<\/head\b|^<body\b/i.test(texte)) break;
    const ignorer = /^<(script|style|title|template|noscript)(?=[\s/>])/i.exec(texte)?.[1];
    if (ignorer) {
      const fin = new RegExp('</' + ignorer + '\\s*>', 'ig');
      fin.lastIndex = balises.lastIndex;
      if (!fin.exec(html)) break;
      balises.lastIndex = fin.lastIndex;
      continue;
    }
    if (!texte.toLowerCase().startsWith('<' + nom) || !/[\s/>]/.test(texte[nom.length + 1])) continue;
    const a = Object.create(null);
    for (const [, attribut, d, s, brut] of texte.slice(nom.length + 1, -1).matchAll(attributs))
      a[attribut.toLowerCase()] ??= d ?? s ?? brut ?? '';
    yield a;
  }
}

export function illustrationsAnnoncees(html, base) {
  const annonces = new Map();
  for (const a of attributsEntete(html, 'meta')) {
    const nom = (a.property || a.name || '').toLowerCase();
    if (!['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src'].includes(nom)) continue;
    const url = urlPublique(decoderHtml(a.content ?? ''), base);
    if (url?.protocol === 'https:' && !annonces.has(nom)) annonces.set(nom, url.href);
  }
  const originales = [...new Set(['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']
    .map(nom => annonces.get(nom)).filter(Boolean))].slice(0, 2);
  if (!originales.length) return [];
  // Les éditeurs publient parfois un original lourd et déclinent la même photo pour le mobile.
  // L'identité commune et l'hôte écartent les logos, les publicités et les articles recommandés.
  const principale = new URL(originales[0]);
  const identite = principale.pathname.split('/').filter(s => /^\d{5,}$/.test(s)).at(-1)
    || principale.pathname.split('/').at(-1).replace(/\.[a-z0-9]+$/i, '');
  if (identite.length < 5) return originales;
  for (const a of attributsEntete(html, 'source', true)) {
    for (const entree of (a.srcset || '').split(',', 12)) {
      const url = urlPublique(decoderHtml(entree.trim().split(/\s+/)[0]), base);
      if (url?.protocol === 'https:' && url.host === principale.host && url.pathname.includes(identite) && !originales.includes(url.href))
        return [url.href, ...originales];
    }
  }
  return originales;
}
