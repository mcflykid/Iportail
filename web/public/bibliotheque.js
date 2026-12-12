import { el, svg } from './dom.js';

const ordre = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
export const cleRecherche = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

// Une même sélection alimente la recherche, la bibliothèque et les récentes du Dock.
export function appsVisibles(d, { session = false, privees = false } = {}) {
  if (session && privees) return Object.entries(d.apps);
  const publiques = new Set(d.dock), priveesSeules = new Set();
  const appWidget = (id) => d.widgets[id]?.config?.app;
  for (const page of d.pages) for (const it of page.elements) {
    const ensemble = page.prive ? priveesSeules : publiques;
    if (it.type === 'app') ensemble.add(it.id);
    if (it.type === 'dossier') for (const id of d.dossiers[it.id]?.enfants ?? []) ensemble.add(id);
    if (!page.prive) continue;
    if (it.type === 'widget') ensemble.add(appWidget(it.id));
    if (it.type === 'pile') for (const id of d.piles?.[it.id]?.widgets ?? []) ensemble.add(appWidget(id));
  }
  return Object.entries(d.apps).filter(([id, app]) =>
    publiques.has(id) || app.bibliothequePublique === true && !priveesSeules.has(id));
}

// Catégories automatiques (comme la bibliothèque d'iPadOS : on ne les choisit pas). Une app inconnue va dans « Autres ».
// Apps natives : le champ « categorie » de leur manifeste, recopié ici pour ne pas ajouter de route (le rôle public ne reçoit
// aucun manifeste). test/bibliotheque-categories.test.js refuse tout écart avec les manifestes. Réglages n'a pas de manifeste.
export const CATEGORIES_NATIVES = {
  Appareils: ['atelier3d', 'freebox', 'hp', 'serveur', 'synology'],
  Information: ['actualites', 'calendrier', 'meteo', 'notifications'],
  'Jeux et médias': ['appletv', 'musique', 'playstation', 'xbox'],
  Maison: ['maison'],
  Utilitaires: ['airvpn', 'appstore', 'fichiers', 'guide', 'horloge', 'reglages'],
};
// Services externes : pas de manifeste, liste tenue ici.
const SERVICES = {
  Appareils: ['freebox', 'synology', 'hp', 'imprimante'],
  'Jeux et médias': ['plex', 'kavita', 'seerr', 'tautulli', 'agregarr', 'posterizarr'],
  Maison: ['homeassistant'],
  Automatisation: ['sonarr', 'radarr', 'prowlarr', 'profilarr', 'qbittorrent'],
  Serveur: ['admin'],
};
export const CATEGORIES = ['Appareils', 'Information', 'Jeux et médias', 'Maison', 'Utilitaires', 'Automatisation', 'Serveur']
  .map((nom) => [nom, [...(SERVICES[nom] ?? []), ...(CATEGORIES_NATIVES[nom] ?? []).map((id) => 'systeme:' + id)]]);
export function categoriser(liste) {   // liste : [[id, app]] → [{ nom, apps }]
  const groupes = new Map([...CATEGORIES.map(([nom]) => [nom, []]), ['Autres', []]]);
  for (const entree of liste) {
    const [id, app] = entree;
    const categorie = id.startsWith('systeme:') && groupes.has(app.categorie) ? app.categorie
      : CATEGORIES.find(([, ids]) => ids.includes(id))?.[0] ?? 'Autres';
    groupes.get(categorie).push(entree);
  }
  return [...groupes].filter(([, apps]) => apps.length).map(([nom, apps]) => ({ nom, apps }));
}

// Seule l’activité du visiteur persiste. Les anciennes clés mélangeaient tous les comptes.
const CLE_USAGE = 'nexus-usage-apps-visiteur', CLE_RECENTES = 'nexus-apps-recentes-visiteur';
let prive = null;
export function reinitialiserHistoriqueApps(session) {
  prive = session ? { usage: {}, recentes: [] } : null;
  try {
    localStorage.removeItem('nexus-usage-apps');
    localStorage.removeItem('nexus-apps-recentes');
  } catch { /* Stockage facultatif. */ }
}

function lireUsage() {
  if (prive) return prive.usage;
  try { return JSON.parse(localStorage.getItem(CLE_USAGE) || '{}') || {}; } catch { return {}; }
}
export function compterOuverture(href) {
  if (typeof href !== 'string' || !href) return;
  const usage = lireUsage();
  usage[href] = (Number(usage[href]) || 0) + 1;
  const gardes = Object.entries(usage).sort(([, a], [, b]) => b - a).slice(0, 40);   // borne : 40 apps suivies
  const compteurs = Object.fromEntries(gardes);
  if (prive) { prive.usage = compteurs; return; }
  try { localStorage.setItem(CLE_USAGE, JSON.stringify(compteurs)); } catch { /* stockage indisponible : pas de suggestions */ }
}
export function suggestions(toutes, usage = lireUsage(), nombre = 4) {
  return toutes.filter(([, app]) => usage[app.href] > 0)
    .sort(([, a], [, b]) => usage[b.href] - usage[a.href]).slice(0, nombre);
}

