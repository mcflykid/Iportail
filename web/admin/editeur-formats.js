import { calculerPoussee } from './poussee.js';
import { variantesDeclarees } from '/app/modules-apps.js';
import { FORMATS_WIDGETS, iconeTaille, libelleTaille, trierTailles } from '/app/formats-widgets.js';
import { varianteWidget } from '/app/widgets-variantes.js';
import { widgetReservePrive } from '/app/widgets-visibilite.js';
import { variantesDuWidget } from '/app/variantes-widgets.js';
import { serviceSansDocker, FORMATS_MACHINES, FORMATS_SERVICES, SERVICES_PETIT_ET_MOYEN, conteneurPetitUniquement, conteneurSansApi,
    formatsAppareil, SERVICES_RETIRES_DU_PORTAIL } from '/app/services-modele.js';
import { placeDansCategorie as placePartagee } from './apps-modele.js';
import { COLONNES_ACCUEIL, LIGNES_ACCUEIL } from '/app/accueil-modele.js';
import { cleRecherche } from '/app/bibliotheque.js';
import { ICONE_TV, choixIconesGenerees } from '/app/icones-apps.js';
import { sortirAppDuDossier } from '/app/dossiers.js';

// Les quatre places du Dock sont réservées aux apps ordinaires, avant les icônes fixes.
const GRILLE = { cols: COLONNES_ACCUEIL, lignes: LIGNES_ACCUEIL, dockMax: 5 };
// Tailles autorisées par type de widget (largeur × hauteur en cases), comme les tailles Petit / Moyen / Grand / Énorme.
export const TAILLES_AUTORISEES = {
  ...FORMATS_WIDGETS,
  horloge: [[2, 2]], meteo: [[2, 2], [4, 2], [4, 4]], lecture: [[2, 2], [4, 2], [4, 4], [4, 6]],
  'prive-appareil': [[2, 2], [4, 2]], 'prive-lumieres': [[4, 2], [4, 4]], 'prive-conteneurs': [[4, 4]], 'prive-conteneur': [[2, 2]],
  'prive-conteneurs-sante': [[2, 2], [4, 2], [4, 4], [4, 6]],
  'prive-machines': FORMATS_MACHINES,
  'prive-stats-cpu': [[2, 2], [4, 2], [4, 4]], 'prive-stats-memoire': [[2, 2], [4, 2], [4, 4]],
  'prive-stats-reseau': [[2, 2], [4, 2], [4, 4]], 'prive-stats-disques': [[4, 4], [4, 6]],
  'prive-catalogue': [[2, 2], [4, 2], [4, 4], [4, 6]],
  'prive-stats-temperatures': [[4, 4], [4, 6]], 'prive-stats-temperature-cpu': [[2, 2], [4, 2]],
  'prive-activite': [[4, 2], [4, 4], [4, 6]],
  'prive-stats-freebox': [[4, 2], [4, 4]],
};
// Noms affichés des types de widget (liste « Nouveau widget »).
export const NOMS_TYPES = { horloge: 'Horloge', meteo: 'Météo', lecture: 'En cours sur Plex', sorties: 'Sorties', disques: 'Disques',
  'media-recents': 'Ajouts récents Plex', 'media-livres': 'Ajouts récents Kavita', 'media-classement': 'Classement annuel', 'media-historique': 'Activité Plex',
  'prive-machines': 'Machines',
  'prive-conteneurs': 'Conteneurs', 'prive-conteneurs-sante': 'Santé des conteneurs', 'prive-consommation': 'Consommation', 'prive-lumieres': 'Lumières', 'prive-camera': 'Caméra', 'prive-conteneur': 'Conteneur', 'prive-appareil': 'Appareil réseau',
  'prive-stats-cpu': 'CPU', 'prive-stats-memoire': 'RAM',
  'prive-stats-reseau': 'LAN', 'prive-stats-disques': 'Disque E/S',
  'prive-stats-temperatures': 'Disque température', 'prive-stats-temperature-cpu': 'Température CPU',
  actualites: 'Actualités', 'prive-activite': 'Activité des appareils',
  'prive-stats-freebox': 'Débits Freebox', musique: 'Ajouts récents Musique',
};
// Taille par défaut d'un nouveau widget : la première taille autorisée de son type.
const TAILLES = Object.fromEntries(Object.entries(TAILLES_AUTORISEES).map(([type, liste]) => [type, liste[0]]));

const SERVICES = ['plex', 'kavita', 'tautulli', 'gluetun', 'qbittorrent', 'prowlarr', 'sonarr', 'radarr', 'seerr', 'posterizarr', 'filebrowser', 'dockhand', 'cloudflared', 'beszel', 'synology', 'freebox', 'imprimante', 'playstation', 'xbox', 'appletv', 'crossseed'];
const estInfoServeur = (type) => type.startsWith('prive-');
const ETATS_SOURCE_GALERIE = { privee: 'Réservé à la session privée', non_configuree: 'Source non configurée', panne: 'Source en panne' };

