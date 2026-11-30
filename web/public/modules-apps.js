// L’administration peut masquer une app sans effacer sa place dans la disposition enregistrée.
let actifs = new Set();
export function definirModules(ids) { actifs = new Set(Array.isArray(ids) ? ids : []); }
export function moduleDisponible(id) { return id === 'reglages' || actifs.has(id); }

// Présentation seulement : l’ancien raccourci garde son emplacement stocké mais devient Maison → Énergie.
// Si Maison est déjà placée, on masque l’ancien doublon sans réécrire la disposition enregistrée.
export function redirigerElectriciteHistorique(disposition) {
  const ancienRaccourci = (it) => it.type === 'systeme' && it.id === 'electricite';
  const maisonEnergieDock = disposition.dock.includes('electricite');
  if (!maisonEnergieDock && !disposition.pages.some((page) => page.elements.some(ancienRaccourci))) return disposition;
  const maisonPresente = disposition.dock.includes('maison') || disposition.pages.some((page) =>
    page.elements.some((it) => it.type === 'systeme' && it.id === 'maison'));
  if (maisonPresente) return {
    ...disposition,
    dock: disposition.dock.filter((id) => id !== 'electricite'),
    pages: disposition.pages.map((page) => ({ ...page,
      elements: page.elements.filter((it) => !ancienRaccourci(it)),
    })),
  };
  let aliasUtilise = false;
  const dock = disposition.dock.flatMap((id) => {
    if (id !== 'electricite') return [id];
    if (aliasUtilise) return [];
    aliasUtilise = true;
    return ['maison'];
  });
  const pages = disposition.pages.map((page) => ({ ...page,
    elements: page.elements.flatMap((it) => {
      if (!ancienRaccourci(it)) return [it];
      if (aliasUtilise) return [];
      aliasUtilise = true;
      return [{ ...it, id: 'maison', ancienId: 'electricite', ongletMaison: 'Énergie' }];
    }),
  }));
  return { ...disposition, pages, dock, maisonEnergieDock };
}

// Les anciens raccourcis privés placés dans un dossier gardent leur position quand le module est installé.
export const EQUIPEMENTS_NATIFS = ['freebox', 'synology', 'hp', 'serveur', 'reseau', 'playstation', 'xbox', 'appletv'];
export function avecEquipementsNatifs(disposition) {
  const apps = { ...disposition.apps };
  for (const id of EQUIPEMENTS_NATIFS) {
    if (apps[id] && moduleDisponible(id)) apps[id] = { ...apps[id], systeme: id };
  }
  // Certaines anciennes dispositions ont rangé la DeskJet sous l’identifiant générique « imprimante ».
  if (moduleDisponible('hp') && /\bdeskjet\b/i.test(apps.imprimante?.label ?? '')) {
    apps.imprimante = { ...apps.imprimante, systeme: 'hp' };
  }
  return { ...disposition, apps };
}
