import { noterReleve } from '../../../server/releve.js';
import { CADENCES } from '../../../web/public/cadences-sources.js';
import { illustrationsAnnoncees } from './entete-html.js';
import { createHash, randomBytes } from 'node:crypto';
import { imageValide, logoValide, TAILLE_IMAGE, urlPublique, verifierHotePublic } from './reseau.js';
import { LONGUEUR_RESUME, normaliserRecherche, termeRecherche } from './recherche.js';
import { lireBlocs, texteDesBlocs } from './extraction.js';

const DUREE = CADENCES.actualites;
const AGE_MAX_LISTE = 10 * 60_000;   // au-delà, une liste expirée n'est plus servie pendant sa reconstruction (#493)
const LIMITE_ARTICLES = 12;
const LIMITE_IMAGES = 60; // Deux pages de 30 cartes.
// Mémoire des miniatures bornée en octets : une image peut peser 3 Mio, mais la plupart pèsent moins de 300 Kio.
const BUDGET_IMAGES = 32 * 1024 * 1024;
const BUDGET_IMAGES_PRIVEES = 16 * 1024 * 1024;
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
const resumeDemo = 'Cet article illustre le lecteur d’Actualités.';
export function articleDemo(id) {
  const article = applicationDemo.articles.find((a) => a.id === id);
  return article ? { ...article, texte: resumeDemo } : null;
}

export function chercherPublication(app, { terme, source, categorie }, resume = () => resumeDemo) {
  const categories = new Map(app.sources.map(({ id, categorie }) => [id, categorie]));
  const articles = app.articles.filter((a) =>
    (source === null || String(a.sourceId) === source) &&
    (categorie === null || categories.get(a.sourceId) === categorie) &&
    (normaliserRecherche(a.titre).includes(terme) || normaliserRecherche(resume(a.id)).includes(terme)));
  return { ...app, articles, total: articles.length };
}

