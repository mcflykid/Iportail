import { createHash, randomBytes } from 'node:crypto';
import { imageValide, logoValide, urlPublique, verifierHotePublic } from './reseau.js';

const DUREE = 120_000;
const LIMITE_ARTICLES = 12;
const LIMITE_IMAGES = 24; // Au plus 12 Mio, avec 512 Kio par miniature.
const DUREE_IMAGE = 35 * 60_000;

export const actualitesDemo = {
  demo: true,
  elements: [
    { titre: 'Observer le ciel d’automne', source: 'Journal d’exemple', date: '2026-11-24T09:00:00.000Z', lien: 'https://example.org/astronomie', imageId: null },
    { titre: 'Les nouvelles de la semaine', source: 'Journal d’exemple', date: '2026-11-24T08:00:00.000Z', lien: 'https://example.org/actualites', imageId: null },
  ],
};

function sansParametres(url) {
  return url.host.toLowerCase().replace(/\.$/, '') + url.pathname;
}

const idPublic = (id) => createHash('sha256').update('actualites:' + id).digest('hex').slice(0, 24);

export const applicationDemo = {
  demo: true, categories: [], sources: [{ id: 0, titre: 'Journal d’exemple', categorie: '' }],
  articles: actualitesDemo.elements.map((article, i) => ({ ...article, id: idPublic('demo:' + i), sourceId: 0 })),
};
export function articleDemo(id) {
  const article = applicationDemo.articles.find((a) => a.id === id);
  return article ? { ...article, texte: 'Cet article illustre le lecteur d’Actualités.' } : null;
}

// Noms de paramètres d'adresse qui portent un secret (revue du 26/11/2026).
// Avant, on cherchait de simples morceaux de mot (« cle », « auth », « key », « sign »…) : « id_article »,
// « author », « keyword » ou « design » devenaient des secrets, et la valeur (« 2 ») était effacée de TOUS les
// titres publics (« Top 20 des films de 2026 » → « Top 0 des films de 06 »), et presque tous les liens retirés.
// Maintenant on découpe le nom en mots (« _ », « - », « . », majuscules : access_token, apiKey, X-Auth-Token…) :
// - les mots forts restent reconnus même dans un mot plus long (« accesstoken », « clientsecret », « password ») ;
// - les mots courts et ambigus doivent être un mot entier (« key », « auth », « sig »… mais pas « keyword », « author »).
const MOT_FORT = /token|secret|passw|passphrase|motdepasse|credential|signature|authorization|apikey|privatekey|accesskey|authkey/;
const MOT_EXACT = new Set(['key', 'keys', 'cle', 'clef', 'auth', 'oauth', 'sign', 'signed', 'sig', 'pass', 'passe', 'pwd', 'jwt', 'hash']);
export function nomSecret(nom) {
  const mots = String(nom).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  // « key2 », « sig1 » : un numéro final ne change pas la nature du mot.
  return mots.some((mot) => MOT_FORT.test(mot) || MOT_EXACT.has(mot.replace(/\d+$/, ''))) || MOT_FORT.test(mots.join(''));
}

// Une valeur courte (moins de 8 caractères, par ex. « 2 ») n'est retirée que lorsqu'elle forme un mot entier :
// sinon elle effacerait des chiffres ou des lettres de tous les titres. Une valeur plus longue est retirée partout.
const VALEUR_LONGUE = 8;
const echapperMotif = (texte) => texte.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
function motifSecret(valeur) {
  if (valeur.length >= VALEUR_LONGUE) return valeur;
  return new RegExp('(?<![A-Za-z0-9])' + echapperMotif(valeur) + '(?![A-Za-z0-9])', 'g');
}
function contientSecret(texte, valeur) {
  return typeof valeur === 'string' ? texte.includes(valeur) : (valeur.lastIndex = 0, valeur.test(texte));
}

