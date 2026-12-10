// Point de branchement « sources » d’Actualités (docs/etude/architecture-modules.md, § 5.2 et 5.3) : lectures sans écriture
// que le socle appelle. Le rôle public n’ouvre jamais module.mjs mais charge ce fichier : il ne fait que lire la publication
// (déjà servie aux visiteurs) ; aucune écriture, aucun accès réseau ni disque de son propre chef.
import { applicationDemo, chercherPublication, recherchePublication } from './serveur/publication.js';

// Démonstration sans moteur ouvert : aperçu du widget, vue de l’app, article, et recherche dans la vue de l’app.
export { actualitesDemo, applicationDemo, articleDemo, chercherPublication, recherchePublication } from './serveur/publication.js';

// Fournisseur de la recherche universelle ⌘K (manifeste : « recherche »). `ouvrir` donne le moteur que l’hôte réserve à
// l’app, ou rien : la recherche porte alors sur la démonstration. Seules les données déjà publiées sont lues.
export async function rechercher(requete, { ouvrir } = {}) {
  const service = await ouvrir?.();
  const recherche = recherchePublication(new URLSearchParams({ recherche: requete }));
  const donnees = service ? await service.moteur.publication.lister(true, recherche) : chercherPublication(applicationDemo, recherche);
  return donnees.articles.map((a) => ({ titre: a.titre, detail: a.source, lien: a.lien }));
}
