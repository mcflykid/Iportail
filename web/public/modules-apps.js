// L’administration peut masquer une app sans effacer sa place dans la disposition enregistrée.
let actifs = new Set();
export function definirModules(ids) { actifs = new Set(Array.isArray(ids) ? ids : []); }
export function moduleDisponible(id) { return id === 'reglages' || actifs.has(id); }

// Les anciens raccourcis privés placés dans un dossier gardent leur position quand le module est installé.
export const EQUIPEMENTS_NATIFS = ['freebox', 'synology'];
export function avecEquipementsNatifs(disposition) {
  const apps = { ...disposition.apps };
  for (const id of EQUIPEMENTS_NATIFS) {
    if (apps[id] && moduleDisponible(id)) apps[id] = { ...apps[id], systeme: id };
  }
  return { ...disposition, apps };
}

// L’icône historique conserve son identifiant, sa place et ses personnalisations.
export const ENTREE_IMPRIMANTE = '/imprimante';
export function sansRaccourciImprimante(d) {
  if (d.apps.imprimante?.href !== ENTREE_IMPRIMANTE) return d;
  const { imprimante, ...apps } = d.apps;
  return { ...d, apps, dock: d.dock.filter(id => id !== 'imprimante'),
    dossiers: Object.fromEntries(Object.entries(d.dossiers).map(([id, dossier]) => [id, {
      ...dossier, enfants: dossier.enfants.filter(app => app !== 'imprimante'),
    }])),
    pages: d.pages.map(page => ({ ...page, elements: page.elements.filter(it => it.type !== 'app' || it.id !== 'imprimante') })),
  };
}
