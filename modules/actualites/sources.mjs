// Point de branchement « sources » d’Actualités (docs/etude/architecture-modules.md, § 5.2 et 5.3) : lectures sans écriture
// que le socle appelle. Le rôle public n’ouvre jamais module.mjs mais charge ce fichier : il ne fait que lire la publication
// (déjà servie aux visiteurs) ; aucune écriture, aucun accès réseau ni disque de son propre chef.
import { actualitesDemo, applicationDemo, articleDemo, chercherPublication, recherchePublication } from './serveur/publication.js';

// Démonstration sans moteur ouvert : aperçu du widget, vue de l’app, article, et recherche dans la vue de l’app.
export { actualitesDemo, applicationDemo, articleDemo, chercherPublication, recherchePublication } from './serveur/publication.js';

// Fournisseur de la recherche universelle ⌘K (manifeste : « recherche »). `ouvrir` donne le moteur que l’hôte réserve à
// l’app, ou rien : la recherche porte alors sur la démonstration. Seules les données déjà publiées sont lues.
export async function rechercher(requete, { ouvrir } = {}) {
  const service = await ouvrir?.();
  const recherche = recherchePublication(new URLSearchParams({ recherche: requete }));
  const donnees = service ? await service.lister(true, recherche) : chercherPublication(applicationDemo, recherche);
  return donnees.articles.map((a) => ({ titre: a.titre, detail: a.source, lien: a.lien }));
}

// Les deux adresses du lecteur n’exposent que la publication. Le moteur privé reste derrière ouvrir().
export async function lirePublique({ chemin, parametres, ouvrir }) {
  const article = /^\/article\/([a-f0-9]{24})$/.exec(chemin);
  if (!article && chemin !== '/') return null;
  const publication = await ouvrir?.();
  if (ouvrir && !publication) throw Object.assign(new Error(), { statut: 503 });
  if (article) return publication ? publication.lire(article[1]) : articleDemo(article[1]);
  const vueApp = parametres.get('vue') === 'app';
  const recherche = vueApp && parametres.has('recherche') ? recherchePublication(parametres) : undefined;
  if (publication) return publication.lister(vueApp, recherche);
  return recherche ? chercherPublication(applicationDemo, recherche) : vueApp ? applicationDemo : actualitesDemo;
}

export async function lireImagePublique({ id, ouvrir }) {
  const publication = await ouvrir?.();
  return publication?.image(id) ?? null;
}
