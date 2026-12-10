// Câblage de la recherche universelle (#743) : registre des fournisseurs du socle et réponse commune des deux routes.
// `GET /api/recherche` n’interroge que les modules publics (sans session) ; `GET /admin/api/prive/recherche` exige une vraie
// session (contrôlée par l’appelant) et ajoute les modules privés actifs qui déclarent `recherche` dans leur manifeste.
import { creerRechercheContenus, fournisseursDeclares, requeteValide } from './recherche-contenus.js';

// Chaque module reçoit uniquement le lecteur que l’hôte lui réserve.
export function creerFournisseursRecherche({ modules = new Map(), services = {} }) {
  return Object.fromEntries([...modules].filter(([, m]) => m.chargerSources).map(([id, m]) => [id, (type) => ({ module: id, type,
    async chercher(requete) { return (await m.chargerSources()).rechercher?.(requete, { ouvrir: services[id] }) ?? []; } })]));
}

export function creerReponseRecherche({ modules, journal, repondreJson, repondreErreur, ...dependances }) {
  const signales = new Set();
  return async function repondre(res, texte, { prive = false } = {}) {
    const requete = requeteValide(texte);
    if (!requete) return repondreErreur(res, 400);
    const registre = creerFournisseursRecherche({ modules, ...dependances });
    const fournisseurs = fournisseursDeclares(modules, registre, journal, signales, { prive });
    return repondreJson(res, 200, await creerRechercheContenus({ fournisseurs })(requete),
      { 'Cache-Control': prive ? 'private, no-store' : 'no-store' });
  };
}