function lireRecentes() {
  if (prive) return prive.recentes;
  try {
    const ids = JSON.parse(localStorage.getItem(CLE_RECENTES) || '[]');
    return Array.isArray(ids) ? ids.slice(0, 12).filter((id) => typeof id === 'string') : [];
  } catch { return []; }
}
export function noterAppRecente(id) {
  const ids = [id, ...lireRecentes().filter((autre) => autre !== id)].slice(0, 12);
  if (prive) { prive.recentes = ids; return; }
  try { localStorage.setItem(CLE_RECENTES, JSON.stringify(ids)); } catch { /* stockage indisponible */ }
}
export function appsRecentes(autorisees, epinglees, ids = lireRecentes()) {
  return [...new Set(ids)].filter((id) => autorisees.has(id) && !epinglees.includes(id)).slice(0, 3);
}

export function classerApps(apps, recherche = '') {
  const texte = cleRecherche(recherche);
  const toutes = Object.entries(apps).filter(([, app]) => cleRecherche(app.label).includes(texte))
    .sort(([a, x], [b, y]) => Number(cleRecherche(y.label).startsWith(texte)) -
      Number(cleRecherche(x.label).startsWith(texte)) || ordre.compare(x.label, y.label) || a.localeCompare(b));
  const recentes = toutes.filter(([, app]) => app.ajoutee > 0)
    .sort(([, a], [, b]) => b.ajoutee - a.ajoutee).slice(0, 8);
  return { toutes, recentes };
}

export function groupesAlphabetiques(toutes) {
  const parLettre = new Map();
  for (const entree of toutes) {
    const initiale = cleRecherche(entree[1].label).charAt(0).toUpperCase();
    const lettre = /^[A-Z]$/.test(initiale) ? initiale : '#';
    if (!parLettre.has(lettre)) parLettre.set(lettre, []);
    parLettre.get(lettre).push(entree);
  }
  return new Map([...parLettre].sort(([a], [b]) => (a === '#') - (b === '#') || ordre.compare(a, b)));
}