export function choixIconesApps(fichiers, courante, recherche = '') {
  const chemins = new Set(fichiers.map((fichier) => '/assets/icons/' + fichier));
  if (courante && courante !== ICONE_TV && !choixIconesGenerees.some(({ chemin }) => chemin === courante)) chemins.add(courante);
  const terme = cleRecherche(recherche);
  const choix = [{ chemin: ICONE_TV, nom: 'TV' }, ...choixIconesGenerees,
    ...[...chemins].map((chemin) => ({ chemin, nom: chemin.split('/').pop() }))];
  return choix.filter(({ chemin, nom }) => {
    const fichier = chemin.split('/').pop().replace(/(?:-sombre)?(?:-180)?\.(?:svg|png|webp)$/i, '').toLowerCase();
    const id = fichier === 'beszel-agent' ? 'beszelagent' : fichier;
    return id !== 'gluetun' && !SERVICES_RETIRES_DU_PORTAIL.includes(id) &&
      cleRecherche(chemin === ICONE_TV ? 'TV télé television free streaming' : nom).includes(terme);
  });
}

const clone = (x) => structuredClone(x);
const slug = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'element';

// Tailles proposées pour un widget : celles de sa famille qui tiennent dans la grille, plus sa taille actuelle.
const taillesPour = (type, courante, formats = TAILLES_AUTORISEES[type] || [[2, 2], [4, 2], [4, 4]]) => {
  const l = formats.filter(([w, h]) => w <= GRILLE.cols && h <= GRILLE.lignes);
  if (courante && !l.some(([w, h]) => w === courante.w && h === courante.h)) l.push([courante.w, courante.h]);
  return l;
};
// Une pile compte comme « infos serveur » si l'un de ses widgets l'est (elle ne peut alors être que sur une page privée).
// Choix d'un contrôle de taille : [clé, nom, pictogramme], du plus petit au plus grand.
const optionsTailles = (formats) => trierTailles(formats).map(([w, h]) => [`${w}×${h}`, libelleTaille(w, h), iconeTaille(w, h)]);
// Les services enrichis ont leurs propres formats. Les autres servent de synthèse Docker ou API.
const serviceDuConteneur = (nom) => nom === 'cloudflare' ? 'cloudflared' : SERVICES.includes(nom) ? nom : '';
const taillesConteneur = (service, conteneur) => conteneurSansApi({ service, conteneur }) ? [[2, 2]]
  : Object.hasOwn(FORMATS_SERVICES, service) ? FORMATS_SERVICES[service]
  : !service || serviceSansDocker(service) || SERVICES_PETIT_ET_MOYEN.includes(service) ? [[2, 2], [4, 2]] : [[4, 2]];
const taillePourConteneur = (service, courante, conteneur) => taillesConteneur(service, conteneur).find(([w, h]) => courante && w === courante.w && h === courante.h) || taillesConteneur(service, conteneur)[0];
const taillesDeclarees = w => variantesDeclarees(w.type)?.find(v => v.id === (w.config?.variante ?? ''))?.tailles;
const taillesWidget = (w, courante) => {
  const formats = taillesDeclarees(w);
  if (formats) return taillesPour(w.type, courante, formats);
  const variante = varianteWidget(w.type, w.config?.variante);
  if (variante) return taillesPour(w.type, courante, variante.tailles);
  if (w.type === 'prive-appareil') return taillesPour(w.type, courante, formatsAppareil(w.config.appareil));
  if (w.type === 'prive-conteneur' || w.type === 'prive-catalogue'
    && (Object.hasOwn(FORMATS_SERVICES, w.config.service) || conteneurPetitUniquement(w.config))) {
    const liste = w.type === 'prive-catalogue' && conteneurPetitUniquement(w.config) ? [[2, 2]]
      : taillesConteneur(w.config.service, w.config.conteneur);
    // Un ancien widget qui n'a pas une taille permise garde sa taille actuelle en plus, pour pouvoir le ramener à une taille permise.
    return courante && !liste.some(([a, b]) => a === courante.w && b === courante.h) ? [...liste, [courante.w, courante.h]] : liste;
  }
  return taillesPour(w.type, courante);
};
const APPAREILS_RICHES = [['enedis', 'Électricité'], ['freebox', 'Freebox'], ['synology', 'Synology'], ['imprimante', 'Imprimante'], ['playstation', 'PlayStation'], ['xbox', 'Xbox'], ['appletv', 'Apple TV']];
const listeTailles = (w) => taillesDeclarees(w) ?? varianteWidget(w.type, w.config?.variante)?.tailles ??
  (['prive-conteneur', 'prive-catalogue'].includes(w.type) ? taillesWidget(w) : w.type === 'prive-appareil' ? formatsAppareil(w.config.appareil) : TAILLES_AUTORISEES[w.type] || []);
