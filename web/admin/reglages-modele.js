export const cleRecherche = (texte) => String(texte).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');

export function correspondRecherche(recherche, ...textes) {
  const mots = cleRecherche(recherche).match(/[\p{L}\p{N}]+/gu) ?? [];
  const contenu = cleRecherche(textes.join(' '));
  return mots.every((mot) => contenu.includes(mot));
}

export function groupesAlphabetiques(entrees, nom, { chiffresFin = false } = {}) {
  const groupes = new Map();
  for (const entree of entrees.toSorted((a, b) => nom(a).localeCompare(nom(b), 'fr', { numeric: true, sensitivity: 'base' }))) {
    const initiale = cleRecherche(nom(entree)).trim().charAt(0).toUpperCase();
    const cle = /^[A-Z]$/.test(initiale) ? initiale : '#';
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push(entree);
  }
  return [...groupes].sort(([a], [b]) => chiffresFin && (a === '#' || b === '#')
    ? Number(a === '#') - Number(b === '#') : a.localeCompare(b, 'fr'));
}

export function emplacementApp(modele, id, pageActuelle) {
  const contient = (page) => page?.elements.some((e) => e.type === 'app' && e.id === id);
  const rang = modele.pages.findIndex(contient);
  const dock = modele.dock.includes(id);
  const dossier = Object.entries(modele.dossiers ?? {}).find(([cle, d]) => d.enfants.includes(id)
    && modele.pages.some((page) => page.elements.some((e) => e.type === 'dossier' && e.id === cle)))?.[1];
  return { page: Boolean(contient(modele.pages[pageActuelle])), dock,
    libelle: rang >= 0 ? `Page ${rang + 1}` : dock ? 'Dock'
      : dossier ? `Dossier « ${dossier.label || dossier.nom || ''} »` : 'Bibliothèque seulement' };
}

export function valeursCategories(modele, compteConteneurs, sombre) {
  const r = modele.reglages;
  return {
    apparence: r.apparence === 'automatique' ? (sombre ? 'Sombre · Auto' : 'Clair · Auto') : r.apparence === 'sombre' ? 'Sombre' : 'Clair',
    pages: String(modele.pages.length),
    accueil: { petit: 'Petit', moyen: 'Moyen', grand: 'Grand' }[r.dock?.taille] ?? 'Moyen',
    apps: String(Object.keys(modele.apps).length),
    conteneurs: String(compteConteneurs),
  };
}