export function bibliotheque(apps, rang, icone, placer) {
  // Le champ de recherche identifie aussi la bibliothèque.
  const recherche = el('input', { type: 'search', 'aria-label': 'Rechercher une app', placeholder: 'Bibliothèque d’apps', autocomplete: 'off' });
  const champ = el('label', { classe: 'biblio-recherche verre-reflet' }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('circle', { cx: 11, cy: 11, r: 6.5 }), svg('path', { d: 'M16 16l4.5 4.5' })), recherche);
  const annuler = el('button', { type: 'button', classe: 'biblio-annuler', texte: 'Annuler', hidden: true });
  const resultats = el('div', { classe: 'bibliotheque-resultats' });
  const statut = el('p', { classe: 'bibliotheque-statut', role: 'status' });
  const section = el('section', { classe: 'page bibliotheque', 'aria-label': 'Bibliothèque d’apps', 'data-bibliotheque': rang },
    el('div', { classe: 'bibliotheque-contenu' }, el('div', { classe: 'biblio-barre' }, champ, annuler), statut, resultats));
  function tuileDe([id, app]) {
    const tuile = icone(app, id, placer ? () => placer(id) : null);
    tuile.setAttribute('data-biblio-app', id);          // repère pour le menu contextuel (« Ajouter à l'écran d'accueil »)
    if (placer) {
      tuile.setAttribute('data-app-bibliotheque', id);
      tuile.setAttribute('aria-label', 'Placer ' + app.label);
    }
    return tuile;
  }
  // Bloc façon iPadOS : 3 icônes qui se lancent d'un toucher + un bloc de 4 petites icônes qui ouvre le groupe complet.
  // Avec 4 apps ou moins, elles sont toutes lançables directement.
  function bloc(titre, liste, ouvrir) {
    const directes = liste.length > 4 ? liste.slice(0, 3) : liste;
    const reste = liste.length > 4 ? liste.slice(3) : [];
    const cases = directes.map(tuileDe);
    if (reste.length) cases.push(el('button', { type: 'button', classe: 'biblio-mini', 'aria-label': `Voir tout : ${titre} (${liste.length} apps)`,
      onclick: ouvrir }, reste.slice(0, 4).map(([id, app]) => icone(app, id).querySelector('.tuile'))));
    return el('section', { classe: 'biblio-bloc' + (ouverte === titre ? ' ouverte' : ''), 'aria-label': titre },
      el('div', { classe: 'biblio-bloc-grille verre-reflet' }, cases),
      el('button', { type: 'button', classe: 'biblio-bloc-nom', 'aria-expanded': String(ouverte === titre), texte: titre, onclick: ouvrir }));
  }
  function listeApps(liste) {
    return el('ul', { classe: 'biblio-liste' }, liste.map((entree) => el('li', {}, tuileDe(entree))));
  }
  function alphabetique(toutes, filtre) {
    const groupes = filtre ? new Map() : groupesAlphabetiques(toutes);
    const sections = new Map([...groupes].map(([lettre, apps]) => [lettre,
      el('section', { classe: 'biblio-lettre' }, el('h3', { texte: lettre }), listeApps(apps))]));
    const liste = el('div', { classe: 'biblio-defilement', tabindex: 0, 'aria-label': 'Liste des apps' },
      filtre ? listeApps(toutes) : [...sections.values()]);
    const index = filtre ? null : el('nav', { classe: 'biblio-index', 'aria-label': 'Index alphabétique' },
      [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'].map((lettre) => el('button', { type: 'button', texte: lettre,
        disabled: !sections.has(lettre), 'aria-label': lettre === '#' ? 'Aller aux autres caractères' : 'Aller à ' + lettre,
        onclick: () => {
          const cible = sections.get(lettre);
          liste.scrollTop += cible.getBoundingClientRect().top - liste.getBoundingClientRect().top;
        } })));
    return el('div', { classe: 'biblio-alphabetique' }, liste, index);
  }
  let ouverte = null, ouvertAlpha = false;   // catégorie dépliée ; vue alphabétique (champ de recherche touché)
  function afficher() { dessiner(); dispatchEvent(new Event('bibliotheque-rendue')); }   // les pastilles d'état se reposent après chaque rendu
  function dessiner() {
    section.querySelector('.biblio-ouverte')?.remove();
    const { toutes, recentes } = classerApps(apps, recherche.value);
    const cherche = Boolean(recherche.value.trim());
    annuler.hidden = !ouvertAlpha;
    section.classList.toggle('biblio-en-recherche', ouvertAlpha);
    statut.textContent = toutes.length ? '' : 'Aucune app trouvée.';
    if (!toutes.length) { resultats.replaceChildren(); return; }
    if (ouvertAlpha) { resultats.replaceChildren(alphabetique(toutes, cherche)); return; }
    const cats = categoriser(toutes);
    const suivant = cats.find((g) => g.nom === ouverte);
    const frequentes = suggestions(toutes);
    const basculer = (nom) => () => { ouverte = ouverte === nom ? null : nom; afficher(); };
    const blocs = [
      ...(frequentes.length ? [bloc('Suggestions', frequentes, basculer('Suggestions'))] : []),
      ...(recentes.length ? [bloc('Ajoutées récemment', recentes.slice(0, 8), basculer('Ajoutées récemment'))] : []),
      ...cats.map((g) => bloc(g.nom, g.apps, basculer(g.nom))),
    ];
    const complet = ouverte === 'Suggestions' ? frequentes : ouverte === 'Ajoutées récemment' ? recentes : suivant?.apps;
    resultats.replaceChildren(el('div', { classe: 'biblio-blocs' }, blocs));
    if (ouverte && complet) {
      const defilement = section.scrollTop;
      const fermerOuverte = () => {
        const titre = ouverte;
        ouverte = null;
        afficher();
        section.scrollTop = defilement;
        [...resultats.querySelectorAll('.biblio-bloc-nom')].find((bouton) => bouton.textContent === titre)?.focus({ preventScroll: true });
      };
      const dossier = el('div', { classe: 'biblio-ouverte', role: 'dialog', 'aria-label': ouverte, onclick: (e) => { if (!e.target.closest('.app')) fermerOuverte(); },
        onkeydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); fermerOuverte(); } } },
      el('h2', { classe: 'biblio-ouverte-titre', texte: ouverte }), el('div', { classe: 'bibliotheque-grille' }, complet.map(tuileDe)));
      section.append(dossier);
      section.scrollTop = 0;
      dossier.tabIndex = -1; dossier.focus({ preventScroll: true });
    }
  }
  function annulerRecherche() {
    recherche.value = '';
    ouvertAlpha = false;
    afficher();
    section.querySelector('.biblio-fermer')?.focus({ preventScroll: true });
  }
  recherche.addEventListener('input', afficher);
  // Comme la recherche d’iPadOS : Entrée ouvre l’app quand la recherche n’en montre plus qu’une (revue du 8 décembre 2026).
  recherche.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || !recherche.value.trim()) return;
    const trouvees = resultats.querySelectorAll('[data-biblio-app]');
    if (trouvees.length !== 1) return;
    e.preventDefault();
    trouvees[0].click();
  });
  recherche.addEventListener('focus', () => {
    if (ouvertAlpha) return;
    ouverte = null;
    ouvertAlpha = true;
    afficher();
  });
  annuler.addEventListener('click', annulerRecherche);
  section.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    e.preventDefault();
    section.querySelector('.biblio-fermer')?.click();
  });
  section.addEventListener('bibliotheque-quittee', () => {
    if (!ouvertAlpha && !ouverte) return;
    recherche.value = '';
    ouvertAlpha = false;
    ouverte = null;
    afficher();
    section.scrollTop = 0;
  });
  afficher();
  return section;
}
