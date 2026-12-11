// Modèle partagé par la projection serveur et le navigateur.
export const COLONNES_ACCUEIL = 14;
export const LIGNES_ACCUEIL = 7;
export function widgetsAujourdHui(disposition, privees = false) {
  const ids = disposition.reglages.aujourdhui ?? [];
  if (privees) return ids.filter((id) => Object.hasOwn(disposition.widgets, id));
  const publics = new Set();
  for (const page of disposition.pages) {
    if (page.prive) continue;
    for (const it of page.elements) {
      if (it.type === 'widget') publics.add(it.id);
      if (it.type === 'pile') for (const id of disposition.piles?.[it.id]?.widgets ?? []) publics.add(id);
    }
  }
  // Retirer un widget de sa page privée ne suffit jamais à le publier dans Aujourd’hui.
  return ids.filter((id) => Object.hasOwn(disposition.widgets, id) &&
    !disposition.widgets[id].type.startsWith('prive-') && publics.has(id));
}

export const ICONES_PROFILS = Object.freeze({ grille: '▦', maison: '⌂', famille: '♧', etoile: '☆' });
export const PROFIL_TOUT = Object.freeze({ id: 'tout', nom: 'Tout', icone: 'grille', public: true, pages: Object.freeze([]) });

function profilsVisibles(d, session) {
  return (d.profils ?? [PROFIL_TOUT]).filter((p) => session || p.public);
}

export function pagesSelonProfil(d, { session = false, privees = false, profil = 'tout' } = {}) {
  const pages = d.pages.map((p, i) => ({ p, i })).filter(({ p }) => !p.prive || session && privees);
  const selection = profilsVisibles(d, session).find((p) => p.id === profil && p.id !== 'tout');
  if (!selection) return pages;
  const choisies = pages.filter(({ p }) => selection.pages.includes(p.id));
  return choisies.length ? choisies : pages;
}

export function nouvelIdentifiant(prefixe, elements) {
  const ids = new Set(elements.map((p) => p.id));
  let id;
  do {
    const octets = crypto.getRandomValues(new Uint8Array(16));
    id = prefixe + '-' + Array.from(octets, (o) => o.toString(16).padStart(2, '0')).join('');
  } while (ids.has(id));
  return id;
}

export const dockFixe = (id) => id === 'appstore' || id === 'reglages';

// Réglages est accessible en visiteur. L’App Store forme avec lui le groupe des icônes fixes en session.
export function iconesDock(dock, { appStoreVisible = false } = {}) {
  const apps = dock.filter((id) => id !== 'boutique' && !dockFixe(id));
  return [...apps.slice(0, 5), ...(appStoreVisible ? ['appstore'] : []), 'reglages'];
}