export function recherchePublication(parametres) {
  const terme = termeRecherche(parametres.get('recherche') ?? undefined);
  if (!terme) return null;
  const source = parametres.get('source'), categorie = parametres.get('categorie');
  if ((source !== null && !/^\d{1,15}$/.test(source)) || (categorie !== null && categorie.length > 100)) {
    throw Object.assign(new Error('Recherche invalide.'), { statut: 400 });
  }
  return { terme, source, categorie };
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

export function reglesPubliques(abonnements) {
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

// L’âge de la liste est celui de son flux visible le moins récemment vérifié.
export function mesureCollecteActualites(sources) {
  if (!sources.length || sources.some(source => !Number.isFinite(source.succes))) return undefined;
  return sources.reduce((plusAncien, source) => Math.min(plusAncien, source.succes), Infinity);
}

export function creerPublication({ base, horloge, resoudre, telechargerImage, telechargerLogo, telechargerPage }) {
  let cache, enCours, reglesIllustrations, version = 0;
  const miniatures = new Map();
  const archivesPrivees = new Map();
  const logos = new Map();        // identifiant de chaîne -> { id, image, expire }
  const sansLogo = new Map();     // identifiant de chaîne -> fin de la pause

  function invalider() {
    version++;
    cache = null;
    reglesIllustrations = null;
  }

  // #493 : une liste expirée depuis moins de dix minutes est servie tout de suite pendant sa reconstruction en
  // arrière-plan. Un changement de source vide le cache (invalider) : la liste suivante est alors attendue.
  async function construireListe() {
    if (cache?.expire > horloge()) return cache;
    const lecture = reconstruire();
    if (cache && horloge() - cache.expire < AGE_MAX_LISTE) {
      lecture.catch(() => {});                            // l'échec éventuel est retenté à la lecture suivante
      return cache;
    }
    return (await lecture) ?? construireListe();
  }

  function reconstruire() {
    if (enCours) return enCours;
    const versionLecture = version;
    enCours = Promise.resolve().then(async () => {
      const selection = base.candidatsPublics(true);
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
        const imageId = identifiantImage(article.image || article.lien);
        const champs = { titre, source: source.titre, date: new Date(article.date).toISOString(), lien, imageId };
        articles.push({ ...champs, id, sourceId: source.id });
        ids.set(id, { interne: article.id, article: articles.at(-1), texte: article.texte });
        if (imageId) images.add(imageId);
        if (candidatsWidget <= 48 && lien && elements.length < LIMITE_ARTICLES) elements.push(champs);
      }
      if (versionLecture !== version) return null; // Une source a changé pendant la résolution DNS.
      const demo = !selection.abonnements.length;
      cache = { expire: horloge() + DUREE, ids, images, regles, mesure: mesureCollecteActualites(selection.sources),
        widget: demo ? actualitesDemo : { demo, elements },
        app: demo ? applicationDemo : { demo, articles, sources, categories } };
      return cache;
    }).finally(() => { enCours = null; });
    return enCours;
  }

  async function lister(vueApp = false, recherche = null) {
    const donnees = await construireListe();
    if (vueApp && recherche) {
      if (donnees.app.demo) return chercherPublication(donnees.app, recherche);
      return chercherPublication(donnees.app, recherche, (id) => {
        const entree = donnees.ids.get(id);
        entree.resume ??= donnees.regles.texte(entree.texte, LONGUEUR_RESUME, true);
        return entree.resume;
      });
    }
    if (!vueApp && !donnees.widget.demo) {
      noterReleve({ mesure: donnees.mesure, cycle: CADENCES.fluxActualites }, horloge());
    }
    return vueApp ? donnees.app : donnees.widget;
  }

  async function lire(id) {
    const publication = await construireListe();
    if (publication.app.demo) return articleDemo(id);
    const entree = publication.ids.get(id);
    if (!entree) return null;
    const a = base.lire(entree.interne);
    if (a.archive) return null;
    // Article complet (#872) : en public, seul son texte est repris, avec les mêmes règles de nettoyage que le résumé.
    const blocs = lireBlocs(a.complet);
    return { ...entree.article, texte: publication.regles.texte(blocs ? texteDesBlocs(blocs) : a.texte, 20_000, true) };
  }

  function identifiantImage(adresse) {
    const miniature = miniatures.get(adresse);
    return miniature?.expire > horloge() ? miniature.id : null;
  }

  const demandesPrivees = new Map();
  const lectures = new Map();
  let enAttente = 0;
  const echecs = new Map();
  function memoriser(table, cle, valeur, maximum) {
    if (!table.has(cle) && table.size >= maximum) table.delete(table.keys().next().value);
    table.set(cle, valeur);
  }

  // Retire les plus anciennes images jusqu’à respecter le nombre et le budget en octets.
  function memoriserImage(table, cle, valeur, maximum, budget) {
    table.delete(cle);
    let total = valeur.image.octets.length;
    for (const { image } of table.values()) total += image.octets.length;
    for (const [ancienne, { image }] of table) {
      if (table.size < maximum && total <= budget) break;
      total -= image.octets.length;
      table.delete(ancienne);
    }
    table.set(cle, valeur);
  }

  async function chargerArticle(article, annulation, prive = false) {
    const cle = article.image || article.lien;
    if (!cle || annulation.aborted) return null;
    if (identifiantImage(cle)) return miniatures.get(cle).image;
    const archive = prive && archivesPrivees.get(cle);
    if (archive && archive.expire > horloge()) return archive.image;
    if (echecs.get(cle) > horloge()) return null;
    const lectureCle = (prive ? 'prive:' : 'public:') + cle;
    if (lectures.has(lectureCle)) return lectures.get(lectureCle);
    if (lectures.size >= 8) {
      if (enAttente >= 40) return null;
      enAttente++;
      try { await Promise.race(lectures.values()); } finally { enAttente--; }
      return chargerArticle(article, annulation, prive);
    }
    const options = { resoudre, annulation };
    const charger = async adresse => {
      try {
        const image = await telechargerImage(adresse, options);
        return image && imageValide(image) ? image : null;
      } catch { return null; }
    };
    const lecture = (async () => {
      let image = article.image ? await charger(article.image) : null;
      if (!image && article.lien && !annulation.aborted) {
        reglesIllustrations ??= reglesPubliques(base.candidatsPublics().abonnements);
        const lien = reglesIllustrations.lien(article.lien)?.href;
        if (!lien) return null;
        const html = await telechargerPage(lien, options).catch(() => null);
        if (html) for (const adresse of illustrationsAnnoncees(html, lien)) {
          if (adresse !== article.image && !annulation.aborted) image = await charger(adresse);
          if (image) break;
        }
      }
      if (annulation.aborted) return null;
      if (image) {
        memoriserImage(prive ? archivesPrivees : miniatures, cle, { id: randomBytes(12).toString('hex'), image, expire: horloge() + DUREE_IMAGE },
          prive ? 30 : LIMITE_IMAGES, prive ? BUDGET_IMAGES_PRIVEES : BUDGET_IMAGES);
      } else memoriser(echecs, cle, horloge() + 15 * 60_000, 512);
      return image;
    })().finally(() => lectures.delete(lectureCle));
    lectures.set(lectureCle, lecture);
    return lecture;
  }

  // En privé, les filtres et les anciennes pages peuvent sortir du lot préchargé.
  // Le navigateur reçoit uniquement un identifiant créé pour un article effectivement listé.
  function identifiantPrive(article) {
    const cle = article.image || article.lien;
    const pret = identifiantImage(cle);
    if (!cle || echecs.get(cle) > horloge()) return null;
    const id = pret || idPublic('illustration:' + article.id);
    memoriser(demandesPrivees, id, { image: article.image, lien: article.lien }, 512);
    return id;
  }

  // Image d’un article complet (#872) : l’adresse reste sur le serveur, le navigateur reçoit un identifiant du relais.
  function identifiantIllustration(adresse) {
    if (typeof adresse !== 'string' || echecs.get(adresse) > horloge()) return null;
    const id = identifiantImage(adresse) || idPublic('image:' + adresse);
    memoriser(demandesPrivees, id, { image: adresse, lien: null }, 512);
    return id;
  }

  async function imagePrivee(id) {
    const disponible = image(id, true);
    if (disponible) return disponible;
    const article = demandesPrivees.get(id);
    return article ? chargerArticle(article, AbortSignal.timeout(7000), true) : null;
  }

  async function collecterImages(annulation) {
    for (const [cle, image] of miniatures) if (image.expire <= horloge()) miniatures.delete(cle);
    const articles = base.candidatsPublics().articles.filter(a => a.image || a.lien).slice(0, LIMITE_IMAGES);
    // Les articles vont du plus récent au plus ancien : on s’arrête avant que le budget chasse les premières images.
    const octets = () => [...miniatures.values()].reduce((total, { image }) => total + image.octets.length, 0);
    for (let i = 0; i < articles.length && !annulation.aborted && octets() + 4 * TAILLE_IMAGE <= BUDGET_IMAGES; i += 4)
      await Promise.all(articles.slice(i, i + 4).map(a => chargerArticle(a, annulation)));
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

  return { lister, lire, image, imagePrivee, identifiantPrive, identifiantIllustration, identifiantImage, identifiantLogo, invalider, collecterImages, collecterLogos };
}
