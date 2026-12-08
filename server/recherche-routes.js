// Câblage de la recherche universelle (#743) : registre des fournisseurs du socle et réponse commune des deux routes.
// `GET /api/recherche` n’interroge que les modules publics (sans session) ; `GET /admin/api/prive/recherche` exige une vraie
// session (contrôlée par l’appelant) et ajoute les modules privés actifs qui déclarent `recherche` dans leur manifeste.
import { creerRechercheContenus, fournisseursDeclares, requeteValide } from './recherche-contenus.js';

const normaliser = (texte) => String(texte).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Registre par ID de module : seules les données déjà servies par l’app sont lues. Le rôle public ne charge aucun module.mjs,
// les fournisseurs vivent donc dans le socle.
export function creerFournisseursRecherche({ ouvrirActualites, suiviServices }) {
  return {
    actualites: (type) => ({ module: 'actualites', type, async chercher(requete) {
      const publication = await import('./actualites/publication.js');
      const service = await ouvrirActualites();
      const recherche = publication.recherchePublication(new URLSearchParams({ recherche: requete }));
      const donnees = service ? await service.moteur.publication.lister(true, recherche)
        : publication.chercherPublication(publication.applicationDemo, recherche);
      return donnees.articles.map((a) => ({ titre: a.titre, detail: a.source, lien: a.lien }));
    } }),
    // Services suivis par la supervision : privé, jamais servi sans session. `cible` désigne la fiche du service.
    serveur: (type) => ({ module: 'serveur', type, chercher(requete) {
      const mots = normaliser(requete).split(/\s+/).filter(Boolean);
      return (suiviServices?.lire().services ?? []).filter((s) => mots.every((m) => normaliser(s.nom).includes(m)))
        .map((s) => ({ titre: s.nom, detail: s.disponible ? 'Disponible' : 'Indisponible', cible: s.id }));
    } }),
  };
}

export function creerReponseRecherche({ modules, journal, repondreJson, repondreErreur, ...dependances }) {
  const registre = creerFournisseursRecherche(dependances), signales = new Set();
  return async function repondre(res, texte, { prive = false } = {}) {
    const requete = requeteValide(texte);
    if (!requete) return repondreErreur(res, 400);
    const fournisseurs = fournisseursDeclares(modules, registre, journal, signales, { prive });
    return repondreJson(res, 200, await creerRechercheContenus({ fournisseurs })(requete),
      { 'Cache-Control': prive ? 'private, no-store' : 'no-store' });
  };
}
