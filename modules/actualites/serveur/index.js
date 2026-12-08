import { noterReleve } from '../../../server/releve.js';
import { CADENCES } from '../../../web/public/cadences-sources.js';
import { randomUUID } from 'node:crypto';
import { decouvrirFlux } from './decouverte.js';
import { analyserOpml, exporterOpml, lireDocumentFlux } from './formats.js';
import { creerPublication, mesureCollecteActualites, reglesPubliques } from './publication.js';
import { telechargerFlux, telechargerLogo as telechargerLogoParDefaut, telechargerMiniature, telechargerPageArticle } from './reseau.js';
import { erreur, ouvrirStockage } from './stockage.js';

export { exporterOpml, importerOpml, lireFlux } from './formats.js';
export { telechargerFlux } from './reseau.js';
export { decouvrirFlux } from './decouverte.js';

const INTERVALLE = CADENCES.fluxActualites;
const PAGE = 30;

export function creerMoteur({ dossier, coffre, horloge = Date.now, telecharger = telechargerFlux, decouvrir = decouvrirFlux, resoudre, telechargerImage = telechargerMiniature, telechargerLogo = telechargerLogoParDefaut, telechargerPage = telechargerPageArticle, journal = () => {} }) {
  const base = ouvrirStockage(dossier, horloge, { coffre });
  const publication = creerPublication({ base, horloge, resoudre, telechargerImage, telechargerLogo, telechargerPage });
  const presenterArticle = ({ image, ...article }) => ({ ...article, imageId: publication.identifiantPrive({ id: article.id, lien: article.lien, image }) });
  const publierApres = (action) => (...args) => {
    const resultat = action(...args);
    publication.invalider();
    return resultat;
  };
  let cycle, minuteur, previsualisations = 0;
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
      for (const [id, a] of apercus) if (a.expire <= horloge()) apercus.delete(id);
      if (apercus.size >= 40) apercus.delete(apercus.keys().next().value);
      const id = randomUUID();
      apercus.set(id, { url: flux.url, titre: flux.titre, session, expire: horloge() + 10 * 60_000 });
      return { id, url: flux.url, titre: flux.titre, articles: flux.articles.toSorted((a, b) => (b.date ?? 0) - (a.date ?? 0))
        .slice(0, 5).map(({ titre, date }) => ({ titre, date })) };
    } finally { previsualisations--; }
  }

  function validerApercu(id, session, { titre, categorie }) {
    const a = apercus.get(id);
    if (!a || a.expire <= horloge() || a.session !== session)
      throw erreur(400, 'Vérifiez de nouveau le flux avant de l’ajouter.');
    const resultat = base.abonner([{ url: a.url, titre: titre || a.titre, categorie }]);
    publication.invalider();
    apercus.delete(id);
    return resultat;
  }
  function collecter() {
    if (cycle) return cycle.promesse;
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
            if (!controle.signal.aborted) {
              const document = r ? lireDocumentFlux(r.texte, r.url, horloge()) : null;
              // Origine du site : celle du premier article public (le flux peut être sur un autre nom d'hôte que le site).
              const lienSite = document?.articles.find((a) => a.lien?.startsWith('https://'))?.lien;
              base.enregistrer(source, r, document?.articles ?? [], { logo: document?.logo, site: lienSite && new URL(lienSite).origin });
            }
          } catch (e) {
            if (!controle.signal.aborted) {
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
      if (!controle.signal.aborted) await publication.collecterImages(controle.signal);
      if (!controle.signal.aborted) await publication.collecterLogos(controle.signal);
    }
    cycle = { controle, promesse: effectuer().finally(() => { cycle = null; }) };
    return cycle.promesse;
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

  return {
    abonner: publierApres(base.abonner), configurer: publierApres(base.configurer), supprimer: publierApres(base.supprimer),
    previsualiser, validerApercu, apercuOpml, confirmerOpml, configurerCategorie: publierApres(base.configurerCategorie),
    publication, deplacer: publierApres(base.deplacer),
    reglages: base.reglages, lire: (id) => presenterArticle(base.lire(id)), lister,
    vues: base.vues, ajouterVue: base.ajouterVue, renommerVue: base.renommerVue, supprimerVue: base.supprimerVue,
    marquer: base.marquer, marquerTout: base.marquerTout, compter: base.compter,
    exporter: () => exporterOpml(base.reglages().sources),
    widget() {
      const { sources } = base.reglages();
      if (!sources.length) return null;
      const visibles = sources.filter(source => source.visible && !source.categorieMasquee);
      noterReleve({ mesure: mesureCollecteActualites(visibles), cycle: INTERVALLE }, horloge());
      return { demo: false, sections: [['non-lus', 'Non lus'], ['favoris', 'Favoris'], ['recents', 'Récents']].map(([id, titre]) => ({
        // « Récents » : les derniers articles, lus ou non (repli quand il n'y a rien de non lu).
        id, titre, elements: base.lister({ filtre: id === 'recents' ? 'tous' : id }, 12, 0).map((a) =>
          ({ titre: a.titre, source: a.source, quand: new Date(a.date).toISOString(), lien: a.lien, lu: a.lu })),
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
