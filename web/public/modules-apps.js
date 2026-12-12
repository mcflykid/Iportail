import { dockFixe } from './accueil-modele.js';
import { chargerScriptModule } from './chargement-modules.js';

// L’administration peut masquer une app sans effacer sa place dans la disposition enregistrée.
let actifs = new Set();
export function definirModules(ids) { actifs = new Set(Array.isArray(ids) ? ids : []); }
export function moduleDisponible(id) { return id === 'reglages' || actifs.has(id); }

// Seules les entrées servies dans le répertoire du module peuvent être chargées par la bibliothèque.
let interfaces = new Map();
export function definirInterfacesModules(liste) {
  interfaces = new Map(Object.entries(liste ?? {}).filter(([id, ui]) => {
    if (!/^[a-z][a-z0-9-]*$/.test(id) || !ui) return false;
    const actionsValides = (actions) => !actions || (typeof actions === 'object' && !Array.isArray(actions)
      && Object.keys(actions).length <= 8 && Object.entries(actions).every(([nom, appelants]) =>
        /^[a-z][a-zA-Z0-9]{0,39}$/.test(nom) && Array.isArray(appelants) && appelants.length > 0 && appelants.length <= 8
        && new Set(appelants).size === appelants.length && appelants.every(appelant => /^[a-z][a-z0-9-]{0,47}$/.test(appelant))));
    if ((ui.actionsModules !== true && ui.actions) || !actionsValides(ui.actions)) return false;
    const base = '/app/modules/' + id + '/';
    const local = (chemin, extension) => typeof chemin === 'string' && chemin.startsWith(base)
      && extension.test(chemin.slice(base.length));
    return local(ui.script, /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.js$/)
      && (!ui.feuille || local(ui.feuille, /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.css$/))
      && (!ui.icone || local(ui.icone, /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:jpg|png|webp)$/));
  }));
}
export const interfaceModule = id => interfaces.get(id);
// Même identifiant que dans la bibliothèque, distinct d’un raccourci personnalisé de même nom.
export const cleAppDock = (type, id) => type === 'systeme' && !dockFixe(id) ? 'systeme:' + id : id;
export const idSystemeDock = (cle) => typeof cle === 'string' && cle.startsWith('systeme:') ? cle.slice(8) : null;

export const idsInterfacesModules = () => [...interfaces.keys()];

// Appel étroit d’une action d’un module actif, publiée pour l’appelant par son manifeste.
// L’action reçoit seulement une source de DOM, une autorisation réévaluée et un petit objet de données.
export async function executerActionModule(fournisseur, action, { appelant, source, autorise, surFermeture, donnees = {} } = {}) {
  if (!moduleDisponible(fournisseur) || !moduleDisponible(appelant) || !/^[a-z][a-z0-9-]*$/.test(fournisseur ?? '')
    || !/^[a-z][a-z0-9-]*$/.test(appelant ?? '') || !/^[a-z][a-zA-Z0-9]{0,39}$/.test(action ?? '')
    || typeof Element === 'undefined' || !(source instanceof Element) || typeof autorise !== 'function' || !autorise()) return null;
  const ui = interfaceModule(fournisseur), appelantUI = interfaceModule(appelant);
  if (!ui?.actionsModules || !appelantUI?.actionsModules || !ui.actions?.[action]?.includes(appelant)) return null;
  if ((surFermeture !== undefined && typeof surFermeture !== 'function')
    || !donnees || Object.getPrototypeOf(donnees) !== Object.prototype || Object.keys(donnees).length > 4
    || Object.entries(donnees).some(([cle, valeur]) => !/^[a-z][a-zA-Z0-9]{0,31}$/.test(cle)
      || (typeof valeur !== 'string' && typeof valeur !== 'number' && typeof valeur !== 'boolean')
      || (typeof valeur === 'string' && valeur.length > 128))) return null;
  const autoriseEncore = () => moduleDisponible(fournisseur) && moduleDisponible(appelant) && autorise();
  if (!autoriseEncore()) return null;
  const module = await chargerScriptModule(fournisseur, ui.script);
  if (!autoriseEncore()) return null;
  const executer = module.actions?.[action];
  if (typeof executer !== 'function') return null;
  return executer({ source, autorise: autoriseEncore, surFermeture, donnees: { ...donnees } });
}

