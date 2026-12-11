// Câblage de la recherche universelle (#743) : registre des fournisseurs du socle et réponse commune des deux routes.
// `GET /api/recherche` n’interroge que les modules publics (sans session) ; `GET /admin/api/prive/recherche` exige une vraie
// session (contrôlée par l’appelant) et ajoute les modules privés actifs qui déclarent `recherche` dans leur manifeste.
import { signalLectureModule } from './lectures-modules.js';
import { creerRechercheContenus, fournisseursDeclares, requeteValide } from './recherche-contenus.js';

// Chaque module reçoit uniquement le lecteur que l’hôte lui réserve.
export function creerFournisseursRecherche({ modules = new Map() }) {
  return Object.fromEntries([...modules].filter(([, m]) => m.chargerSources).map(([id, m]) => [id, (type) => ({ module: id, type,
    async chercher(requete) {
      const signal = signalLectureModule(m);
      const sources = await m.chargerSources();
      if (signal.aborted || modules.get(id) !== m) return [];
      const resultat = await sources.rechercher?.(requete, { ouvrir: m.lecture, signal });
      return !signal.aborted && modules.get(id) === m ? resultat ?? [] : [];
    } })]));
}

export function creerReponseRecherche({ modules, journal, repondreJson, repondreErreur, lireAppsMasquees = () => [] }) {
  const signales = new Set();
  return async function repondre(res, texte, { prive = false } = {}) {
    const requete = requeteValide(texte);
    if (!requete) return repondreErreur(res, 400);
    const registre = creerFournisseursRecherche({ modules });
    const fournisseurs = fournisseursDeclares(modules, registre, journal, signales, { prive });
    const masquees = new Set(lireAppsMasquees());
    const visibles = fournisseurs.filter(fournisseur => !masquees.has(fournisseur.module));
    return repondreJson(res, 200, await creerRechercheContenus({ fournisseurs: visibles })(requete),
      { 'Cache-Control': prive ? 'private, no-store' : 'no-store' });
  };
}
