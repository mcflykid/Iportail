// Câblage de la recherche universelle (#743) : registre des fournisseurs du socle et réponse commune des deux routes.
// `GET /api/recherche` n’interroge que les modules publics (sans session) ; `GET /admin/api/prive/recherche` exige une vraie
// session (contrôlée par l’appelant) et ajoute les modules privés actifs qui déclarent `recherche` dans leur manifeste.
import { creerRechercheContenus, fournisseursDeclares, requeteValide } from './recherche-contenus.js';

const normaliser = (texte) => String(texte).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Registre par ID de module : seules les données déjà servies par l’app sont lues. Le fournisseur d’une app vit dans son
// sources.mjs (`rechercher(requete, { ouvrir })`), que le rôle public charge sans ouvrir module.mjs ; `services[id]` ouvre le
// service que l’hôte réserve à l’app. Les fournisseurs encore rangés dans le socle suivent (étape 6 de l’étude).
export function creerFournisseursRecherche({ modules = new Map(), services = {}, suiviServices }) {
  const desApps = Object.fromEntries([...modules].filter(([, m]) => m.chargerSources).map(([id, m]) => [id, (type) => ({ module: id, type,
    async chercher(requete) { return (await m.chargerSources()).rechercher?.(requete, { ouvrir: services[id] }) ?? []; } })]));
  return {
    ...desApps,
    // Services suivis par la supervision : privé, jamais servi sans session. `cible` désigne la fiche du service.
    serveur: (type) => ({ module: 'serveur', type, chercher(requete) {
      const mots = normaliser(requete).split(/\s+/).filter(Boolean);
      return (suiviServices?.lire().services ?? []).filter((s) => mots.every((m) => normaliser(s.nom).includes(m)))
        .map((s) => ({ titre: s.nom, detail: s.disponible ? 'Disponible' : 'Indisponible', cible: s.id }));
    } }),
  };
}

export function creerReponseRecherche({ modules, journal, repondreJson, repondreErreur, ...dependances }) {
  const registre = creerFournisseursRecherche({ modules, ...dependances }), signales = new Set();
  return async function repondre(res, texte, { prive = false } = {}) {
    const requete = requeteValide(texte);
    if (!requete) return repondreErreur(res, 400);
    const fournisseurs = fournisseursDeclares(modules, registre, journal, signales, { prive });
    return repondreJson(res, 200, await creerRechercheContenus({ fournisseurs })(requete),
      { 'Cache-Control': prive ? 'private, no-store' : 'no-store' });
  };
}
