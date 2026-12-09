// Article complet (#872) : contrôle des flux et lecture des pages, pendant la collecte.
// Bornes : 24 pages par cycle, deux à la fois, 8 s et 2 Mio par page (transport de reseau.js).
// Un site qui répond 429 ou 503 n’est plus sollicité avant la fin de l’attente demandée (comme le Retry-After
// par domaine de FreshRSS), et cette pause ne compte pas comme un échec de l’article.
import { extraireArticle, fluxDejaComplet } from './extraction.js';

const PAR_CYCLE = 24;
const SIMULTANES = 2;
const MAX_PAUSES = 200;

export function creerCompletude({ base, telechargerArticle, resoudre, horloge }) {
  const pauses = new Map();

  async function lirePage(lien, annulation) {
    const hote = new URL(lien).hostname;
    if (pauses.get(hote) > horloge()) throw Object.assign(new Error('Site en pause.'), { passager: true });
    try { return await telechargerArticle(lien, { resoudre, annulation }); }
    catch (e) {
      if (e?.reessayerApres !== undefined) {
        if (pauses.size >= MAX_PAUSES) pauses.delete(pauses.keys().next().value);
        pauses.set(hote, horloge() + e.reessayerApres);
        e.passager = true;
      }
      throw e;
    }
  }

  const controler = (articles, annulation) => fluxDejaComplet(articles, { telecharger: (lien) => lirePage(lien, annulation) });

  async function extraire(annulation) {
    const file = base.extractionsEnAttente(PAR_CYCLE);
    let suivant = 0;
    async function traiter() {
      while (!annulation.aborted && suivant < file.length) {
        const article = file[suivant++];
        let blocs = null, definitif = true, pause = false;
        try {
          const page = await lirePage(article.lien, annulation);
          blocs = page ? extraireArticle(page.texte, page.url) : null;
        } catch (e) {
          // Adresse refusée : définitif. Délai, coupure, erreur du site : un second essai au cycle suivant.
          pause = e?.passager === true;
          definitif = e?.statut === 400;
        }
        if (!annulation.aborted && !pause) base.noterExtraction(article.id, blocs, { definitif });
      }
    }
    await Promise.all(Array.from({ length: Math.min(SIMULTANES, file.length) }, traiter));
  }

  return { controler, extraire };
}