// Retire les adresses (« schéma://… » ou « //… ») d'un texte. Même résultat que l'ancienne expression
// `/(?:[a-z][a-z0-9+.-]*:)?\/\/[^\s<>]+/gi`, mais en temps linéaire : elle retentait la partie « schéma: » à chaque
// lettre et relisait toute la suite, environ 30 ms de calcul bloquant pour 8 000 lettres, à chaque lecture publique.
const SCHEMA = /[a-z0-9+.-]/i, LETTRE = /[a-z]/i, SUITE_ADRESSE = /[^\s<>]+/y;
function sansAdresses(valeur) {
  let sortie = '', pos = 0;
  for (let i = valeur.indexOf('//'); i !== -1; i = valeur.indexOf('//', i + 1)) {
    SUITE_ADRESSE.lastIndex = i + 2;
    if (!SUITE_ADRESSE.test(valeur)) continue; // « // » seul, sans rien derrière : pas une adresse
    let debut = i;
    if (valeur[i - 1] === ':') {
      // L'ancienne expression commençait à la première lettre de la suite [a-z0-9+.-] collée au « : ».
      for (let j = i - 2; j >= pos && SCHEMA.test(valeur[j]); j--) if (LETTRE.test(valeur[j])) debut = j;
    }
    sortie += valeur.slice(pos, debut);
    pos = SUITE_ADRESSE.lastIndex;
    i = pos - 1;
  }
  return sortie + valeur.slice(pos);
}

