import { noterReleve, CADENCES } from '../../../server/socle.js';
import { randomUUID } from 'node:crypto';
import { decouvrirFlux } from './decouverte.js';
import { analyserOpml, exporterOpml, lireDocumentFlux } from './formats.js';
import { creerPublication, mesureCollecteActualites, reglesPubliques } from './publication.js';
import { creerCompletude } from './complet.js';
import { lireBlocs } from './extraction.js';
import { telechargerArticleComplet, telechargerFlux, telechargerLogo as telechargerLogoParDefaut, telechargerMiniature, telechargerPageArticle } from './reseau.js';
import { erreur, ouvrirStockage } from './stockage.js';

export { exporterOpml, importerOpml, lireFlux } from './formats.js';
export { telechargerFlux } from './reseau.js';
export { decouvrirFlux } from './decouverte.js';

const INTERVALLE = CADENCES.fluxActualites;
const PAGE = 30;

export function creerMoteur({ persistance, horloge = Date.now, telecharger = telechargerFlux, decouvrir = decouvrirFlux, resoudre, telechargerImage = telechargerMiniature, telechargerLogo = telechargerLogoParDefaut, telechargerPage = telechargerPageArticle,
  // Des flux simulés (tests, recettes) ne déclenchent jamais de lecture réelle des pages d’articles :
  // l’extraction n’utilise le réseau que si la collecte l’utilise aussi, ou si on lui fournit son propre transport.
  telechargerArticle = telecharger === telechargerFlux ? telechargerArticleComplet : async () => null, journal = () => {} }) {
  const base = ouvrirStockage(persistance, horloge);
  const publication = creerPublication({ base, horloge, resoudre, telechargerImage, telechargerLogo, telechargerPage });
  const completude = creerCompletude({ base, telechargerArticle, resoudre, horloge });
  // L’article complet part en blocs : texte en clair, images remplacées par un identifiant du relais du module.
  // Sans texte extrait, le résumé du flux reste affiché ; la mention n’apparaît qu’après l’abandon des essais.
  function presenterArticle({ image, complet, extraction, articleComplet, fluxComplet, ...article }) {
    const resultat = { ...article, imageId: publication.identifiantPrive({ id: article.id, lien: article.lien, image }) };
    const blocs = lireBlocs(complet);
    if (blocs) resultat.blocs = blocs.flatMap((b) => {
      if (!b.img) return [b];
      if (b.img === image) return [];   // déjà affichée en tête d’article
      const id = publication.identifiantIllustration(b.img);
      return id ? [{ image: id }] : [];
    });
    else if (extraction === 0 && articleComplet === 1 && fluxComplet === 0) resultat.completIndisponible = true;
    return resultat;
  }
  const publierApres = (action) => (...args) => {
    const resultat = action(...args);
    publication.invalider();
    return resultat;
  };
  let cycle, minuteur, previsualisations = 0, verifications = 0;
  const apercus = new Map();
  const lotsOpml = new Map();
  function apercuOpml(xml, session) {
    let analyse;
    try { analyse = analyserOpml(xml, { bornerOccurrences: true }); }
    catch {
      throw erreur(400, 'Fichier OPML invalide, trop complexe ou contenant une adresse de flux refusée.');
    }
    const { sources, doublonsDocument } = analyse;
    if (!sources.length) throw erreur(400, 'Le fichier ne contient aucun abonnement.');
    const existantes = base.reglages().sources;
    const connus = new Set(existantes.map(({ url }) => url));
    const { texte } = reglesPubliques([...existantes, ...sources]);
    // Certains exports utilisent l’adresse du flux comme titre de repli.
    const abonnements = sources.map(({ titre, categorie, url }) => ({
      url, titre: texte(titre, 100) || new URL(url).hostname, categorie: texte(categorie, 100),
    }));
    const date = horloge();
    for (const [id, valeur] of lotsOpml) if (valeur.expire <= date) lotsOpml.delete(id);
    if (lotsOpml.size >= 20) lotsOpml.delete(lotsOpml.keys().next().value);
    const lot = randomUUID();
    lotsOpml.set(lot, { sources: abonnements, session, expire: date + 10 * 60_000 });
    return { lot, doublonsDocument, sources: abonnements.map(({ titre, categorie, url }) => ({
      titre, categorie, doublon: connus.has(url),
    })) };
  }

  function confirmerOpml(lot, session) {
    const valeur = lotsOpml.get(lot);
    if (!valeur || valeur.session !== session || valeur.expire <= horloge())
      throw erreur(400, 'Choisissez de nouveau le fichier OPML pour renouveler l’aperçu.');
    const resultat = base.abonner(valeur.sources, { bilan: true, visible: false });
    lotsOpml.delete(lot);
    publication.invalider();
    return resultat;
  }
  async function previsualiser(url, session) {
    if (previsualisations >= 4) throw erreur(429);
    previsualisations++;
    try {
      const flux = await decouvrir(url, { maintenant: horloge() });
      // Contrôle de l’article complet dès l’ajout : au plus une page témoin, jamais bloquant pour l’ajout.
      const fluxComplet = await completude.controler(flux.articles, AbortSignal.timeout(9000)).catch(() => null);
      for (const [id, a] of apercus) if (a.expire <= horloge()) apercus.delete(id);
      if (apercus.size >= 40) apercus.delete(apercus.keys().next().value);
      const id = randomUUID();
      apercus.set(id, { url: flux.url, titre: flux.titre, fluxComplet, session, expire: horloge() + 10 * 60_000 });
      return { id, url: flux.url, titre: flux.titre, fluxComplet, articles: flux.articles.toSorted((a, b) => (b.date ?? 0) - (a.date ?? 0))
        .slice(0, 5).map(({ titre, date }) => ({ titre, date })) };
    } finally { previsualisations--; }
  }

  function validerApercu(id, session, { titre, categorie, articleComplet }) {
    const a = apercus.get(id);
    if (!a || a.expire <= horloge() || a.session !== session)
      throw erreur(400, 'Vérifiez de nouveau le flux avant de l’ajouter.');
    if (articleComplet !== undefined && typeof articleComplet !== 'boolean') throw erreur(400);
    let resultat = base.abonner([{ url: a.url, titre: titre || a.titre, categorie }]);
    const ajoutee = resultat.find((s) => s.url === a.url);
    if (ajoutee) {
      base.noterVerification(ajoutee.id, a.fluxComplet);
      if (articleComplet === false) base.configurer(ajoutee.id, { visible: ajoutee.visible, articleComplet });
      resultat = base.reglages().sources;
    }
    publication.invalider();
    apercus.delete(id);
    return resultat;
  }
  function collecter() {
    if (cycle) return cycle.promesse;
    if (persistance.lectureSeule?.()) return Promise.resolve();
    const controle = new AbortController();
    async function effectuer() {
      const sources = base.aCollecter();
      let suivant = 0;
      async function traiter() {
        while (!controle.signal.aborted && suivant < sources.length) {
          const source = sources[suivant++];
          try {
            const r = await telecharger(source.url, { url: source.destination, etag: source.etag, modifie: source.modifie },
              { annulation: controle.signal });
            if (!controle.signal.aborted && !persistance.lectureSeule?.()) {
              const document = r ? lireDocumentFlux(r.texte, r.url, horloge()) : null;
              // Origine du site : celle du premier article public (le flux peut être sur un autre nom d'hôte que le site).
              const lienSite = document?.articles.find((a) => a.lien?.startsWith('https://'))?.lien;
              base.enregistrer(source, r, document?.articles ?? [], { logo: document?.logo, site: lienSite && new URL(lienSite).origin });
              // Sources existantes ou importées : le contrôle de l’article complet tourne une fois, à leur première collecte.
              if (source.aControler && document)
                base.noterVerification(source.id, await completude.controler(document.articles, controle.signal).catch(() => null));
            }
          } catch (e) {
            if (!controle.signal.aborted && !persistance.lectureSeule?.()) {
              // 429/503 : on respecte l'attente demandée. 410 : le flux est signalé disparu, relu seulement une fois par semaine.
              if (e?.statut === 410) base.reporter(source.id, horloge() + 7 * 86400_000, true);
              else if (e?.reessayerApres !== undefined) base.reporter(source.id, horloge() + e.reessayerApres);
              else base.echec(source.id);
              journal(e?.statut === 410 ? '[actualites] Un flux a disparu (410).' : '[actualites] Un flux est indisponible.');
            }
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(sources.length, 4) }, traiter));
      const continuer = () => !controle.signal.aborted && !persistance.lectureSeule?.();
      if (continuer()) await completude.extraire(controle.signal);
      if (continuer()) await publication.collecterImages(controle.signal);
      if (continuer()) await publication.collecterLogos(controle.signal);
    }
    cycle = { controle, promesse: effectuer().finally(() => { cycle = null; }) };
    return cycle.promesse;
  }
  // « Vérifier de nouveau » : relit le flux et refait le contrôle de l’article complet pour cette source.
  async function verifierSource(id) {
    if (!Number.isSafeInteger(id) || id < 1) throw erreur(400);
    const source = base.adresseSource(id);
    if (verifications >= 2) throw erreur(429);
    verifications++;
    try {
      const annulation = AbortSignal.timeout(15_000);
      let document;
      try {
        const r = await telecharger(source.url, { url: source.destination }, { annulation });
        document = lireDocumentFlux(r.texte, r.url, horloge());
      } catch { throw erreur(422, 'Le flux est indisponible pour le moment. Réessayez plus tard.'); }
      base.noterVerification(id, await completude.controler(document.articles, annulation).catch(() => null));
      publication.invalider();
      const resultat = base.reglages().sources.find((s) => s.id === id);
      if (!resultat) throw erreur(404);
      return resultat;
    } finally { verifications--; }
  }
  const lancer = () => { collecter().catch(() => journal('[actualites] Collecte indisponible.')); };
  function lister({ page = 0, ...filtres } = {}) {
    if (!Number.isSafeInteger(page) || page < 0 || page > 14_000) throw erreur(400);
    const articles = base.lister(filtres, PAGE + 1, page);
    const { sources, categories } = base.reglages();
    const nonLus = base.compter();
    const selection = filtres.source !== undefined || filtres.categorie !== undefined || filtres.filtre === 'favoris' || filtres.recherche;
    return { articles: articles.slice(0, PAGE).map(presenterArticle), suivante: articles.length > PAGE, nonLus,
      nonLusSelection: selection ? base.compter(filtres) : nonLus,
      sources: sources.filter((s) => s.visible && !s.categorieMasquee).map(({ id, titre, categorie }) => ({ id, titre, categorie, logoId: publication.identifiantLogo(id) })),
      categories: categories.filter((c) => c.visible).map(({ nom }) => nom), configure: sources.length > 0 };
  }

  function marquerSelection(corps) {
    const { ids, lu } = corps ?? {};
    if (!Array.isArray(ids) || !ids.length || ids.length > PAGE || typeof lu !== 'boolean'
      || Object.keys(corps).length !== 2 || new Set(ids).size !== ids.length
      || ids.some((id) => typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id))) throw erreur(400);
    base.marquerSelection(ids, lu);
  }

  return {
    abonner: publierApres(base.abonner), configurer: publierApres(base.configurer), supprimer: publierApres(base.supprimer),
    previsualiser, validerApercu, verifierSource, apercuOpml, confirmerOpml, configurerCategorie: publierApres(base.configurerCategorie),
    publication, deplacer: publierApres(base.deplacer),
    reglages: base.reglages, lire: (id) => presenterArticle(base.lire(id)), lister,
    vues: base.vues, ajouterVue: base.ajouterVue, renommerVue: base.renommerVue, supprimerVue: base.supprimerVue,
    marquer: base.marquer, marquerTout: base.marquerTout, marquerSelection, compter: base.compter,
    exporter: () => exporterOpml(base.reglages().sources),
    widget() {
      const { sources } = base.reglages();
      if (!sources.length) return null;
      const visibles = sources.filter(source => source.visible && !source.categorieMasquee);
      noterReleve({ mesure: mesureCollecteActualites(visibles), cycle: INTERVALLE }, horloge());
      return { demo: false, sections: [['non-lus', 'Non lus'], ['favoris', 'Favoris'], ['recents', 'Récents']].map(([id, titre]) => ({
        // « Récents » : les derniers articles, lus ou non (repli quand il n'y a rien de non lu).
        id, titre, elements: base.lister({ filtre: id === 'recents' ? 'tous' : id }, 12, 0).map((a) =>
          ({ imageId: publication.identifiantPrive(a), titre: a.titre, source: a.source, quand: new Date(a.date).toISOString(), lien: a.lien, lu: a.lu })),
      })) };
    },
    collecter,
    demarrer() {
      if (minuteur) return;
      lancer();
      minuteur = setInterval(lancer, INTERVALLE);
      minuteur.unref();
    },
    arreter() {
      clearInterval(minuteur);
      minuteur = null;
      cycle?.controle.abort();
    },
  };
}
