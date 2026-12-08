// Recherche de contenus exposés par les apps (point d’extension `recherche` du manifeste).
// Chaque fournisseur ne renvoie que des données déjà publiques de son app ; la durée, le nombre et la taille des textes sont bornés.
export const LONGUEUR_REQUETE_MAX = 100;
const delaiDefaut = 1500, maxParFournisseur = 6, maxTotal = 12;

export function requeteValide(texte) {
  if (typeof texte !== 'string') return null;
  const requete = texte.trim();
  return requete && requete.length <= LONGUEUR_REQUETE_MAX && !texte.includes('\0') ? requete : null;
}

const texteBorne = (valeur, n) => (typeof valeur === 'string' ? valeur.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '');
function lienHttp(valeur) {
  try {
    const u = new URL(valeur);
    return ['http:', 'https:'].includes(u.protocol) && valeur.length <= 2000 ? u.href : null;
  } catch { return null; }
}

// Associe les modules publics actifs qui déclarent `recherche` à leur fournisseur du socle (`registre` : id → type → fournisseur).
// Le rôle public ne charge aucun module.mjs : les fournisseurs vivent donc dans le socle, pas dans les modules. Un module qui
// déclare `recherche` sans fournisseur est ignoré, avec un diagnostic limité à son ID (une seule fois par ID dans `signales`).
export function fournisseursDeclares(modules, registre, journal = () => {}, signales = new Set()) {
  return [...modules].filter(([, m]) => m.portee === 'publique' && m.recherche).flatMap(([id, m]) => {
    const fournisseur = registre[id]?.(m.recherche.type);
    if (!fournisseur && !signales.has(id)) {
      signales.add(id);
      journal('[recherche] Aucun fournisseur de recherche pour le module ' + id + '.');
    }
    return fournisseur ? [fournisseur] : [];
  });
}

// `fournisseurs` : [{ module, type, chercher(requete) → [{ titre, detail?, lien? }] }]. Un fournisseur lent ou en erreur est ignoré
// sans retarder les autres (AbortSignal.any est évité : il retient de la mémoire sur Node 22).
export function creerRechercheContenus({ fournisseurs, delai = delaiDefaut }) {
  return async function chercher(requete) {
    const resultats = await Promise.all(fournisseurs.map(async (f) => {
      let minuterie;
      const limite = new Promise((ok) => { minuterie = setTimeout(() => ok([]), delai); });
      try {
        const liste = await Promise.race([Promise.resolve().then(() => f.chercher(requete)).catch(() => []), limite]);
        return (Array.isArray(liste) ? liste : []).flatMap((r) => {
          const titre = texteBorne(r?.titre, 160);
          return titre ? [{ module: f.module, type: f.type, titre, detail: texteBorne(r.detail, 120), lien: r.lien ? lienHttp(r.lien) : null }] : [];
        }).slice(0, maxParFournisseur);
      } finally { clearTimeout(minuterie); }
    }));
    return { resultats: resultats.flat().slice(0, maxTotal) };
  };
}