function reglesPubliques(abonnements) {
  const adresses = new Set(), secrets = new Set();
  for (const flux of abonnements) {
    for (const adresse of [flux.url, flux.destination]) {
      const url = urlPublique(adresse);
      if (!url) continue;
      adresses.add(sansParametres(url));
      for (const [nom, valeur] of url.searchParams) {
        if (valeur && nomSecret(nom)) secrets.add(valeur);
      }
    }
  }
  const masquer = [...adresses].map((adresse) => {
    const echappee = adresse.replace(/[^a-z0-9]/gi, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    return new RegExp(echappee + '(?:[?#][^\\s<>]*)?', 'gi');
  });
  const valeurs = [...new Set([...secrets, ...[...secrets].map(encodeURIComponent)])]
    .sort((a, b) => b.length - a.length).map(motifSecret);
  const motifs = [...masquer, ...valeurs];
  function texte(valeur, max, paragraphes = false) {
    let propre = sansAdresses(valeur);
    for (const motif of motifs) propre = propre.replaceAll(motif, '');
    if (!paragraphes) propre = propre.replace(/\s+/g, ' ');
    return propre.trim().slice(0, max);
  }
  function lien(valeur) {
    const url = urlPublique(valeur);
    if (url?.protocol !== 'https:' || adresses.has(sansParametres(url))) return null;
    url.search = '';
    return valeurs.some((secret) => contientSecret(url.href, secret)) ? null : url;
  }
  return { texte, lien };
}

const DUREE_LOGO = 24 * 3600_000;
const PAUSE_LOGO = 6 * 3600_000;   // une chaîne sans logo exploitable n'est pas réessayée à chaque cycle

export function creerPublication({ base, horloge, resoudre, telechargerImage, telechargerLogo }) {
  let cache, enCours, version = 0;
  const miniatures = new Map();
  const logos = new Map();        // identifiant de chaîne -> { id, image, expire }
  const sansLogo = new Map();     // identifiant de chaîne -> fin de la pause

  function invalider() {
    version++;
    cache = null;
  }

  async function construireListe() {
    if (cache?.expire > horloge()) return cache;
    if (enCours) return (await enCours) ?? construireListe();
    const versionLecture = version;
    enCours = Promise.resolve().then(async () => {
      const selection = base.candidatsPublics();
      const regles = reglesPubliques(selection.abonnements);
      const sources = selection.sources.map((s) => ({
        id: s.id, titre: regles.texte(s.titre, 80) || 'Chaîne', categorie: regles.texte(s.categorie, 100), logoId: identifiantLogo(s.id),
      }));
      const categories = [...new Set(sources.map((s) => s.categorie).filter(Boolean))];
      const parSource = new Map(sources.map((s) => [s.id, s]));
      const candidats = selection.articles.map((article) => ({ article, url: regles.lien(article.lien) }));
      const signal = AbortSignal.timeout(2000);
      const hotes = new Map();
      for (const { url } of candidats) {
        if (url && hotes.size < 48 && !hotes.has(url.hostname)) {
          hotes.set(url.hostname, verifierHotePublic(url, signal, resoudre).then(() => true, () => false));
        }
      }

      const articles = [], elements = [], ids = new Map(), images = new Set(sources.map((s) => s.logoId).filter(Boolean));
      let candidatsWidget = 0;
      for (const { article, url } of candidats) {
        if (article.lien?.startsWith('https://')) candidatsWidget++;
        const titre = regles.texte(article.titre, 160);
        const source = parSource.get(article.sourceId);
        if (!titre || !source) continue;
        const lien = url && await hotes.get(url.hostname) ? url.href : null;
        const id = idPublic(article.id);
        const imageId = identifiantImage(article.image);
        const champs = { titre, source: source.titre, date: new Date(article.date).toISOString(), lien, imageId };
        articles.push({ ...champs, id, sourceId: source.id });
        ids.set(id, { interne: article.id, article: articles.at(-1) });
        if (imageId) images.add(imageId);
        if (candidatsWidget <= 48 && lien && elements.length < LIMITE_ARTICLES) elements.push(champs);
      }
      if (versionLecture !== version) return null; // Une source a changé pendant la résolution DNS.
      const demo = !selection.abonnements.length;
      cache = { expire: horloge() + DUREE, ids, images, regles,
        widget: demo ? actualitesDemo : { demo, elements },
        app: demo ? applicationDemo : { demo, articles, sources, categories } };
      return cache;
    }).finally(() => { enCours = null; });
    return (await enCours) ?? construireListe();
  }

  async function lister(vueApp = false) {
    const donnees = await construireListe();
    return vueApp ? donnees.app : donnees.widget;
  }

  async function lire(id) {
    const publication = await construireListe();
    if (publication.app.demo) return articleDemo(id);
    const entree = publication.ids.get(id);
    if (!entree) return null;
    const a = base.lire(entree.interne);
    if (a.archive) return null;
    return { ...entree.article, texte: publication.regles.texte(a.texte, 20_000, true) };
  }

  function identifiantImage(adresse) {
    const miniature = miniatures.get(adresse);
    return miniature?.expire > horloge() ? miniature.id : null;
  }

  async function collecterImages(annulation) {
    const adresses = [...new Set(base.candidatsPublics().articles.map((article) => article.image).filter(Boolean))]
      .slice(0, LIMITE_IMAGES);
    for (const [adresse, image] of miniatures) {
      if (image.expire <= horloge() || !adresses.includes(adresse)) miniatures.delete(adresse);
    }
    const manquantes = adresses.filter((adresse) => !miniatures.has(adresse));
    while (manquantes.length && !annulation.aborted) {
      await Promise.all(manquantes.splice(0, 4).map(async (adresse) => {
        try {
          const image = await telechargerImage(adresse, { resoudre, annulation });
          if (image && imageValide(image) && !annulation.aborted) {
            miniatures.set(adresse, { id: randomBytes(12).toString('hex'), image, expire: horloge() + DUREE_IMAGE });
          }
        } catch { /* Une miniature manquante ne bloque pas les titres. */ }
      }));
    }
    invalider();
  }

  function identifiantLogo(idSource) {
    const logo = logos.get(idSource);
    return logo?.expire > horloge() ? logo.id : null;
  }

  // Adresses essayées dans l'ordre : logo annoncé par le flux, puis icônes standard du site.
  const candidatsLogo = ({ logo, site }) => [...new Set([logo, site && site + '/apple-touch-icon.png', site && site + '/favicon.ico'].filter(Boolean))];

  async function collecterLogos(annulation) {
    for (const source of base.logos()) {
      if (annulation.aborted) return;
      if (logos.get(source.id)?.expire > horloge() || sansLogo.get(source.id) > horloge()) continue;
      let trouve = null;
      for (const adresse of candidatsLogo(source)) {
        try {
          const image = await telechargerLogo?.(adresse, { resoudre, annulation });
          if (image && logoValide(image) && !annulation.aborted) { trouve = image; break; }
        } catch { /* Un logo manquant ne bloque rien : la lettre reste affichée. */ }
      }
      if (trouve) logos.set(source.id, { id: randomBytes(12).toString('hex'), image: trouve, expire: horloge() + DUREE_LOGO });
      else sansLogo.set(source.id, horloge() + PAUSE_LOGO);
    }
    invalider();
  }

  function image(id, prive = false) {
    // Les seuls identifiants utilisables sont ceux de la dernière liste publique encore valable.
    if (!prive && (!cache || cache.expire <= horloge() || !cache.images.has(id))) return null;
    for (const miniature of [...miniatures.values(), ...logos.values()]) {
      if (miniature.id === id && miniature.expire > horloge()) return miniature.image;
    }
    return null;
  }

  return { lister, lire, image, identifiantImage, identifiantLogo, invalider, collecterImages, collecterLogos };
}