// Tailles possibles : celles du widget ; pour une pile, celles que TOUS ses widgets acceptent.
const taillesPourElement = (modele, type, id, courante) => {
  if (type !== 'pile') return taillesWidget(modele.widgets[id], courante);
  const listes = (modele.piles[id]?.widgets || []).map((m) => (modele.widgets[m] ? listeTailles(modele.widgets[m]) : []));
  const l = (listes.length ? listes[0].filter(([w, h]) => listes.every((x) => x.some(([a, b]) => a === w && b === h))) : []).filter(([w, h]) => w <= GRILLE.cols && h <= GRILLE.lignes);
  if (courante && !l.some(([w, h]) => w === courante.w && h === courante.h)) l.push([courante.w, courante.h]);
  return l;
};

export function planTailleWidget(page, courant, w, h, grille = GRILLE) {
  const cible = { ...courant, w, h };
  const pageAjustee = { ...page, elements: page.elements.map((it) => it === courant ? cible : it) };
  const col = Math.min(courant.col, grille.cols - w), lig = Math.min(courant.lig, grille.lignes - h);
  const plan = calculerPoussee([pageAjustee], cible, { ...grille, origine: 0, destination: 0, col, lig });
  return plan?.[0].map((place) => place.element === cible ? { ...place, element: courant } : place) ?? null;
}

export function taillesContextuelles(modele, { p, pageId, type, id }) {
  if (type !== 'widget' && type !== 'pile') return [];
  if (pageId) p = modele.pages.findIndex((page) => page.id === pageId);
  const courant = modele.pages[p]?.elements.find((it) => it.type === type && it.id === id);
  if (!courant) return [];
  // La rangée de pictogrammes est dessinée par le menu public (web/public/menu-contextuel.js) à partir de cette liste.
  return taillesPourElement(modele, type, id, courant).map(([w, h]) => {
    const coche = w === courant.w && h === courant.h;
    return { w, h, coche, indisponible: !coche && !planTailleWidget(modele.pages[p], courant, w, h) };
  });
}

// Choix de variante du menu contextuel : une entrée par variante, la variante actuelle cochée (widget seul).
export function variantesContextuelles(modele, { p, pageId, type, id }) {
  if (type !== 'widget') return [];
  if (pageId) p = modele.pages.findIndex((page) => page.id === pageId);
  const courant = modele.pages[p]?.elements.find((it) => it.type === type && it.id === id);
  const liste = courant && variantesDuWidget(modele.widgets[id]);
  return liste && liste.options.length > 1 ? liste.options.map((o) => ({ id: o.id, texte: o.nom, coche: o.id === liste.actuelle })) : [];
}

// « Empiler avec… » n'est proposé que s'il existe un widget compatible (même taille, même page).
export function empilableContextuel(modele, { p, pageId, type, id }) {
  if (type !== 'widget') return false;
  if (pageId) p = modele.pages.findIndex((page) => page.id === pageId);
  const courant = modele.pages[p]?.elements.find((it) => it.type === type && it.id === id);
  return Boolean(courant) && modele.pages[p].elements.some((e) => empilagePossible(modele, courant, e, p));
}

// Les deux sorties partagent l’ordre des pages et la limite du stockage.
export function trouverPlaceDeSortie(pages, p, w, h, premierLibre) {
  return pages[p] ? placePartagee(pages, p, w, h, premierLibre) : null;
}

export function sortirAppDepuisDossier(modele, p, id, app, premierLibre) {
  return sortirAppDuDossier(modele, id, app, p, premierLibre(p, 1, 1));
}

export function empilagePossible(modele, source, cible, page) {
  if (source.type !== 'widget' || source === cible || source.w !== cible.w || source.h !== cible.h) return false;
  const membres = cible.type === 'widget' ? [cible.id] : cible.type === 'pile' ? modele.piles[cible.id]?.widgets : null;
  if (!membres?.length || membres.length >= 10 || membres.includes(source.id)) return false;
  return [...membres, source.id].every((id) => {
    const widget = modele.widgets[id];
    return widget && (modele.pages[page].prive || !widgetReservePrive(widget)) &&
      listeTailles(widget).some(([w, h]) => w === source.w && h === source.h);
  });
}

export { GRILLE, TAILLES, SERVICES, estInfoServeur, ETATS_SOURCE_GALERIE, clone, slug, optionsTailles,
    serviceDuConteneur, taillesConteneur, taillePourConteneur, taillesWidget, APPAREILS_RICHES, listeTailles,
    taillesPourElement };