// Widgets déclarés par les manifestes, par identifiant de placement : { module, script, feuille }. Envoyés par le serveur
// avec la disposition autorisée pour la session.
let widgetsModules = {};
export function definirWidgetsModules(liste) {
  widgetsModules = Object.fromEntries(Object.entries(liste ?? {}).filter(([type, m]) => {
    if (!/^[a-z][a-z0-9-]*$/.test(type) || !m || !/^[a-z][a-z0-9-]*$/.test(m.module)) return false;
    const base = '/app/modules/' + m.module + '/';
    return typeof m.script === 'string' && m.script.startsWith(base) && /^widgets\/[a-z][a-z0-9-]*\.js$/.test(m.script.slice(base.length))
      && (!m.feuille || (typeof m.feuille === 'string' && m.feuille.startsWith(base) && /^(?:widgets\/)?[a-z][a-z0-9-]*\.css$/.test(m.feuille.slice(base.length))));
  }));
}
export function widgetDuModule(type) {
  const declaration = Object.hasOwn(widgetsModules, type) ? widgetsModules[type] : null;
  return declaration && moduleDisponible(declaration.module) ? declaration : null;
}

export function widgetsDeGalerie() {
  return Object.entries(widgetsModules).filter(([type, m]) => m?.formats && type === m.id && moduleDisponible(m.module))
    .map(([, m]) => m);
}

export function variantesDeclarees(type) {
  const m = widgetDuModule(type);
  return m?.formats && [{ id: '', nom: m.nom, tailles: m.formats },
    ...m.variantes.map(v => ({ id: v.id, nom: v.nom, tailles: v.formats }))];
}

// Modules sans icône d’app (comme sur iPadOS) : leurs commandes vivent ailleurs. Les places enregistrées sont conservées, masquées.
export const SANS_ICONE = new Set(['appletv']);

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

// Présentation seulement : l’app Réseau a été fusionnée dans Freebox (rubrique « Réseau »).
// Chaque ancien emplacement garde sa place :
//  - si Freebox est déjà placée (Dock, page ou dossier), le doublon Réseau est masqué ;
//  - sinon le premier emplacement Réseau devient Freebox et ouvre directement la rubrique Réseau.
// La disposition enregistrée n’est jamais réécrite : l’éditeur et le serveur gardent l’identifiant historique.
export function redirigerReseauHistorique(disposition) {
  const estReseau = (it) => it.type === 'systeme' && it.id === 'reseau';
  const estFreebox = (it) => it.type === 'systeme' && it.id === 'freebox';
  const dock = disposition.dock ?? [], dossiers = disposition.dossiers ?? {}, apps = disposition.apps ?? {};
  const pages = disposition.pages ?? [];
  const dansDossier = (id) => Object.values(dossiers).some((d) => d.enfants?.includes(id));
  const reseauPlace = dock.includes('reseau') || dansDossier('reseau') || pages.some((p) => p.elements.some(estReseau));
  if (!reseauPlace && !apps.reseau) return disposition;
  let alias = dock.includes('freebox') || dansDossier('freebox') || pages.some((p) => p.elements.some(estFreebox));
  let freeboxReseauDock = false, rubriqueApp = false;
  const nouveauDock = dock.flatMap((id) => {
    if (id !== 'reseau') return [id];
    if (alias) return [];
    alias = freeboxReseauDock = true;
    return ['freebox'];
  });
  const nouvellesPages = pages.map((page) => ({ ...page, elements: page.elements.flatMap((it) => {
    if (!estReseau(it)) return [it];
    if (alias) return [];
    alias = true;
    return [{ ...it, id: 'freebox', ancienId: 'reseau', rubriqueFreebox: 'Réseau' }];
  }) }));
  const videsParMigration = new Set();
  const nouveauxDossiers = Object.fromEntries(Object.entries(dossiers).map(([id, dossier]) => {
    if (!dossier.enfants?.includes('reseau')) return [id, dossier];
    const enfants = dossier.enfants.flatMap((enfant) => {
      if (enfant !== 'reseau') return [enfant];
      if (alias) return [];
      alias = rubriqueApp = true;
      return ['freebox'];
    });
    if (!enfants.length) videsParMigration.add(id);
    return [id, { ...dossier, enfants }];
  }));
  const { reseau: ancienneApp, ...autresApps } = apps;
  const nouvellesApps = { ...autresApps };
  if (rubriqueApp || (freeboxReseauDock && !autresApps.freebox)) {
    // Dans un dossier, l’icône garde celle de l’ancienne app tant que Freebox n’a pas sa propre entrée.
    nouvellesApps.freebox = { ...(autresApps.freebox ?? ancienneApp ?? {}), label: 'Freebox', systeme: 'freebox', ...(rubriqueApp ? { rubriqueFreebox: 'Réseau' } : {}) };
  }
  return { ...disposition, dock: nouveauDock, apps: nouvellesApps, dossiers: nouveauxDossiers, freeboxReseauDock,
    pages: nouvellesPages.map((page) => ({ ...page, elements: page.elements.filter((it) => !(it.type === 'dossier' && videsParMigration.has(it.id))) })) };
}

// Les anciens raccourcis privés placés dans un dossier gardent leur position quand le module est installé.
const EQUIPEMENTS_NATIFS = ['freebox', 'synology', 'hp', 'serveur', 'playstation', 'xbox', 'appletv'];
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
