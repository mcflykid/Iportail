import { FORMATS_WIDGETS, iconeTaille, libelleTaille, trierTailles } from '/app/formats-widgets.js';
import { definirModules, redirigerElectriciteHistorique, redirigerReseauHistorique } from '/app/modules-apps.js';
import { FONDS_LIVRES, FOND_ARDOISE, FOND_PRIVE, estFondPrive, fondLivre } from '/app/fonds-livres.js';
import { construireAvecSourcesReelles } from '/app/rafraichissement.js';
import { lireCsrf } from '/app/connexion.js';
import { fabriquerWidget } from '/app/widgets.js';
import { FUSEAU_DEFAUT, NOMS_SERVEURS, VARIANTES_WIDGETS, VILLES_DEFAUT, varianteWidget, villeDuFuseau } from '/app/widgets-variantes.js';
import { widgetReservePrive } from '/app/widgets-visibilite.js';
import { configPourVariante, tailleAdaptee, variantesDuWidget } from '/app/variantes-widgets.js';
import { serviceSansDocker, FORMATS_MACHINES, FORMATS_SERVICES, SERVICES_PETIT_ET_MOYEN, conteneurPetitUniquement, formatsAppareil,
  MESURES_WIDGET, MESURES_WIDGET_DEFAUT, SERVICES_DOCKER_SEUL, SERVICES_RETIRES_DU_PORTAIL, adresseLocale, modeReseauWidget } from '/app/services-modele.js';
import { calculerPoussee, placementsValides } from './poussee.js';
import { couleurDuGroupe, descriptionWidget } from './galerie-widgets.js';
import { identifiantUnique as idUnique, placeDansCategorie as placePartagee, retirerAppDeLaDisposition } from './apps-modele.js';
// Éditeur visuel façon iOS, directement sur la vraie page : icônes qui tremblent, glisser-déposer d'une page à l'autre, « − ».
// Tout est validé de nouveau par le serveur à l'enregistrement. Seule la page est publique ou privée.
import { creerGroupeMinuteurs, el, svg } from '/app/dom.js';
import { preparerEditionPortrait, projeterPage, restituerEditionPortrait } from '/app/grille-accueil.js';
import { $, dimensionsGrille, grillePleine, appliquerFond, rendre, majPoints, allerPage, prendreMaintienAccueil, fabriquerElementPage, filtrerPagesMasquees, lirePagesMasquees, memoriserPagesMasquees, peindreApercuFond, peintureFond, pageCourante, pageReelle, colonnesAffichees, lignesGrille } from '/app/affichage.js';
import { dockFixe, iconesDock as dockAffiche, nouvelIdentifiant } from '/app/accueil-modele.js';
import { cleRecherche } from '/app/bibliotheque.js';
import { ICONE_TV, choixIconesGenerees, imageIconeApp } from '/app/icones-apps.js';
import { reinitialiserAccueil } from '/app/reinitialiser.js';
import { ajouterAppAuDossier, ouvrirDialogueDossier, renommerDossier, sortirAppDuDossier } from '/app/dossiers.js';
import { installerRecherche } from '/app/recherche.js';
import { api } from '/app/connexion.js';
import { creerFenetre } from '/admin/app/fenetre-reglages.js';
import { creerPersonnaliser } from './personnaliser.js';
import { fusionnerBrouillon } from './brouillon-disposition.js';
import { bordFeuille, groupe, horsRectangle, interrupteur, menuChoix, piloterFeuille, rangee, segmente } from './composants-ios.js';

// Les quatre places du Dock sont réservées aux apps ordinaires, avant les icônes fixes.
const GRILLE = { cols: 12, lignes: 16, dockMax: 5 };      // maximum ; le nombre réellement affiché (10 ou 12) vient de colonnesAffichees()
// Tailles autorisées par type de widget (largeur × hauteur en cases), comme les tailles Petit / Moyen / Grand / Énorme.
export const TAILLES_AUTORISEES = {
  ...FORMATS_WIDGETS,
  horloge: [[2, 2]], meteo: [[2, 2], [4, 2], [4, 4]], lecture: [[2, 2], [4, 2], [4, 4], [4, 6]],
  'prive-appareil': [[2, 2], [4, 2]], 'prive-consommation': [[2, 2], [4, 2]], 'prive-lumieres': [[4, 2], [4, 4]], 'prive-conteneurs': [[4, 4]], 'prive-conteneur': [[2, 2], [4, 2], [4, 4]],   // affichage Moyen de base (CPU, RAM, RX, TX sur une ligne)
  'prive-conteneurs-sante': [[2, 2], [4, 2], [4, 4], [4, 6]],
  'prive-machines': FORMATS_MACHINES,
  'prive-stats-cpu': [[2, 2], [4, 2], [4, 4]], 'prive-stats-memoire': [[2, 2], [4, 2], [4, 4]],
  'prive-stats-reseau': [[2, 2], [4, 2], [4, 4]], 'prive-stats-disques': [[4, 4], [4, 6]],
  'prive-catalogue': [[2, 2], [4, 2], [4, 4], [4, 6]],
  'prive-stats-temperatures': [[4, 4], [4, 6]], 'prive-stats-temperature-cpu': [[2, 2], [4, 2]],
  actualites: [[2, 2], [4, 2], [4, 4], [4, 6]], 'prive-activite': [[4, 2], [4, 4], [4, 6]],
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
  'prive-stats-freebox': 'Débits Freebox',
};
// Taille par défaut d'un nouveau widget : la première taille autorisée de son type.
const TAILLES = Object.fromEntries(Object.entries(TAILLES_AUTORISEES).map(([type, liste]) => [type, liste[0]]));
let conteneursInfos = [];                                        // { nom, etat } lus sur le serveur (Docker)
let conteneursConnus = [];                                       // noms des conteneurs, lus sur le serveur (Docker)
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
  const l = formats.filter(([w]) => w <= colonnesAffichees());
  if (courante && !l.some(([w, h]) => w === courante.w && h === courante.h)) l.push([courante.w, courante.h]);
  return l;
};
// Une pile compte comme « infos serveur » si l'un de ses widgets l'est (elle ne peut alors être que sur une page privée).
// Choix d'un contrôle de taille : [clé, nom, pictogramme], du plus petit au plus grand.
const optionsTailles = (formats) => trierTailles(formats).map(([w, h]) => [`${w}×${h}`, libelleTaille(w, h), iconeTaille(w, h)]);
// Les services enrichis ont leurs propres formats. Les autres servent de synthèse Docker ou API.
const SANS_API = new Set(['beszel', 'crossseed', 'filebrowser', 'homeassistant']);
const serviceDuConteneur = (nom) => nom === 'cloudflare' ? 'cloudflared' : SERVICES.includes(nom) ? nom : '';
const taillesConteneur = (service, conteneur) => conteneurPetitUniquement({ service, conteneur }) ? [[2, 2]]
  : Object.hasOwn(FORMATS_SERVICES, service) ? FORMATS_SERVICES[service]
  : !service || SANS_API.has(service) || serviceSansDocker(service) || SERVICES_PETIT_ET_MOYEN.includes(service) ? [[2, 2], [4, 2]] : [[4, 2]];
const taillePourConteneur = (service, courante, conteneur) => taillesConteneur(service, conteneur).find(([w, h]) => courante && w === courante.w && h === courante.h) || taillesConteneur(service, conteneur)[0];
const taillesWidget = (w, courante) => {
  const variante = varianteWidget(w.type, w.config?.variante);
  if (variante) return taillesPour(w.type, courante, variante.tailles);
  if (w.type === 'prive-appareil') return taillesPour(w.type, courante, formatsAppareil(w.config.appareil));
  if (w.type === 'prive-conteneur' || w.type === 'prive-catalogue'
    && (Object.hasOwn(FORMATS_SERVICES, w.config.service) || conteneurPetitUniquement(w.config))) {
    const liste = taillesConteneur(w.config.service, w.config.conteneur);
    // Un ancien widget qui n'a pas une taille permise garde sa taille actuelle en plus, pour pouvoir le ramener à une taille permise.
    return courante && !liste.some(([a, b]) => a === courante.w && b === courante.h) ? [...liste, [courante.w, courante.h]] : liste;
  }
  return taillesPour(w.type, courante);
};
const APPAREILS_RICHES = [['enedis', 'Électricité'], ['freebox', 'Freebox'], ['synology', 'Synology'], ['imprimante', 'Imprimante'], ['playstation', 'PlayStation'], ['xbox', 'Xbox'], ['appletv', 'Apple TV']];
const listeTailles = (w) => varianteWidget(w.type, w.config?.variante)?.tailles ??
  (['prive-conteneur', 'prive-catalogue'].includes(w.type) ? taillesWidget(w) : w.type === 'prive-appareil' ? formatsAppareil(w.config.appareil) : TAILLES_AUTORISEES[w.type] || []);
// Tailles possibles : celles du widget ; pour une pile, celles que TOUS ses widgets acceptent.
const taillesPourElement = (modele, type, id, courante) => {
  if (type !== 'pile') return taillesWidget(modele.widgets[id], courante);
  const listes = (modele.piles[id]?.widgets || []).map((m) => (modele.widgets[m] ? listeTailles(modele.widgets[m]) : []));
  const l = (listes.length ? listes[0].filter(([w, h]) => listes.every((x) => x.some(([a, b]) => a === w && b === h))) : []).filter(([w]) => w <= colonnesAffichees());
  if (courante && !l.some(([w, h]) => w === courante.w && h === courante.h)) l.push([courante.w, courante.h]);
  return l;
};

export function taillesContextuelles(modele, { p, pageId, type, id }) {
  if (type !== 'widget' && type !== 'pile') return [];
  if (pageId) p = modele.pages.findIndex((page) => page.id === pageId);
  const courant = modele.pages[p]?.elements.find((it) => it.type === type && it.id === id);
  if (!courant) return [];
  // La rangée de pictogrammes est dessinée par le menu public (web/public/menu-contextuel.js) à partir de cette liste.
  return taillesPourElement(modele, type, id, courant).map(([w, h]) => ({ w, h, coche: w === courant.w && h === courant.h }));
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

function decomposerCouleur(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map((v) => parseInt(v, 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min, l = (max + min) / 2;
  if (!delta) return [0, 0, Math.round(l * 100)];
  const angle = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return [Math.round((angle * 60 + 360) % 360), Math.round(delta / (1 - Math.abs(2 * l - 1)) * 100), Math.round(l * 100)];
}

function composerCouleur(h, s, l) {
  const saturation = s / 100, luminosite = l / 100;
  const a = saturation * Math.min(luminosite, 1 - luminosite);
  return '#' + [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    const composante = luminosite - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * composante).toString(16).padStart(2, '0');
  }).join('');
}

export function lancerEditeur({ disposition, brouillon, privees: priveesDepart = false, nomAdministrateur, surFin, verrouiller, ouvrirCentreNotifications, surVue = () => {}, surMenu = () => {}, actionInitiale, demarrerEnEdition = false, pageReglages, surChoixPrivees = () => {}, surVerrou = () => {}, surRepriseBrouillon = () => {} }) {
  let modele = clone(disposition); modele.piles ??= {};
  let enregistree = clone(disposition);
  let projectionPortrait, colonnesProjection, annulerGlisser, pousseeModifiee = false;
  const cfg = () => ({ ...GRILLE, cols: colonnesAffichees(),
    lignes: enEdition && !grillePleine() ? GRILLE.lignes : lignesGrille() }), F = () => modele;

  function adapterModele() {
    const { portrait, cols } = dimensionsGrille();
    const projeter = portrait || enEdition && cols < GRILLE.cols;
    if (projectionPortrait && (!projeter || colonnesProjection !== cols)) {
      modele = restituerEditionPortrait(modele, projectionPortrait);
      projectionPortrait = null;
    }
    if (projeter && !projectionPortrait) {
      projectionPortrait = preparerEditionPortrait(modele, cols);
      colonnesProjection = cols;
    }
    // Le passage portrait <-> paysage change la forme du modèle : les anciens pas ne seraient plus compatibles.
    if ((projectionPortrait ? colonnesProjection : 0) !== projectionHistorique) reinitialiserHistorique();
  }

  // ---------- Historique pas à pas (annuler ↶ / rétablir ↷) ----------
  // On garde une copie du modèle après chaque changement ; annuler/rétablir se déplace dans cette liste.
  // Le plus simple et le plus sûr : redessiner() compare le modèle à la dernière copie et ajoute un pas seulement s'il a changé,
  // donc aucune des dizaines de fonctions qui modifient le modèle n'a besoin de connaître l'historique.
  let historique = [{ copie: JSON.stringify(modele), modifie: false }], rangHistorique = 0, projectionHistorique = 0;
  const HISTORIQUE_MAX = 100;
  function majHistorique() {
    if (!boutonAnnuler) return;
    boutonAnnuler.hidden = !(changements() || rangHistorique < historique.length - 1);
    boutonPas.disabled = rangHistorique === 0 && !changements();
    boutonRetablir.disabled = rangHistorique >= historique.length - 1;
  }
  function reinitialiserHistorique() {
    historique = [{ copie: JSON.stringify(modele), modifie }]; rangHistorique = 0; projectionHistorique = projectionPortrait ? colonnesProjection : 0;
    majHistorique();
  }
  function noterChangement() {
    const copie = JSON.stringify(modele);
    if (copie === historique[rangHistorique].copie) return;
    historique.length = rangHistorique + 1;
    historique.push({ copie, modifie });
    if (historique.length > HISTORIQUE_MAX) historique.shift();
    rangHistorique = historique.length - 1;
    majHistorique();
  }
  function pasHistorique(sens) {
    const rang = rangHistorique + sens;
    if (rang < 0 || rang >= historique.length) return false;
    annulerGlisser?.();
    rangHistorique = rang;
    modele = JSON.parse(historique[rang].copie);
    modifie = historique[rang].modifie;
    redessiner();
    personnalisation.rafraichir();
    majHistorique();
    msg.textContent = sens < 0 ? 'Modification annulée.' : 'Modification rétablie.';
    return true;
  }
  let privees = priveesDepart;                               // commutateur de Réglages : afficher les pages privées
  let modifie = false, brouillonRepris = false, dialogueBrouillon;
  const brouillonDisponible = () => Boolean(brouillon && !brouillonRepris);
  let masquees = lirePagesMasquees(), visibiliteModifiee = false;
  const changements = () => modifie || visibiliteModifiee;
  let enEdition = false, quitte = false;           // « édition » = mode tremblement ; la fenêtre Réglages peut être ouverte sans lui
  let ressources = { icones: [], fonds: [] };
  const barre = el('header', { id: 'barre' });
  const panneau = el('dialog', { id: 'panneau', closedby: 'any', 'aria-labelledby': 'panneau-titre' });
  const dialogueFond = el('dialog', { classe: 'dialogue-fond', 'aria-labelledby': 'titre-dialogue-fond' });
  const dialoguePages = el('dialog', { classe: 'dialogue-pages', 'aria-labelledby': 'titre-dialogue-pages' });
  let rafraichirPages;
  const feuille = piloterFeuille(panneau, () => panneau.replaceChildren());
  const msg = el('span', { classe: 'barre-msg', role: 'status' });
  const marquer = () => { modifie = true; boutonAnnuler.hidden = false; msg.textContent = ''; };
  // Le dock est commun aux deux formats : on écrit toujours les deux.
  const dockOrdinaire = () => F().dock.filter((id) => !dockFixe(id));
  const dockPlein = () => dockOrdinaire().length >= cfg().dockMax - 1;
  const insererDansDock = (id) => F().dock.splice(dockOrdinaire().length, 0, id);
  const setDock = (liste) => { modele.dock = [...liste]; };
  const pageEstPrivee = (p) => F().pages[p]?.prive === true;
  const widgetExigePrive = (widget) => widgetReservePrive(widget);
  const appPrivee = (id) => adresseLocale(modele.apps[id]?.href);
  const estElementPrive = (type, id) => (type === 'systeme' && ['maison', 'fichiers'].includes(id))
    || (type === 'app' && appPrivee(id))
    || (type === 'dossier' && modele.dossiers[id]?.enfants.some(appPrivee))
    || (type === 'widget' && widgetExigePrive(modele.widgets[id]))
    || (type === 'pile' && (modele.piles[id]?.widgets || []).some((m) => widgetExigePrive(modele.widgets[m])));
  const taillesDe = (type, id, courante) => taillesPourElement(modele, type, id, courante);

  // ---------- Géométrie ----------
  function libre(p, col, lig, w, h, ignorer) {
    if (col < 0 || lig < 0 || col + w > cfg().cols || lig + h > cfg().lignes) return false;
    return !F().pages[p].elements.some((o) => o !== ignorer && col < o.col + o.w && o.col < col + w && lig < o.lig + o.h && o.lig < lig + h);
  }
  function premierLibre(p, w, h, ignorer = null) {
    for (let l = 0; l + h <= cfg().lignes; l++) for (let c = 0; c + w <= cfg().cols; c++) if (libre(p, c, l, w, h, ignorer)) return { col: c, lig: l };
    return null;
  }
  function placeDansCategorie(p, w, h) {
    if (w > cfg().cols || h > cfg().lignes) return null;
    return trouverPlaceDeSortie(F().pages, p, w, h, premierLibre);
  }
  // Redimensionnement tolérant : l'élément reste où il est s'il y a la place ; sinon il se déplace vers la première place libre de la page.
  function placeRedim(p, it, w, h) {
    if (libre(p, it.col, it.lig, w, h, it)) return { col: it.col, lig: it.lig };
    return premierLibre(p, w, h, it);
  }
  // Un widget est « déjà placé » s'il est sur une page ou dans une pile.
  const dejaPlace = (type, id) => F().pages.some((pg) => pg.elements.some((e) => e.type === type && e.id === id)) || (type === 'widget' && Object.values(modele.piles).some((pl) => pl.widgets.includes(id)));
  const appPlacee = (id) => dejaPlace('app', id) || F().dock.includes(id) || Object.values(modele.dossiers).some((d) => d.enfants.includes(id));

  function planifier(it, origine, destination, col, lig) {
    const prochain = calculerPoussee(F().pages, it, {
      ...cfg(), origine, destination, col, lig,
      estPrive: (e) => estElementPrive(e.type, e.id),
    });
    if (!prochain) return null;
    // Une largeur adaptée à l’écran doit aussi rester valide dans la disposition enregistrée.
    if (projectionPortrait) {
      for (const [q, places] of prochain.entries()) {
        if (places.every(({ element, col: c, lig: l }) =>
          F().pages[q].elements.includes(element) && element.col === c && element.lig === l) &&
          places.length === F().pages[q].elements.length) continue;
        const canoniques = places.map((place) => {
          const taille = projectionPortrait.tailles.get(place.element);
          return taille && taille.affichee === place.element.w && taille.h === place.element.h
            ? { ...place, element: { ...place.element, w: taille.w } } : place;
        });
        if (!placementsValides(canoniques, GRILLE.cols, GRILLE.lignes)) return null;
      }
    }
    return prochain;
  }

  function appliquerPoussee(plan, it, p, q) {
    const nombrePousses = plan.reduce((total, places, i) => total + places.filter(({ element, col, lig }) =>
      element !== it && (!F().pages[i].elements.includes(element) || col !== element.col || lig !== element.lig)).length, 0);
    const changes = plan.map((places, i) => places.length !== F().pages[i].elements.length ||
      places.some(({ element, col, lig }) => !F().pages[i].elements.includes(element) || col !== element.col || lig !== element.lig));
    if (!changes.some(Boolean)) return false;
    plan.forEach((places, i) => {
      if (!changes[i]) return;
      F().pages[i].elements = places.map(({ element, col, lig }) => Object.assign(element, { col, lig }));
    });
    pousseeModifiee = true;
    marquer();
    const position = plan[q].find(({ element }) => element === it);
    const caseFinale = `colonne ${position.col + 1}, ligne ${position.lig + 1}.`;
    const autres = nombrePousses > 1 ? ` ${nombrePousses} autres éléments déplacés.`
      : nombrePousses === 1 ? ' Un autre élément déplacé.' : '';
    msg.textContent = (q === p ? 'Déplacé en ' : `Placé sur la page ${q + 1}, `) + caseFinale + autres;
    return true;
  }

  function placementAutomatique(it, p, q) {
    const pos = premierLibre(q, it.w, it.h, p === q ? it : null);
    const direct = pos && planifier(it, p, q, pos.col, pos.lig);
    if (direct) return direct;
    if (estElementPrive(it.type, it.id) && !pageEstPrivee(q)) return null;
    const { cols, lignes } = cfg();
    for (let lig = 0; lig + it.h <= lignes; lig++) {
      for (let col = 0; col + it.w <= cols; col++) {
        const plan = planifier(it, p, q, col, lig);
        if (plan) return plan;
      }
    }
    return null;
  }

  function placer(type, id, w = 1, h = 1, p = Math.min(pageReelle(), F().pages.length - 1), pos) {
    if (type === 'app' ? appPlacee(id) : dejaPlace(type, id) || type === 'systeme' && F().dock.includes(id)) return false;
    if (estElementPrive(type, id) && !pageEstPrivee(p)) { msg.textContent = 'Cet élément exige une page privée.'; return false; }
    const it = { type, id, w, h };
    const plan = pos ? planifier(it, null, p, pos.col, pos.lig) : placementAutomatique(it, null, p);
    if (!plan) { msg.textContent = 'Pas de place sur cette page. Choisissez une autre page ou libérez de l’espace.'; return false; }
    appliquerPoussee(plan, it, null, p);
    redessiner(F().pages[p].id);
    return true;
  }

  // Ajout d'un conteneur depuis Réglages : crée le widget et le place sur la première page privée qui a de la place.
  // ---------- Réglages > Conteneurs : retrait et réglage d'un widget de conteneur ----------
  const widgetDuConteneur = (nom) => Object.entries(modele.widgets).find(([, w]) => w.type === 'prive-conteneur' && w.config.conteneur === nom) || null;
  function retirerConteneur(nom) {
    const t = widgetDuConteneur(nom); if (!t) return null;
    return retirerWidgetConteneurs(t[0]);
  }
  function retirerWidgetConteneurs(id) {
    if (Object.values(modele.piles).some((pl) => pl.widgets.includes(id))) return 'Ce widget est dans une pile : sortez-le de la pile avant de le retirer.';
    for (const pg of F().pages) pg.elements = pg.elements.filter((x) => !(x.type === 'widget' && x.id === id));
    delete modele.widgets[id];
    marquer(); redessiner(); return null;
  }
  // Nom affiché et service (API) d'un conteneur ; la taille s'adapte (Moyen avec API, Petit sans) si la place le permet.
  function reglerConteneur(nom, { label, service, app }) {
    const t = widgetDuConteneur(nom); if (!t) return 'Conteneur introuvable.';
    const [k, w] = t;
    const lab = String(label || '').trim().slice(0, 60);
    if (!lab) return 'Le nom affiché est requis.';
    const deplacements = [];
    for (let q = 0; q < F().pages.length; q++) {
      const e = F().pages[q].elements.find((x) => x.type === 'widget' && x.id === k);
      if (!e) continue;
      const [rw, rh] = taillePourConteneur(service, e, nom);   // on garde la taille actuelle si elle reste permise
      if (e.w === rw && e.h === rh) continue;
      const pg = F().pages[q], reste = pg.elements.filter((x) => x !== e);
      const pos = libre(q, e.col, e.lig, rw, rh, e) ? { col: e.col, lig: e.lig } : (() => { const tmp = pg.elements; pg.elements = reste; const r = premierLibre(q, rw, rh); pg.elements = tmp; return r; })();
      if (!pos) return 'Pas de place sur sa page pour la nouvelle taille : libérez de l’espace d’abord.';
      deplacements.push([e, { w: rw, h: rh, ...pos }]);
    }
    for (const [element, position] of deplacements) Object.assign(element, position);
    w.label = lab; w.config = { ...w.config, conteneur: nom }; if (service) w.config.service = service; else delete w.config.service;
    if (app) w.config.app = app; else delete w.config.app;   // site de référence : un toucher sur le widget l'ouvre   // on garde les autres réglages (réseau cumul/débit, app à ouvrir)
    marquer(); redessiner(); return null;
  }
  async function enregistrerWidgetConteneurs(id, label) {
    const widget = modele.widgets[id];
    if (!widget) return 'Widget introuvable.';
    const nom = label === null ? null : label.trim().slice(0, 60);
    if (nom === '') return 'Le nom affiché est requis.';
    const precedent = clone(modele);
    const projectionPrecedente = projectionPortrait;
    const modifieAvant = modifie;
    if (nom === null) {
      const erreur = retirerWidgetConteneurs(id);
      if (erreur) return erreur;
    } else {
      widget.label = nom;
      marquer(); redessiner();
    }
    const resultat = await sauver();
    if (resultat.ok || quitte) return resultat.message;
    modele = precedent; projectionPortrait = projectionPrecedente; modifie = modifieAvant;
    boutonAnnuler.hidden = !modifie;
    redessiner();
    return resultat.message;
  }
  const pageDuConteneur = (nom) => {
    const t = widgetDuConteneur(nom); if (!t) return null;
    const q = F().pages.findIndex((pg) => pg.elements.some((x) => x.type === 'widget' && x.id === t[0]));
    return q < 0 ? null : { rang: F().pages.slice(0, q + 1).filter((x, i) => privees || !x.prive || i === q).length, privee: pageEstPrivee(q) };
  };

  function placerWidgetDetecte(k, widget, [lw, lh]) {
    let p = F().pages.findIndex((pg, i) => pageEstPrivee(i) && premierLibre(i, lw, lh));
    if (p < 0) {                                                  // pas de place : on crée une nouvelle page privée
      F().pages.push({ id: nouvelIdentifiant('page', F().pages), elements: [], prive: true }); p = F().pages.length - 1;
    }
    modele.widgets[k] = widget;
    F().pages[p].elements.push({ type: 'widget', id: k, ...premierLibre(p, lw, lh), w: lw, h: lh });
    marquer(); redessiner();
    return null;
  }

  function ajouterConteneur(nom, service, label = nom) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(nom)) return 'Nom invalide (lettres, chiffres, point, tiret, tiret bas).';
    if (Object.values(modele.widgets).some((w) => w.type === 'prive-conteneur' && w.config.conteneur === nom)) return 'Ce conteneur a déjà un widget.';

    return placerWidgetDetecte(idUnique('ctr-' + slug(nom), modele.widgets),
      { type: 'prive-conteneur', label, config: { conteneur: nom, ...(service ? { service } : {}) } }, taillesConteneur(service, nom)[0]);
  }

  function ajouterAppareilDetecte(id) {
    const nom = APPAREILS_RICHES.find(([cle]) => cle === id)?.[1];
    if (!nom || Object.values(modele.widgets).some(w => w.type === 'prive-appareil' && w.config.appareil === id)) return 'Appareil déjà ajouté ou inconnu.';
    return placerWidgetDetecte(idUnique('materiel-' + id, modele.widgets),
      { type: 'prive-appareil', label: nom, config: { appareil: id } }, formatsAppareil(id)[0]);
  }

  function dossierEnEdition(p, id, depuis, renommer = false) {
    const dossier = modele.dossiers[id];
    if (!dossier || document.querySelector('dialog[open]')) return;
    const message = el('p', { classe: 'dossier-message', role: 'status' });
    const champ = el('input', { type: 'text', value: dossier.label, maxlength: 40, required: true, 'aria-label': 'Nom du dossier' });
    const effacer = el('button', { type: 'button', 'aria-label': 'Effacer le nom', texte: '×',
      onclick: () => { champ.value = ''; champ.focus(); } });
    const appliquerNom = () => {
      if (!renommerDossier(modele, id, champ.value)) return false;
      dialog.setAttribute('aria-label', dossier.label);
      if (dossier.label !== ancienNom) { ancienNom = dossier.label; marquer(); redessiner(); }
      return true;
    };
    let ancienNom = dossier.label;
    const titre = el('form', { classe: 'dossier-nom', onsubmit: (e) => {
      e.preventDefault();
      message.textContent = appliquerNom() ? 'Nom du dossier modifié.' : 'Nom de dossier requis.';
    } }, champ, effacer, el('button', { type: 'submit', 'aria-label': 'Valider le nom', texte: '✓' }));
    const sortir = (app) => {
      if (!sortirAppDepuisDossier(modele, p, id, app, premierLibre)) {
        message.textContent = 'Aucune place disponible sur cette page.'; return;
      }
      dialog.close(); marquer(); redessiner();
      msg.textContent = 'App sortie sur cette page.';
    };
    const grille = el('div', { classe: 'dossier-grille' }, dossier.enfants.map((idApp) => {
      const app = modele.apps[idApp];
      const icone = el('div', { classe: 'app dossier-app' },
        el('span', { classe: 'tuile', 'aria-hidden': 'true' }, imageIconeApp(app.icone, { draggable: 'false' }, { id: idApp })),
        el('span', { classe: 'etiquette', texte: app.label }),
        el('button', { type: 'button', classe: 'retirer', 'aria-label': 'Sortir ' + app.label, texte: '−',
          onclick: () => sortir(idApp) }));
      icone.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !e.isPrimary || e.target.closest('button')) return;
        const { clientX: x, clientY: y, pointerId } = e;
        let fantome;
        icone.setPointerCapture(pointerId);
        const bouger = (ev) => {
          if (ev.pointerId !== pointerId || !fantome && Math.hypot(ev.clientX - x, ev.clientY - y) < 8) return;
          if (!fantome) {
            fantome = icone.querySelector('.tuile').cloneNode(true);
            fantome.classList.add('dossier-fantome');
            dialog.append(fantome);
          }
          fantome.style.setProperty('--x', ev.clientX + 'px');
          fantome.style.setProperty('--y', ev.clientY + 'px');
          panneau.classList.toggle('depot-dossier', horsRectangle(ev, panneau.getBoundingClientRect()));
        };
        const fin = (ev) => {
          if (ev.pointerId !== pointerId) return;
          icone.removeEventListener('pointermove', bouger);
          icone.removeEventListener('pointerup', fin);
          icone.removeEventListener('lostpointercapture', fin);
          panneau.classList.remove('depot-dossier');
          fantome?.remove();
          if (fantome && ev.type === 'pointerup' && horsRectangle(ev, panneau.getBoundingClientRect())) sortir(idApp);
        };
        icone.addEventListener('pointermove', bouger);
        icone.addEventListener('pointerup', fin);
        icone.addEventListener('lostpointercapture', fin);
      });
      return icone;
    }));
    const { dialog } = ouvrirDialogueDossier({ label: dossier.label, titre, grille, message, depuis, edition: true });
    if (renommer) { champ.focus(); champ.select(); }
    else (grille.querySelector('button') || effacer).focus();
  }

  // ---------- Dessin + comportements ----------
  function redessiner(pageId = $('pages').querySelectorAll('.page[data-p]')[pageCourante()]?.dataset.pageId) {
    if (quitte) return;
    annulerGlisser?.();
    const pageVue = pageCourante();
    // Le redessin remplace les éléments : on retient celui qui a le focus clavier pour le lui rendre.
    const vise = document.activeElement?.matches?.('#pages .element') ? { ...document.activeElement.dataset,
      p: document.activeElement.closest('.page').dataset.p } : null;
    adapterModele();
    appliquerFond(modele.reglages, modele);
    const placerApp = enEdition ? (id) => (id.startsWith('systeme:') ? (dejaPlace('systeme', id.slice(8)) || F().dock.includes(id.slice(8)) || placer('systeme', id.slice(8), 1, 1, Number([...$('pages').querySelectorAll('.page[data-p]')].at(-1)?.dataset.p ?? 0)))
      : placer('app', id, 1, 1, Number([...$('pages').querySelectorAll('.page[data-p]')].at(-1)?.dataset.p ?? 0))) : null;
    rendre(modele, { privees, session: true, placerApp, edition: enEdition, masquees: enEdition ? new Set() : masquees });
    const sections = [...$('pages').querySelectorAll('.page[data-p]')];
    const rang = sections.findIndex((page) => page.dataset.pageId === pageId);
    $('pages').scrollTo({ left: (rang >= 0 ? rang : Math.min(pageVue, Math.max(0, sections.length - 1))) * $('pages').clientWidth, behavior: 'instant' });
    majPoints(); surVue(modele, privees);
    if (!enEdition) return;
    noterChangement();
    $('pages').querySelector('.bibliotheque')?.addEventListener('pointerdown', (e) => {
      const n = e.target.closest('[data-app-bibliotheque]');
      if (!n || e.button !== 0 || !e.isPrimary) return;
      const cle = n.dataset.appBibliotheque, natif = cle.startsWith('systeme:');
      const type = natif ? 'systeme' : 'app', id = natif ? cle.slice(8) : cle;
      if (natif ? dejaPlace(type, id) || F().dock.includes(id) : appPlacee(id)) return;
      commencerGlisser(n, { kind: 'bibliotheque', type, id }, e);
    });
    $('pages').querySelectorAll('.element').forEach((n) => {
      const p = Number(n.closest('.page').dataset.p), type = n.dataset.type, id = n.dataset.id;
      if (type !== 'dossier' && (type !== 'systeme' || ['maison', 'fichiers', 'actualites', 'calendrier', 'electricite', 'freebox', 'reseau', 'synology'].includes(id))) n.append(el('button', { type: 'button', classe: 'retirer', 'aria-label': 'Retirer de la page', onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); retirerPlacement({ p, type, id }); } }, '−'));
      if (grillePleine() && (type === 'widget' || type === 'pile')) {
        const it = F().pages[p].elements.find((x) => x.type === type && x.id === id);
        const tailles = taillesDe(type, id, it);
        if (tailles.length > 1) n.append(poigneeWidget(n, p, it, tailles));
      }
      activerGlisser(n, { kind: 'page', p, type, id });
      n.addEventListener('keydown', (e) => {
        if (e.target !== n || e.defaultPrevented) return;
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (delta && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && grillePleine()) {
          e.preventDefault();
          const it = F().pages[p].elements.find((x) => x.type === type && x.id === id);
          const [dx, dy] = delta, col = it.col + dx, lig = it.lig + dy;
          const plan = planifier(it, p, p, col, lig);
          if (!plan) { msg.textContent = 'Case indisponible.'; return; }
          appliquerPoussee(plan, it, p, p); redessiner();
          ancreElement(p, type, id)?.focus({ preventScroll: true });
        } else if (!e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          if (type === 'dossier') dossierEnEdition(p, id, n);
          else panneauElement(p, type, id);
        }
      });
    });
    $('dock').querySelectorAll('[data-dock]').forEach((n) => {
      const id = n.dataset.dock;
      if (id === 'reglages') { n.addEventListener('click', (e) => { e.preventDefault(); fenetre.ouvrir(); }); return; }
      if (dockFixe(id)) return;
      n.append(el('button', { type: 'button', classe: 'retirer', 'aria-label': 'Retirer du dock', onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.preventDefault(); e.stopPropagation(); retirerPlacement({ type: 'app', id, dock: true }); } }, '−'));
      activerGlisser(n, { kind: 'dock', id });
      n.addEventListener('keydown', (e) => {
        if (e.target !== n || e.key !== 'Enter') return;
        e.preventDefault(); panneauApp(undefined, id);
      });
    });
    $('dock').hidden = false;
    if (vise) ancreElement(vise.p, vise.type, vise.id)?.focus({ preventScroll: true });
  }


  // Glisser-déposer comme sur iOS : d'une case à l'autre, et d'une page à l'autre en amenant l'élément au bord de l'écran.
  const pageSous = (x) => { const pg = [...$('pages').querySelectorAll('.page[data-p]')].find((q) => { const r = q.getBoundingClientRect(); return x >= r.left && x < r.right; }); return pg ? Number(pg.dataset.p) : null; };
  function origineGrille(pg) {                         // coin de la case (colonne 0, ligne 0) de cette page, à l'écran
    const sonde = el('div', { classe: 'sonde' }); sonde.style.gridColumn = '1'; sonde.style.gridRow = '1'; sonde.style.pointerEvents = 'none';
    pg.append(sonde); const r = sonde.getBoundingClientRect(); sonde.remove(); return { x: r.left, y: r.top };
  }
  // Position (dans le dock) où l'icône glissée serait insérée, d'après l'abscisse du pointeur ; « Réglages » reste toujours en dernier.
  const iconesDock = (sauf) => [...$('dock').querySelectorAll('[data-dock]')].filter((n) => !dockFixe(n.dataset.dock) && n.dataset.dock !== sauf);
  const dansDock = (x, y) => { const d = $('dock'); if (d.hidden) return false; const r = d.getBoundingClientRect(); return x >= r.left - 16 && x <= r.right + 16 && y >= r.top - 20 && y <= r.bottom + 16; };
  function indexDock(x, sauf) { return iconesDock(sauf).filter((n) => { const r = n.getBoundingClientRect(); return r.left + r.width / 2 < x; }).length; }
  function repereDock(idx, sauf, ok) {
    let m = $('dock').querySelector('.repere-dock'); if (!m) { m = el('i', { classe: 'repere-dock' }); $('dock').append(m); }
    const icones = iconesDock(sauf), r0 = $('dock').getBoundingClientRect();
    const px = icones.length === 0 ? 14 : idx === 0 ? icones[0].getBoundingClientRect().left - r0.left - 7 : icones[idx - 1].getBoundingClientRect().right - r0.left + 6;
    m.style.left = px + 'px'; m.className = 'repere-dock' + (ok ? '' : ' non');
  }
  const effacerRepere = () => $('dock').querySelector('.repere-dock')?.remove();

  function pasGrille(page) {
    const style = getComputedStyle(page);
    // La page peut être réduite (zoom de la racine : format de référence 1280 × 800) : les mesures de la grille sont en pixels de la
    // page, les gestes du pointeur en pixels de l'écran ; on convertit.
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    return {
      x: (parseFloat(style.gridTemplateColumns) + parseFloat(style.columnGap)) * zoom,
      y: (parseFloat(style.gridAutoRows) + parseFloat(style.rowGap)) * zoom,
    };
  }

  function poigneeWidget(noeud, p, it, tailles) {
    let glisse = false;
    const bouton = el('button', { type: 'button', classe: 'redim-widget', 'aria-label': 'Redimensionner ' + (noeud.getAttribute('aria-label') || (it.type === 'pile' ? 'la pile' : modele.widgets[it.id].label)),
      onclick: (e) => {
        e.stopPropagation();
        if (!glisse || e.detail === 0) panneauElement(p, it.type, it.id);
      },
      onpointerdown: (e) => {
        e.stopPropagation();
        if (e.button !== 0 || !e.isPrimary) return;
        bouton.setPointerCapture(e.pointerId);
        glisse = false;
        const page = noeud.closest('.page'), pas = pasGrille(page);
        const cible = el('div', { classe: 'cible', 'aria-hidden': 'true' });
        const ecoute = new AbortController();
        const options = { signal: ecoute.signal };
        let taille;
        const bouger = (ev) => {
          if (ev.pointerId !== e.pointerId) return;
          const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
          if (!glisse && Math.hypot(dx, dy) < 8) return;
          if (!glisse) {
            glisse = true;
            dispatchEvent(new Event('glisser-accueil'));
            page.append(cible);
          }
          // Le coin s'aimante au format autorisé le plus proche du pointeur.
          const distance = ([w, h]) => Math.hypot((w - it.w) * pas.x - dx, (h - it.h) * pas.y - dy);
          const [w, h] = tailles.reduce((a, b) => distance(b) < distance(a) ? b : a);
          const ok = libre(p, it.col, it.lig, w, h, it);
          taille = ok ? { w, h } : null;
          cible.className = 'cible ' + (ok ? 'ok' : 'non');
          cible.style.gridColumn = `${Math.min(it.col, cfg().cols - w) + 1} / span ${w}`;
          cible.style.gridRow = `${Math.min(it.lig, cfg().lignes - h) + 1} / span ${h}`;
        };
        const fin = (ev) => {
          if (ev.pointerId !== e.pointerId) return;
          if (ev.type === 'pointerup') bouger(ev);
          ecoute.abort(); cible.remove();
          if (ev.type !== 'pointerup' || !taille || (taille.w === it.w && taille.h === it.h)) return;
          Object.assign(it, taille); marquer(); redessiner();
          ancreElement(p, it.type, it.id)?.querySelector('.redim-widget')?.focus({ preventScroll: true });
        };
        bouton.addEventListener('pointermove', bouger, options);
        bouton.addEventListener('pointerup', fin, options);
        bouton.addEventListener('lostpointercapture', fin, options);
      } });
    return bouton;
  }

  // origine : { kind: 'page', p, type, id } (élément d'une page) ou { kind: 'dock', id } (icône du dock).
  // Comme sur iOS : d'une case à l'autre, d'une page à l'autre (bord de l'écran), d'une page vers le dock et du dock vers une page.
  const mouvementReduit = () => document.body.classList.contains('reduire-animations') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  function placerDansGrille(n, { col, lig, w, h }) {
    n.style.gridColumn = `${col + 1} / span ${w}`;
    n.style.gridRow = `${lig + 1} / span ${h}`;
  }

  function activerGlisser(noeud, origine) {
    noeud.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary || e.target.closest('.retirer, .redim-widget')) return;
      commencerGlisser(noeud, origine, e);
    });
  }

  function commencerGlisser(noeud, origine, e, reprise = null) {
    if (terminaisonEnCours || deconnexionEnCours) return;
    annulerGlisser?.();
    const { p, id, kind } = origine;
    const duDock = kind === 'dock', depuisAccueil = kind === 'page' || duDock;
    const type = duDock ? 'app' : origine.type;
    const it = kind === 'page' ? F().pages[p]?.elements.find((x) => x.type === type && x.id === id)
      : { type, id, w: origine.w ?? 1, h: origine.h ?? 1 };
    if (!it) return;
    const zone = $('pages'), pages = [...zone.querySelectorAll('.page[data-p]')];
    const pageDepart = pageCourante(), depart = noeud.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY;
    let decX = Math.max(0, Math.min(depart.width, x0 - depart.left));
    let decY = Math.max(0, Math.min(depart.height, y0 - depart.top));
    const controle = new AbortController(), ecoute = { signal: controle.signal, capture: true };
    const entrees = pages.flatMap((pg) => {
      const q = Number(pg.dataset.p);
      const elements = new Map(F().pages[q].elements.map((element) => [element.type + ':' + element.id, element]));
      return [...pg.querySelectorAll(':scope > .element')].map((n) => ({
        n, element: elements.get(n.dataset.type + ':' + n.dataset.id), pg,
      })).filter(({ element }) => element);
    });
    const vues = new Map(pages.map((pg) => [Number(pg.dataset.p), pg]));
    const vuesInitiales = new Map(entrees.map(({ element, pg }) => [element, { pg, col: element.col, lig: element.lig }]));
    const animations = new Map();
    let fantome, repere, barrePages, courant, fusion, attenteFusion, attenteBord, bord, dernier, cleApercu, defilement;
    const tempsDebut = performance.now();

    function montrer(plan, anime = true) {
      const destinations = plan ? new Map(plan.flatMap((places, q) =>
        places.map(({ element, col, lig }) => [element, { pg: vues.get(q), col, lig }]))) : vuesInitiales;
      const changements = entrees.filter(({ n, element }) => {
        if (element === it) return false;
        const pos = destinations.get(element);
        return pos?.pg && (n.parentElement !== pos.pg || n.style.gridColumnStart !== String(pos.col + 1)
          || n.style.gridRowStart !== String(pos.lig + 1)) || n.hidden !== !pos?.pg;
      });
      const animePoussee = anime && !mouvementReduit();
      const avant = animePoussee ? changements.map(({ n }) => n.getBoundingClientRect()) : [];
      changements.forEach(({ n, element }, i) => {
        animations.get(n)?.cancel();
        const pos = destinations.get(element);
        n.hidden = !pos?.pg;
        if (!pos?.pg) return;
        if (n.parentElement !== pos.pg) pos.pg.append(n);
        placerDansGrille(n, { ...pos, w: element.w, h: element.h });
        if (!animePoussee || !avant[i].width) return;
        const apres = n.getBoundingClientRect();
        const x = avant[i].left - apres.left, y = avant[i].top - apres.top;
        if ((x || y) && Math.abs(x) < zone.clientWidth) {
          animations.set(n, n.animate([{ translate: x + 'px ' + y + 'px' }, { translate: '0px 0px' }],
            { duration: 220, easing: 'cubic-bezier(.2,.75,.25,1)' }));
        }
      });
    }

    function changerFusion(visee) {
      if (fusion?.n === visee?.n) return;
      clearTimeout(attenteFusion);
      fusion?.n.classList.remove('cible-empile');
      fusion = visee;
      if (visee) attenteFusion = setTimeout(() => { visee.prete = true; actualiser(dernier); }, 600);
    }

    function apercu(cle, plan, pg, position) {
      if (cle === cleApercu) return;
      cleApercu = cle;
      montrer(plan);
      repere?.remove(); repere = null;
      if (pg && position) {
        repere = el('div', { classe: plan ? 'cible ok' : 'cible non', 'aria-hidden': 'true' });
        placerDansGrille(repere, position);
        pg.append(repere);
      }
    }

    function defilerSiNecessaire(pg, y) {
      const sens = pg && y > 46 && y < zone.clientHeight
        ? y < 76 ? -1 : y > zone.clientHeight - 42 ? 1 : 0 : 0;
      if (defilement && defilement.pg === pg && defilement.sens === sens) return;
      clearInterval(defilement?.minuteur); defilement = null;
      if (!sens || pg.scrollHeight <= pg.clientHeight) return;
      const minuteur = setInterval(() => {
        const avant = pg.scrollTop;
        pg.scrollTop += sens * 22;
        if (pg.scrollTop !== avant) actualiser(dernier);
      }, 60);
      defilement = { pg, sens, minuteur };
    }

    function actualiser(ev) {
      dernier = ev;
      fantome.style.left = ev.clientX - decX + 'px';
      fantome.style.top = ev.clientY - decY + 'px';
      const cp = pageSous(ev.clientX), pg = vues.get(cp);
      const versPage = barrePages.sous(ev.clientX, ev.clientY);
      defilerSiNecessaire(versPage === null ? pg : null, ev.clientY);
      const limite = Math.min(38, zone.clientWidth / 10);
      const nav = versPage !== null || ev.clientY < 45 || ev.clientY > zone.clientHeight ? 0
        : ev.clientX < limite ? -1 : ev.clientX > zone.clientWidth - limite ? 1 : 0;
      if (nav !== bord) {
        clearTimeout(attenteBord);
        bord = nav;
        if (nav) attenteBord = setTimeout(() => {
          const rang = Math.max(0, Math.min(pages.length - 1, pageCourante() + nav));
          if (rang === pageCourante() && !zone.querySelector('.bibliotheque-active')) return;
          allerPage(rang, 'instant');
          bord = 0;
          actualiser(dernier);
        }, 500);
      }
      if (versPage !== null) {
        changerFusion(null); effacerRepere();
        const cle = 'page:' + versPage;
        if (cle === cleApercu) return;
        const plan = typeof versPage === 'number' && versPage !== p && !origine.deposer
          ? placementAutomatique(it, p, versPage) : null;
        courant = { versPage, plan };
        apercu(cle, plan);
        return;
      }
      if (type === 'app' && dansDock(ev.clientX, ev.clientY)) {
        changerFusion(null); apercu('dock', null);
        const idx = indexDock(ev.clientX, id);
        const ok = !estElementPrive(type, id) && (duDock || !dockPlein());
        courant = { dock: true, idx, ok };
        repereDock(idx, id, ok); return;
      }
      effacerRepere();
      if (!pg || ev.clientY < 44 || ev.clientY > zone.clientHeight) {
        courant = null; changerFusion(null); apercu(null, null); return;
      }
      const o = origineGrille(pg), { x: px, y: py } = pasGrille(pg);
      const { cols, lignes } = cfg();
      const col = Math.max(0, Math.min(cols - it.w, Math.round((ev.clientX - decX - o.x) / px)));
      const lig = Math.max(0, Math.min(lignes - it.h, Math.round((ev.clientY - decY - o.y) / py)));
      const interdit = (origine.prive || estElementPrive(type, id)) && !pageEstPrivee(cp);
      // Un widget maintenu 600 ms sur un autre widget (ou une pile) de même taille s'empile dessus : la cible se met en retrait pour l'annoncer.
      const sousCurseur = (element) => {
        const c = Math.floor((ev.clientX - o.x) / px), l = Math.floor((ev.clientY - o.y) / py);
        return element.type === 'app' || element.type === 'dossier' ? c === element.col && l === element.lig
          : c >= element.col && c < element.col + element.w && l >= element.lig && l < element.lig + element.h;
      };
      const visee = depuisAccueil && !interdit && (type === 'app' || type === 'widget')
        ? entrees.find(({ pg: page, element }) => page === pg && element !== it &&
            (type === 'app' ? element.type === 'app' || element.type === 'dossier'
              : (element.type === 'widget' || element.type === 'pile') && empilagePossible(modele, it, element, cp)) &&
            sousCurseur(element)) : null;
      changerFusion(visee ? { n: visee.n, t: visee.element.type, id: visee.element.id } : null);
      if (fusion?.prete) {
        apercu('fusion:' + fusion.id, null);
        fusion.n.classList.add('cible-empile');
        courant = { empiler: fusion, page: cp }; return;
      }
      const cle = [cp, col, lig].join(':');
      if (cle === cleApercu) return;
      const plan = interdit ? null : planifier(it, p, cp, col, lig);
      courant = { page: cp, col, lig, plan, interdit };
      apercu(cle, plan, pg, { col, lig, w: it.w, h: it.h });
    }

    function soulever(ev) {
      dispatchEvent(new Event('glisser-accueil'));
      msg.textContent = '';
      fantome = noeud.cloneNode(true);
      fantome.classList.add('fantome');
      fantome.removeAttribute('id');
      fantome.setAttribute('aria-hidden', 'true');
      fantome.inert = true;
      fantome.querySelectorAll('.retirer, .redim-widget').forEach((b) => b.remove());
      const grille = pages[Math.min(pageCourante(), pages.length - 1)];
      if (!grille) { fantome = null; return; }
      const { x, y } = pasGrille(grille), style = getComputedStyle(grille);
      const largeur = origine.kind === 'page' ? depart.width : it.w * x - parseFloat(style.columnGap);
      const hauteur = origine.kind === 'page' ? depart.height : it.h * y - parseFloat(style.rowGap);
      if (origine.deposer || kind === 'bibliotheque') { decX = largeur / 2; decY = hauteur / 2; }
      Object.assign(fantome.style, { position: 'fixed', left: depart.left + 'px', top: depart.top + 'px',
        width: largeur + 'px', height: hauteur + 'px', gridColumn: 'auto', gridRow: 'auto' });
      document.body.append(fantome);
      noeud.classList.add('glisse');
      document.body.classList.add('glisser-en-cours');
      barrePages = creerBarrePages();
      origine.soulever?.();
      try { zone.setPointerCapture(e.pointerId); } catch { /* le pointeur a déjà été relâché */ }
      if (kind === 'bibliotheque') allerPage(Math.max(0, pages.length - 1), 'instant');
      actualiser(ev);
    }

    function finir(ev, annule = false) {
      controle.abort(); annulerGlisser = null;
      clearTimeout(attenteBord); clearInterval(defilement?.minuteur); changerFusion(null);
      if (zone.hasPointerCapture(e.pointerId)) zone.releasePointerCapture(e.pointerId);
      if (!fantome) {
        if (!annule && depuisAccueil && (e.pointerType !== 'touch' || performance.now() - tempsDebut < 500)) {
          if (duDock) panneauApp(undefined, id);
          else if (type === 'dossier') dossierEnEdition(p, id, noeud);
          else panneauElement(p, type, id);
        }
        return;
      }
      document.body.classList.remove('glisser-en-cours');
      if (!annule) {
        const bloquerClic = (clic) => { if (clic.detail) { clic.preventDefault(); clic.stopImmediatePropagation(); } };
        document.addEventListener('click', bloquerClic, { once: true, capture: true });
        setTimeout(() => document.removeEventListener('click', bloquerClic, true), 0);
      }
      repere?.remove(); effacerRepere(); barrePages.retirer(); noeud.classList.remove('glisse');
      montrer(null, annule || !courant?.plan);
      // Réinsérer les nœuds dans leur ordre DOM après un aperçu entre pages.
      for (const { n, pg } of entrees) if (n.parentElement === pg) pg.append(n);
      const flottant = fantome;
      const cible = annule ? null : courant;
      let change = false, dossier, arrivee;
      if (cible?.dock && cible.ok) {
        if (kind === 'page') F().pages[p].elements = F().pages[p].elements.filter((x) => x !== it);
        const reste = dockOrdinaire().filter((x) => x !== id);
        reste.splice(cible.idx, 0, id);
        setDock([...reste, ...F().dock.filter(dockFixe)]); marquer();
        msg.textContent = 'App placée dans le dock.';
        change = true;
      } else if (cible?.empiler) {
        arrivee = F().pages[cible.page];
        dossier = empilerSur(cible.empiler, cible.page, p, type, id, duDock, it);
        change = Boolean(dossier) || !duDock && !F().pages[p].elements.includes(it) || duDock && !F().dock.includes(id);
      } else if (cible?.plan && origine.deposer && cible.page !== undefined) {
        change = origine.deposer(cible);
      } else if (cible?.plan) {
        const q = cible.page ?? cible.versPage;
        arrivee = F().pages[q];
        change = appliquerPoussee(cible.plan, it, p, q);
        if (duDock && change) setDock(F().dock.filter((x) => x !== id));
      } else if (cible?.versPage === 'nouvelle' && !origine.deposer) {
        change = deplacerVersPage('nouvelle', p, type, id, duDock, it);
        if (change) arrivee = F().pages.at(-1);
      } else if (cible) {
        msg.textContent = cible.interdit ? 'Cet élément exige une page privée.'
          : cible.dock ? 'Le dock accepte jusqu’à quatre apps publiques, plus Réglages.' : 'Case indisponible.';
      }
      if (change) {
        flottant.remove();
        if (kind === 'page') supprimerPageSiVide(p);
        if (!origine.deposer) redessiner(arrivee?.id);
        if (dossier) ancreElement(F().pages.indexOf(arrivee), 'dossier', dossier)?.classList.add('dossier-cree');
      } else {
        if (pageCourante() !== pageDepart) allerPage(pageDepart, 'instant');
        const retour = noeud.getBoundingClientRect(), r = flottant.getBoundingClientRect();
        if (mouvementReduit() || !noeud.isConnected) flottant.remove();
        else flottant.animate([{ translate: '0px 0px' }, { translate: (retour.left - r.left) + 'px ' + (retour.top - r.top) + 'px', opacity: 0 }],
          { duration: 220, easing: 'cubic-bezier(.2,.75,.25,1)' }).finished.then(() => flottant.remove(), () => flottant.remove());
      }
    }

    annulerGlisser = () => finir(null, true);
    document.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!fantome && Math.hypot(ev.clientX - x0, ev.clientY - y0) <= 8) return;
      if (fantome) actualiser(ev); else soulever(ev);
    }, ecoute);
    document.addEventListener('pointerup', (ev) => { if (ev.pointerId === e.pointerId) finir(ev); }, ecoute);
    document.addEventListener('pointercancel', (ev) => { if (ev.pointerId === e.pointerId) annulerGlisser?.(); }, ecoute);
    zone.addEventListener('lostpointercapture', (ev) => { if (ev.pointerId === e.pointerId) annulerGlisser?.(); }, ecoute);
    if (reprise) {
      soulever(reprise.dernier);
      if (reprise.fin && fantome) { actualiser(reprise.fin); finir(reprise.fin); }
    }
  }

  // Barre de pages affichée pendant un glissement : un bouton par page visible, plus « nouvelle page ». Survoler = cible, lâcher = déplacer.
  // Les ronds de pagination servent de cibles (un rond par page).
  // Pendant un glisser, le rond sous le pointeur grossit ; on lâche l'élément dessus pour le déplacer sur cette page.
  function creerBarrePages() {
    const points = [...$('points').children];
    const boites = points.map((b) => ({ q: b.classList.contains('nouvelle') ? 'nouvelle' : Number(b.dataset.pageCible), b })).filter(({ q }) => q === 'nouvelle' || Number.isInteger(q));
    document.body.classList.add('glisse-pages');
    let actif = null;
    return {
      sous(x, y) {
        let trouve = null;
        for (const { q, b } of boites) { const r = b.getBoundingClientRect(); if (x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 8 && y <= r.bottom + 8) { trouve = q; break; } }
        if (trouve !== actif) { boites.forEach(({ q, b }) => b.classList.toggle('survol', q === trouve)); actif = trouve; }
        return trouve;
      },
      retirer() { boites.forEach(({ b }) => b.classList.remove('survol')); document.body.classList.remove('glisse-pages'); },
    };
  }
  // Clic sur le rond « + » : nouvelle page vide (publique, ou privée si les pages privées sont affichées).
  function surNouvellePage() {
    if (!document.body.classList.contains('edition')) return;
    F().pages.push({ id: nouvelIdentifiant('page', F().pages), elements: [], ...(privees ? { prive: true } : {}) });
    msg.textContent = 'Nouvelle page ajoutée.'; marquer(); redessiner();
  }
  addEventListener('nouvelle-page', surNouvellePage);

  function deplacerVersPage(q, p, type, id, duDock, it) {
    const prive = estElementPrive(type, id);
    const nouvelle = q === 'nouvelle';
    if (nouvelle) {
      q = F().pages.length;
      F().pages.push({ id: nouvelIdentifiant('page', F().pages), elements: [], ...(prive ? { prive: true } : {}) });
    }
    const plan = q !== p && F().pages[q] && placementAutomatique(it, p, q);
    if (!plan) {
      if (nouvelle) F().pages.pop();
      msg.textContent = prive && !pageEstPrivee(q) ? 'Cet élément exige une page privée.' : 'Pas de place sur cette page.';
      return false;
    }
    appliquerPoussee(plan, it, p, q);
    if (duDock) setDock(F().dock.filter((x) => x !== id));
    if (nouvelle && prive) privees = true;
    return true;
  }

  // Comme sur iPadOS : la page qu'on vient de vider disparaît (en gardant toujours au moins une page publique).
  function supprimerPageSiVide(p) {
    const pg = F().pages[p];
    if (!pg || pg.elements.length > 0 || !(pg.prive || F().pages.filter((x) => !x.prive).length > 1)) return;
    F().pages.splice(p, 1);
    for (const profil of modele.profils ?? []) profil.pages = profil.pages.filter((idp) => idp !== pg.id);
    modifie = true; boutonAnnuler.hidden = false;
  }

  function empilerSur(cible, cp, p, type, id, duDock, it) {
    const cel = F().pages[cp].elements.find((x) => x.type === cible.t && x.id === cible.id);
    if (!cel) return;
    if (type === 'app') {
      const nouveau = cel.type === 'app';
      const did = ajouterAppAuDossier(modele, { page: duDock ? undefined : p, id }, cel, idUnique('dossier', modele.dossiers));
      if (!did) return;
      marquer();
      msg.textContent = nouveau ? 'Dossier créé. Ouvrez-le pour modifier son nom.' : 'App ajoutée au dossier.';
      return nouveau ? did : undefined;
    }
    if (!empilagePossible(modele, it, cel, cp)) return;
    if (cel.type === 'pile') modele.piles[cel.id].widgets.push(id);
    else {
      const pid = idUnique('pile', modele.piles);
      modele.piles[pid] = { label: 'Pile', widgets: [cel.id, id], auto: false, secondes: 10 };
      Object.assign(cel, { type: 'pile', id: pid });
    }
    F().pages[p].elements = F().pages[p].elements.filter((x) => x !== it);
    marquer();
    msg.textContent = cel.type === 'pile' ? 'Pile créée.' : 'Pile mise à jour.';
  }

  function retirerPlacement({ p, type, id, dock }) {
    if (dock && dockFixe(id)) return;
    if (dock) setDock(F().dock.filter((x) => x !== id));
    else {
      F().pages[p].elements = F().pages[p].elements.filter((x) => x.type !== type || x.id !== id);
      if (type === 'pile') delete modele.piles[id];
      if (type === 'dossier') delete modele.dossiers[id];
    }
    marquer(); redessiner();
  }

  // Page où ranger une app venue de la bibliothèque : la dernière page qui a de la place (privée pour une app privée) ; sinon une nouvelle page, comme sur l'iPad.
  function pageBibliotheque(type, id) {
    const prive = estElementPrive(type, id), pages = F().pages;
    for (let i = pages.length - 1; i >= 0; i--) if ((!prive || pageEstPrivee(i)) && premierLibre(i, 1, 1)) return i;
    pages.push({ id: nouvelIdentifiant('page', pages), elements: [], ...(prive ? { prive: true } : {}) });
    if (prive) privees = true;
    return pages.length - 1;
  }

  function actionContextuelle(cible, action, taille) {
    if (!enEdition && brouillonDisponible()) {
      avecBrouillon(() => { demarrerEdition(); actionContextuelle(cible, action, taille); });
      return;
    }
    if (action === 'edition') { demarrerEdition(); return; }
    if (action === 'fond') { demarrerEdition(); panneauFond(); return; }
    if (cible.biblio) {                       // app de la bibliothèque : l'ajouter à l'écran d'accueil ou au dock
      // Comme sur l'iPad : l'ajout se fait directement, sans basculer en mode modification ; on enregistre et on revient à l'accueil.
      const depuisBibliotheque = !enEdition;
      if (depuisBibliotheque) demarrerEdition();
      const fini = () => { if (depuisBibliotheque && !msg.textContent) void terminer(); };
      if (cible.id.startsWith('systeme:')) { const sid = cible.id.slice(8); if (!dejaPlace('systeme', sid) && !F().dock.includes(sid)) placer('systeme', sid, 1, 1, pageBibliotheque('systeme', sid)); fini(); return; }
      if (appPlacee(cible.id)) { fini(); return; }
      if (action === 'ajouter-dock') {
        if (estElementPrive('app', cible.id)) { msg.textContent = 'Le dock accepte uniquement les apps publiques.'; return; }
        if (dockPlein()) { msg.textContent = 'Le dock est plein (4 apps).'; return; }
        insererDansDock(cible.id); marquer(); redessiner(); fini(); return;
      }
      placer('app', cible.id, 1, 1, pageBibliotheque('app', cible.id));
      fini();
      return;
    }
    adapterModele();
    const { type, id, dock, pageId } = cible;
    const p = pageId ? F().pages.findIndex((page) => page.id === pageId) : cible.p;
    const it = F().pages[p]?.elements.find((x) => x.type === type && x.id === id);
    if (!it && !(dock && F().dock.includes(id))) return;
    const horsEdition = !enEdition;
    if (horsEdition) demarrerEdition();
    if (action === 'variante' && type === 'widget' && it) {
      const erreur = changerVariante(p, it, id, taille);
      if (erreur) msg.textContent = erreur; else redessiner();
      if (horsEdition) void terminer();                         // hors modification : on enregistre et on revient à l'accueil
    } else if (action === 'modifier') panneauElement(p, type, id);
    else if (action === 'modifier-widget-actif' && it && modele.piles[id]?.widgets.includes(cible.widgetActif)) {
      panneauElement(p, 'widget', cible.widgetActif, it);
    }
    else if (action === 'renommer' && type === 'dossier') dossierEnEdition(p, id, ancreElement(p, type, id), true);
    else if (action === 'retirer') retirerPlacement({ ...cible, p });
    else if (action === 'empiler' && it?.type === 'widget') panneauEmpiler(p, it);
    else if (action === 'empiler-dans-pile' && it?.type === 'pile') panneauAjouterALaPile(p, it);
    else if (action === 'depiler' && it?.type === 'pile') { if (depiler(p, id)) redessiner(); }
    else if (action === 'taille' && it) {
      const [w, h] = taille;
      if (!taillesDe(type, id, it).some(([x, y]) => x === w && y === h)) return;
      if (it.w === w && it.h === h) return;
      const pos = placeRedim(p, it, w, h);
      if (!pos) { msg.textContent = 'Pas assez de place sur cette page pour cette taille.'; return; }
      Object.assign(it, { w, h }, pos); marquer(); redessiner();
    }
  }

  // ---------- Panneaux ----------
  const champ = (libelle, entree) => el('label', { classe: 'champ' }, el('span', { texte: libelle }), entree);
  const optionsChoix = (valeurs, courante, fmt = (v) => v) => ({ valeurs, courante, fmt });
  function champChoix(titre, controle, options, changer) {
    const menu = menuChoix(titre, controle.valeurs.map((id) => ({
      id, nom: controle.fmt(id), ...options?.description?.(id),
    })), controle.courante, changer, options);
    Object.defineProperty(controle, 'value', { get: () => menu.value });
    return rangee({ titre, controle: menu.bouton, classe: 'panneau-choix' });
  }
  function ancreElement(p, type, id) {
    return $('pages').querySelector(`.page[data-p="${p}"] .element[data-type="${CSS.escape(type)}"][data-id="${CSS.escape(id)}"]`)
      || (type === 'app' ? $('dock').querySelector(`[data-dock="${CSS.escape(id)}"]`) : null);
  }
  // La galerie « Ajouter » s'ouvre en grande feuille centrée (comme sur iPadOS) ; les autres panneaux restent un volet latéral.
  let feuilleGrande = false;
  let nettoyerApercuGalerie = () => {};
  function ouvrirPour(titre, ancre, ...contenu) {
    nettoyerApercuGalerie();
    panneau.toggleAttribute('data-grande', feuilleGrande);
    feuilleGrande = false;
    const focus = panneau.contains(document.activeElement);
    const cote = bordFeuille(ancre?.getBoundingClientRect(), innerWidth, 340);
    if (!panneau.open || ancre) panneau.dataset.bord = cote;
    panneau.replaceChildren(feuille.poignee(), el('div', { classe: 'panneau-tete' },
      el('h2', { id: 'panneau-titre', texte: titre }),
      el('button', { type: 'button', classe: 'fermer', autofocus: true, 'aria-label': 'Fermer', onclick: () => feuille.fermer(), texte: '×' })),
    ...contenu.filter(Boolean));
    panneau.scrollTop = 0;
    feuille.ouvrir();
    if (focus) panneau.querySelector('.fermer').focus({ preventScroll: true });
  }
  const ouvrir = (titre, ...contenu) => ouvrirPour(titre, null, ...contenu);
  const fermerPanneau = () => feuille.fermer();
  const section = (titre, ...c) => groupe(titre, c, null, { panneau: true });
  const bascule = (titre, controle) => rangee({ titre, controle });
  const retourPanneau = () => el('p', { classe: 'panneau-message', role: 'alert' });
  const bouton = (texte, f, classe = '') => el('button', { type: 'button', classe, onclick: f, texte });

  function formApp(id, apres) {
    const a = clone(modele.apps[id]);
    const nom = el('input', { type: 'text', maxlength: 40, value: a.label }), url = el('input', { type: 'url', value: a.href.startsWith('/') ? '' : a.href });
    const filtre = el('input', { type: 'search', autocomplete: 'off' });
    const icone = el('select');
    let choisie = a.icone;
    const apercu = el('span', { classe: 'apercu-champ' }, imageIconeApp(choisie, { classe: 'apercu' }, { id }), icone);
    function filtrerIcones() {
      const choix = choixIconesApps(ressources.icones, choisie, filtre.value);
      const option = ({ chemin, nom }) => el('option', { value: chemin, texte: nom });
      const apps = choix.filter(({ groupe }) => groupe === 'Apps');
      const options = choix.filter(({ groupe }) => !groupe).map(option);
      if (apps.length) options.unshift(el('optgroup', { label: 'Apps' }, apps.map(option)));
      const choixVisible = choix.some(({ chemin }) => chemin === choisie);
      if (!choixVisible) {
        options.unshift(el('option', { value: '', disabled: true, texte: choix.length ? 'Choisir une icône' : 'Aucun résultat' }));
      }
      icone.replaceChildren(...options);
      icone.value = choixVisible ? choisie : '';
    }
    filtre.addEventListener('input', filtrerIcones);
    icone.addEventListener('change', () => {
      choisie = icone.value;
      apercu.firstElementChild.replaceWith(imageIconeApp(choisie, { classe: 'apercu' }, { id }));
      filtre.value = '';
      filtrerIcones();
    });
    filtrerIcones();
    const sombre = interrupteur(a.couleur === 'dark');
    const publier = interrupteur(a.bibliothequePublique === true);
    const zone = retourPanneau();
    return [section('Identité', champ('Nom', nom), champ('Adresse', url)),
      section('Apparence', champ('Rechercher une icône', filtre), champ('Icône', apercu), bascule('Tuile sombre', sombre)),
      section('Bibliothèque', bascule('Publier même sans emplacement', publier)), zone,
      bouton('Appliquer', () => {
        if (!nom.value.trim()) return void (zone.textContent = 'Le nom est requis.');
        let adresse;
        try { const u = new URL(url.value); if (!/^https?:$/.test(u.protocol)) throw 0; adresse = u.href; }
        catch { return void (zone.textContent = 'Adresse http(s) invalide.'); }
        const ajoutee = a.ajoutee;
        const objet = { label: nom.value.trim(), href: adresse, icone: choisie,
          ...(sombre.checked ? { couleur: 'dark' } : {}), ...(ajoutee ? { ajoutee } : {}),
          ...(publier.checked ? { bibliothequePublique: true } : {}) };
        modele.apps[id] = objet;
        marquer(); redessiner();
        fermerPanneau(); apres?.();
      }, 'principal')];
  }

  const libellePage = (q) => {
    const pg = $('pages').querySelector(`.page[data-p="${q}"]`);
    return pg?.getAttribute('aria-label') ?? ('Page ' + (q + 1));
  };
  const destinationsVisibles = (p, type, id) => F().pages.flatMap((pg, q) =>
    (privees || !pg.prive || q === p) && (pg.prive || !estElementPrive(type, id)) ? [q] : []);

  function panneauApp(p, id) {
    const avertissement = retourPanneau();
    avertissement.classList.add('avertissement');
    const it = Number.isInteger(p) && F().pages[p].elements.find((e) => e.type === 'app' && e.id === id);
    const pages = destinationsVisibles(p, 'app', id);
    const cible = optionsChoix(pages.map(String), String(p), (q) => libellePage(Number(q)));
    const deplacer = it && section('Déplacer vers', champChoix('Page', cible), bouton('Déplacer', () => {
      const q = Number(cible.value);
      if (q === p) return;
      if (!deplacerVersPage(q, p, 'app', id, false, it)) { avertissement.textContent = msg.textContent; return; }
      const page = F().pages[q];
      supprimerPageSiVide(p);
      redessiner(page.id); feuille.fermer(true);
      ancreElement(F().pages.indexOf(page), 'app', id)?.focus({ preventScroll: true });
    }));
    ouvrirPour('Application', ancreElement(p, 'app', id), ...formApp(id), deplacer, section('Dock',
      bouton(F().dock.includes(id) ? 'Retirer du dock' : 'Ajouter au dock', () => {
        if (F().dock.includes(id)) setDock(F().dock.filter((x) => x !== id));
        else {
          if (estElementPrive('app', id)) { avertissement.textContent = 'Le dock accepte uniquement les apps publiques.'; return; }
          if (dockPlein()) {
            avertissement.textContent = 'Le dock est plein (4 apps au maximum).'; return;
          }
          insererDansDock(id);
          if (it) {
            F().pages[p].elements = F().pages[p].elements.filter((e) => e !== it);
            supprimerPageSiVide(p);
          }
        }
        marquer(); redessiner(); fermerPanneau();
      })), avertissement);
  }
  // ---------- Piles de widgets (comme sur iOS) ----------
  // Créer une pile : glisser un widget sur un autre de même taille (maintien), « Empiler avec… » (feuille à vignettes)
  // ou « Ajouter un widget » dans « Modifier la pile ». Aucune liste déroulante technique.
  const nomDuType = (w) => w.type === 'pile' ? 'Pile' : varianteWidget(w.type, w.config?.variante)?.nom || (w.type === 'prive-appareil' ? APPAREILS_RICHES.find(([k]) => k === w.config.appareil)?.[1] : null) || NOMS_TYPES[w.type] || 'Widget';
  const sousTexte = (w, element) => [nomDuType(w) !== w.label ? nomDuType(w) : null, element ? libelleTaille(element.w, element.h) : null].filter(Boolean).join(' · ');
  const vignetteWidget = (w, element, estPile = false) => el('span', { classe: estPile ? 'vignette-widget est-pile' : 'vignette-widget' },
    el('span', { classe: 'vignette-cadre', 'aria-hidden': 'true' }, el('b', { texte: (w.label || '?').slice(0, 1).toUpperCase() }),
      widgetExigePrive(w) ? el('span', { classe: 'vignette-prive-seulement', title: 'Privé uniquement', ariaLabel: 'Privé uniquement' },
        svg('svg', { viewBox: '0 0 16 16', focusable: 'false' }, svg('path', { d: 'M4.5 7V5a3.5 3.5 0 017 0v2M3.5 7h9v7h-9z' }))) : null),
    el('span', { classe: 'vignette-texte' }, el('span', { classe: 'vignette-nom', texte: w.label }),
      sousTexte(w, element) ? el('span', { classe: 'vignette-sous', texte: sousTexte(w, element) }) : null));

  // Éléments de la page p avec lesquels `source` peut s'empiler (même taille, règles de la pile respectées).
  const compatiblesEmpilage = (p, source) => F().pages[p].elements.filter((e) => empilagePossible(modele, source, e, p));

  // Feuille à vignettes : le widget `it` rejoint l'élément choisi (un widget, qui devient une pile, ou une pile).
  function panneauEmpiler(p, it) {
    const dispo = compatiblesEmpilage(p, it);
    const zone = retourPanneau();
    const liste = el('div', { classe: 'vignettes-empile', role: 'group', 'aria-label': 'Widgets compatibles' }, dispo.map((e) => {
      const nom = e.type === 'pile' ? modele.piles[e.id].label : modele.widgets[e.id].label;
      return el('button', { type: 'button', classe: 'vignette-bouton', 'aria-label': 'Empiler avec ' + nom, onclick: () => {
        empilerSur({ t: e.type, id: e.id }, p, p, 'widget', it.id, false, it);
        redessiner(); fermerPanneau();
      } }, e.type === 'pile'
        ? vignetteWidget({ label: nom, type: 'pile', config: {} }, e, true)
        : vignetteWidget(modele.widgets[e.id], e));
    }));
    ouvrirPour('Empiler avec…', ancreElement(p, 'widget', it.id), section(null,
      el('p', { classe: 'panneau-aide', texte: dispo.length
        ? 'Choisissez le widget sur lequel empiler « ' + modele.widgets[it.id].label + ' ». Seuls les widgets de même taille sont proposés.'
        : 'Aucun autre widget de la même taille sur cette page.' }), dispo.length ? liste : null), zone);
  }
  // Ajouter à une pile un widget de la page (même taille).
  function panneauAjouterALaPile(p, pileEl) {
    const dispo = F().pages[p].elements.filter((e) => e.type === 'widget' && empilagePossible(modele, e, pileEl, p));
    const liste = el('div', { classe: 'vignettes-empile', role: 'group', 'aria-label': 'Widgets compatibles' }, dispo.map((e) =>
      el('button', { type: 'button', classe: 'vignette-bouton', 'aria-label': 'Ajouter ' + modele.widgets[e.id].label, onclick: () => {
        empilerSur({ t: 'pile', id: pileEl.id }, p, p, 'widget', e.id, false, e);
        msg.textContent = 'Widget ajouté à la pile.';
        redessiner(); panneauPile(p, pileEl.id);
      } }, vignetteWidget(modele.widgets[e.id], e))));
    ouvrirPour('Ajouter un widget', ancreElement(p, 'pile', pileEl.id), section(null,
      el('p', { classe: 'panneau-aide', texte: dispo.length ? 'Choisissez un widget de la page, de même taille que la pile.'
        : 'Aucun widget de la même taille sur cette page, ou la pile est complète (10 widgets au plus).' }), dispo.length ? liste : null),
    section(null, bouton('Retour à la pile', () => panneauPile(p, pileEl.id))));
  }

  // Dépiler : les widgets reviennent sur la page, le premier à la place de la pile, les autres sur les places libres (poussée sinon).
  function depiler(p, id) {
    const pile = modele.piles[id], pg = F().pages[p], it = pg?.elements.find((x) => x.type === 'pile' && x.id === id);
    if (!pile || !it) return false;
    const avant = F().pages.map((page) => page.elements.slice());
    const positions = avant.map((liste) => liste.map((e) => ({ ...e })));
    pg.elements = pg.elements.filter((x) => x !== it);
    const [premier, ...autres] = pile.widgets;
    pg.elements.push({ type: 'widget', id: premier, col: it.col, lig: it.lig, w: it.w, h: it.h });
    for (const m of autres) {
      const nouveau = { type: 'widget', id: m, col: 0, lig: 0, w: it.w, h: it.h };
      const pos = premierLibre(p, it.w, it.h);
      if (pos) { Object.assign(nouveau, pos); pg.elements.push(nouveau); continue; }
      const plan = placementAutomatique(nouveau, p, p);
      if (!plan) {                                             // aucune place même en poussant : on rend tout comme avant
        F().pages.forEach((page, i) => { page.elements = avant[i]; avant[i].forEach((e, k) => Object.assign(e, positions[i][k])); });
        msg.textContent = 'Pas assez de place sur cette page pour dépiler.';
        return false;
      }
      appliquerPoussee(plan, nouveau, p, p);
    }
    delete modele.piles[id];
    marquer(); msg.textContent = 'Pile défaite : les widgets sont revenus sur la page.';
    return true;
  }

  // Réglages d'une pile façon iPadOS : vignettes réordonnables (glisser ou flèches), « − », rotation intelligente, ajouter, dépiler, supprimer.
  // Tout s'applique tout de suite.
  function panneauPile(p, id) {
    const pile = modele.piles[id], it = F().pages[p].elements.find((x) => x.type === 'pile' && x.id === id);
    if (!pile || !it) return;
    const zone = retourPanneau();
    const annonce = el('p', { classe: 'panneau-message neutre', role: 'status' });
    const liste = el('ul', { classe: 'liste-pile', 'aria-label': 'Widgets de la pile, du premier au dernier' });
    const nom = el('input', { type: 'text', maxlength: 40, value: pile.label, 'aria-label': 'Nom de la pile',
      onchange: () => { pile.label = nom.value.trim() || 'Pile'; nom.value = pile.label; marquer(); } });
    const secondes = optionsChoix(['5', '10', '20', '30', '60'], String(pile.secondes || 10), (v) => v + ' secondes');
    const apres = (texte) => { marquer(); redessiner(); dessiner(); annonce.textContent = texte; };

    // Un widget quitte la pile : il revient seul sur la page (garde) ou disparaît (supprime). Une pile d'un seul widget se défait.
    function quitterPile(m, garde) {
      const w = modele.widgets[m];
      let place = null;
      if (garde) {
        place = placeDansCategorie(p, it.w, it.h);
        if (!place) { zone.textContent = 'Pas de place pour ce widget sur les pages : libérez de la place ou supprimez-le.'; return; }
      }
      pile.widgets = pile.widgets.filter((x) => x !== m);
      if (garde) F().pages[place.q].elements.push({ type: 'widget', id: m, ...place.pos, w: it.w, h: it.h });
      else {
        delete modele.widgets[m];
        if (modele.reglages?.aujourdhui) modele.reglages.aujourdhui = modele.reglages.aujourdhui.filter((x) => x !== m);
      }
      const texte = garde ? `« ${w.label} » est revenu sur la page ${place.q + 1}.` : `« ${w.label} » est supprimé.`;
      if (pile.widgets.length < 2) {
        const reste = pile.widgets[0];
        F().pages[p].elements = F().pages[p].elements.filter((x) => x !== it);
        F().pages[p].elements.push({ type: 'widget', id: reste, col: it.col, lig: it.lig, w: it.w, h: it.h });
        delete modele.piles[id]; marquer(); redessiner(); msg.textContent = texte + ' La pile est défaite.'; fermerPanneau(); return;
      }
      zone.textContent = ''; apres(texte);
    }
    function deplacer(i, j, rendreFocus = true) {
      if (j < 0 || j >= pile.widgets.length || i === j) return;
      const [m] = pile.widgets.splice(i, 1);
      pile.widgets.splice(j, 0, m);
      apres(`« ${modele.widgets[m].label} » en position ${j + 1} sur ${pile.widgets.length}.`);
      if (rendreFocus) liste.children[j]?.querySelector('.poignee-pile')?.focus({ preventScroll: true });
    }
    function demanderRetrait(m, ligne) {
      const w = modele.widgets[m];
      ligne.replaceChildren(el('span', { classe: 'retrait-texte', texte: `Retirer « ${w.label} » de la pile ?` }),
        el('span', { classe: 'retrait-actions' },
          el('button', { type: 'button', texte: 'Remettre sur la page', onclick: () => quitterPile(m, true) }),
          el('button', { type: 'button', classe: 'danger', texte: 'Supprimer le widget', onclick: () => quitterPile(m, false) }),
          el('button', { type: 'button', texte: 'Annuler', onclick: () => dessiner() })));
      ligne.classList.add('en-retrait');
      ligne.querySelector('button')?.focus({ preventScroll: true });
    }
    // Glisser une vignette par sa poignée : la ligne suit le pointeur, les autres s'écartent, le dépôt enregistre l'ordre.
    function glisserLigne(e, i, ligne) {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      const poignee = e.currentTarget, lignes = [...liste.children], hauteurs = lignes.map((n) => n.getBoundingClientRect());
      const y0 = e.clientY; let cible = i;
      try { poignee.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché : le glisser continue sans capture */ }
      ligne.classList.add('souleve');
      const bouger = (ev) => {
        const dy = ev.clientY - y0;
        ligne.style.setProperty('--decal', dy + 'px');
        const centre = hauteurs[i].top + hauteurs[i].height / 2 + dy;
        cible = Math.max(0, Math.min(lignes.length - 1, hauteurs.findIndex((r, k) => k === lignes.length - 1 || centre < r.top + r.height)));
        lignes.forEach((n, k) => {
          if (k === i) return;
          const decale = i < cible ? (k > i && k <= cible ? -1 : 0) : (k >= cible && k < i ? 1 : 0);
          n.style.setProperty('--decal', decale * hauteurs[i].height + 'px');
        });
      };
      const fin = (ev) => {
        poignee.removeEventListener('pointermove', bouger);
        poignee.removeEventListener('pointerup', fin); poignee.removeEventListener('pointercancel', fin);
        for (const n of lignes) n.style.removeProperty('--decal');
        ligne.classList.remove('souleve');
        if (ev.type === 'pointerup') deplacer(i, cible, false); else dessiner();
      };
      poignee.addEventListener('pointermove', bouger);
      poignee.addEventListener('pointerup', fin); poignee.addEventListener('pointercancel', fin);
    }
    function dessiner() {
      liste.replaceChildren(...pile.widgets.map((m, i) => {
        const w = modele.widgets[m], label = w?.label || m;
        const ligne = el('li', { classe: 'ligne-vignette' });
        ligne.append(
          el('button', { type: 'button', classe: 'moins-pile', 'aria-label': 'Retirer ' + label, onclick: () => demanderRetrait(m, ligne), texte: '−' }),
          w ? vignetteWidget(w, null) : el('span', { texte: label }),
          el('button', { type: 'button', classe: 'poignee-pile', 'aria-label': `Réordonner ${label} (position ${i + 1} sur ${pile.widgets.length}) : flèches haut et bas`,
            title: 'Glisser ou flèches haut et bas',
            onpointerdown: (e) => glisserLigne(e, i, ligne),
            onkeydown: (e) => {
              const delta = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
              if (delta) { e.preventDefault(); deplacer(i, i + delta); }
            } }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M5 8h14M5 12h14M5 16h14' }))));
        return ligne;
      }));
    }
    dessiner();
    const rotation = interrupteur(pile.auto === true, (actif) => {
      pile.auto = actif; marquer(); redessiner();
      annonce.textContent = actif ? 'Rotation intelligente activée.' : 'Rotation intelligente désactivée.';
    });
    const tailles = segmente('Taille de la pile', optionsTailles(taillesDe('pile', id, it)),
      `${it.w}×${it.h}`, (v) => {
        const [w, h] = v.split('×').map(Number);
        if (w === it.w && h === it.h) return;
        const pos = placeRedim(p, it, w, h);
        if (!pos) { zone.textContent = 'Pas de place pour cette taille.'; return; }
        zone.textContent = ''; Object.assign(it, { w, h }, pos); marquer(); redessiner(); annonce.textContent = 'Taille : ' + libelleTaille(w, h) + '.';
      });
    // Suggestions de widgets (sobre) : jusqu'à trois widgets de la même page qui ont déjà la taille de la pile, ajoutables d'un geste.
    // Pas de commutateur « Oui / Non » comme sur iPadOS : le portail ne calcule rien en arrière-plan, la liste se déduit de la page (voir docs/DECISIONS.md).
    const suggestions = F().pages[p].elements.filter((e) => e.type === 'widget' && modele.widgets[e.id] && empilagePossible(modele, e, it, p)).slice(0, 3);
    const zoneSuggestions = suggestions.length ? section('Suggestions de widgets',
      el('div', { classe: 'vignettes-empile', role: 'group', 'aria-label': 'Widgets suggérés pour la pile' }, suggestions.map((e) =>
        el('button', { type: 'button', classe: 'vignette-bouton', 'aria-label': 'Ajouter ' + modele.widgets[e.id].label + ' à la pile', onclick: () => {
          empilerSur({ t: 'pile', id }, p, p, 'widget', e.id, false, e);
          msg.textContent = 'Widget ajouté à la pile.';
          redessiner(); panneauPile(p, id);
        } }, vignetteWidget(modele.widgets[e.id], e)))),
      el('p', { classe: 'panneau-aide', texte: 'Widgets de cette page qui ont déjà la taille de la pile.' })) : null;
    ouvrirPour('Modifier la pile', ancreElement(p, 'pile', id), section(null, champ('Nom', nom)),
      section('Widgets de la pile', liste), annonce, zone,
      section(null, bouton('Ajouter un widget', () => panneauAjouterALaPile(p, it))),
      zoneSuggestions,
      section(null, bascule('Rotation intelligente', rotation),
        el('p', { classe: 'panneau-aide', texte: 'Fait défiler les widgets seuls, à intervalle régulier.' }),
        champChoix('Toutes les', secondes, undefined, () => { pile.secondes = Number(secondes.value); marquer(); redessiner(); })),
      section('Taille', tailles),
      section(null, bouton('Dépiler', () => { if (depiler(p, id)) { redessiner(); fermerPanneau(); } })),
      section(null, bouton('Supprimer la pile', () => { retirerPlacement({ p, type: 'pile', id }); fermerPanneau(); }, 'danger')));
  }

  // ---------- Variantes (application immédiate) ----------
  // Change la configuration de variante d'un widget et, au besoin, sa taille.
  // Renvoie un message d'erreur, ou '' si tout est appliqué. `pile` : élément de pile qui porte le widget (taille imposée).
  function changerVariante(p, it, wid, vid, pile = null) {
    const widget = modele.widgets[wid], liste = variantesDuWidget(widget), choix = liste?.options.find((o) => o.id === vid);
    const suite = choix && configPourVariante(widget, vid);
    if (!suite) return 'Cette variante n’existe pas pour ce widget.';
    if (vid === liste.actuelle) return '';
    const cadre = pile || it;
    let taille = [cadre.w, cadre.h];
    if (pile) {
      if (!choix.tailles.some(([w, h]) => w === pile.w && h === pile.h)) return 'Cette variante n’existe pas dans la taille de la pile.';
    } else taille = tailleAdaptee(choix.tailles, it, colonnesAffichees());
    if (!taille) return 'Aucune taille de cette variante ne tient sur cet écran.';
    let pos = null;
    if (!pile && (taille[0] !== it.w || taille[1] !== it.h)) {
      pos = placeRedim(p, it, taille[0], taille[1]);
      if (!pos) return 'Pas assez de place sur cette page pour la taille de cette variante.';
    }
    const ancienNom = liste.options.find((o) => o.id === liste.actuelle)?.nom;
    if (widget.label === ancienNom) widget.label = choix.nom;
    widget.type = suite.type; widget.config = suite.config;
    if (pos) Object.assign(it, { w: taille[0], h: taille[1] }, pos);
    marquer();
    return '';
  }
  // Rangée « Variante » en tête du panneau : un bouton par variante, la variante actuelle cochée.
  function rangeeVariantes(p, it, type, wid, dansPile) {
    const liste = type === 'widget' ? variantesDuWidget(modele.widgets[wid]) : null;
    if (!liste || liste.options.length < 2) return null;
    const groupeBoutons = el('div', { classe: 'variantes-rapides', role: 'radiogroup', 'aria-label': 'Variante du widget' });
    for (const o of liste.options) {
      const permise = !dansPile || o.tailles.some(([w, h]) => w === dansPile.w && h === dansPile.h);
      groupeBoutons.append(el('button', { type: 'button', role: 'radio', 'aria-checked': String(o.id === liste.actuelle),
        disabled: permise ? null : true, title: permise ? o.nom : 'Indisponible dans cette taille de pile', texte: o.nom,
        onclick: () => {
          const erreur = changerVariante(p, it, wid, o.id, dansPile);
          if (erreur) { msg.textContent = erreur; return; }
          msg.textContent = 'Variante : ' + o.nom + '.';
          redessiner();
          panneauElement(p, type, wid, dansPile);
          panneau.querySelector('.variantes-rapides [aria-checked="true"]')?.focus({ preventScroll: true });
        } }));
    }
    return section('Variante', groupeBoutons);
  }

  function panneauElement(p, type, id, dansPile = null) {
    if (type === 'app') return panneauApp(p, id);
    const it = dansPile || F().pages[p].elements.find((x) => x.type === type && x.id === id);
    if (type === 'systeme') { if (id === 'reglages') fenetre.ouvrir(); return; }
    if (type === 'pile') return panneauPile(p, id);
    const objet = type === 'widget' ? modele.widgets[id] : modele.dossiers[id];
    const nom = el('input', { type: 'text', maxlength: 60, value: objet.label });
    const contenu = [champ('Nom', nom)];
    let extra = () => {};
    let choixVariante = null, validerConfiguration = () => '';
    if (type === 'widget' && objet.type === 'meteo') {
      const ville = el('input', { type: 'text', value: objet.config.ville }), lat = el('input', { type: 'number', step: 'any', value: objet.config.lat }), lon = el('input', { type: 'number', step: 'any', value: objet.config.lon });
      contenu.push(champ('Ville', ville), champ('Latitude', lat), champ('Longitude', lon));
      extra = () => {
        objet.config = { ville: ville.value.trim(), lat: Number(lat.value), lon: Number(lon.value),
          ...(choixVariante.value ? { variante: choixVariante.value } : {}) };
      };
    }
    if (type === 'widget' && objet.type === 'prive-conteneur') {
      const noms = [...new Set([...conteneursConnus, objet.config.conteneur])].sort();
      const ctn = optionsChoix(noms, objet.config.conteneur, (v) => v);
      const api_ = optionsChoix(['', ...SERVICES], objet.config.service || '', (v) => (v === '' ? 'Aucune (CPU, RAM, RX, TX seulement)' : ({ beszel: 'Beszel Hub', cloudflared: 'Tunnel Cloudflare', homeassistant: 'Home Assistant', crossseed: 'Cross-seed' })[v] || v));
      const reseau = optionsChoix(['cumul', 'debit'], modeReseauWidget(objet.config), (v) => (v === 'cumul' ? 'Cumul depuis le démarrage (comme Homepage)' : 'Débit instantané (Ko/s)'));
      contenu.push(champChoix('Conteneur', ctn), champChoix('API du service (infos supplémentaires)', api_), champChoix('RX / TX', reseau),
        el('p', { classe: 'muet', texte: 'Avec une API, le widget affiche en plus les mêmes informations que Homepage. Les clés restent sur le serveur : on choisit le service ici, on ne tape jamais de clé dans la page.' }));
      extra = () => { objet.config = { conteneur: ctn.value, ...(api_.value ? { service: api_.value } : {}),
        ...(reseau.value === 'debit' || api_.value === 'sonarr' ? { reseau: reseau.value } : {}) }; };
    }
    if (type === 'widget' && ['prive-conteneur', 'prive-catalogue'].includes(objet.type)) {
      const { conteneur, service } = objet.config;
      const catalogue = objet.type === 'prive-catalogue';
      if (conteneur && service && !serviceSansDocker(service) && (catalogue || !SERVICES_DOCKER_SEUL.includes(service))) {
        const mesures = optionsChoix(Object.keys(MESURES_WIDGET), objet.config.mesures ?? MESURES_WIDGET_DEFAUT, (v) => MESURES_WIDGET[v]);
        contenu.push(champChoix('Mesures affichées', mesures));
        const appliquer = extra;
        extra = () => {
          appliquer();
          if (objet.config.service && !serviceSansDocker(objet.config.service)
              && (catalogue || !SERVICES_DOCKER_SEUL.includes(objet.config.service))) objet.config = { ...objet.config, mesures: mesures.value };
        };
      }
    }
    if (type === 'widget' && objet.type === 'disques') {
      const src = optionsChoix(['nexus', 'synology', 'smart'], objet.config.source || 'nexus', (v) => ({ nexus: 'Serveur', synology: 'Synology', smart: 'Santé SMART' })[v]);
      contenu.push(champChoix('Baie', src));
      extra = () => { objet.config = { source: src.value, ...(objet.config.variante ? { variante: src.value } : {}) }; };
    }
    if (type === 'widget' && Object.hasOwn(TAILLES_AUTORISEES, objet.type) && objet.type.startsWith('prive-stats-')) {
      const periodes = optionsChoix(['24h', '7j', '30j'], objet.config.fenetre || '24h', (v) => ({ '24h': '24 heures', '7j': '7 jours', '30j': '30 jours' })[v]);
      contenu.push(champChoix('Période affichée', periodes));
      extra = () => { objet.config = { fenetre: periodes.value }; };
    }
    if (type === 'dossier') {
      const coches = Object.entries(modele.apps).map(([k, a]) => { const c = el('input', { type: 'checkbox', checked: objet.enfants.includes(k) ? true : null }); c.dataset.app = k; return el('label', { classe: 'case' }, c, el('span', { texte: a.label })); });
      contenu.push(section('Contenu du dossier', el('div', { classe: 'coches' }, coches))); extra = () => { objet.enfants = [...panneau.querySelectorAll('input[data-app]')].filter((c) => c.checked).map((c) => c.dataset.app); };
    }
    let taille = null, actualiserTailles = () => {};
    if (type === 'widget' && ['horloge', 'meteo'].includes(objet.type)) {
      choixVariante = { value: objet.config.variante ?? '' };   // la variante se change par la rangée « Variante » (application immédiate)
      const rangeesFuseaux = el('div');
      let selectionFuseaux = [];
      function afficherFuseaux() {
        if (objet.type !== 'horloge') return;
        const v = choixVariante.value;
        const mondiale = v === 'mondiale', simple = !mondiale && v !== 'ville';
        const iana = Intl.supportedValuesOf('timeZone');
        const fuseaux = simple ? ['', 'UTC', ...iana] : iana;
        const valeurs = mondiale ? [...(objet.config.fuseaux ?? VILLES_DEFAUT)] : [objet.config.fuseau ?? (simple ? '' : FUSEAU_DEFAUT)];
        if (mondiale && valeurs.length === 3) valeurs.push('');
        selectionFuseaux = valeurs.map((f, i) => optionsChoix(i === 3 ? ['', ...fuseaux] : fuseaux,
          fuseaux.includes(f) ? f : i === 3 ? '' : FUSEAU_DEFAUT,
          (z) => z ? (z === 'UTC' ? z : `${villeDuFuseau(z)} · ${z}`) : simple ? 'Fuseau du portail' : 'Aucune'));
        rangeesFuseaux.replaceChildren(...selectionFuseaux.map((c, i) =>
          champChoix(mondiale ? (i === 3 ? 'Ville 4 (facultatif)' : 'Ville ' + (i + 1)) : 'Fuseau horaire', c, { recherche: true })));
      }
      if (objet.type === 'horloge') {
        contenu.push(rangeesFuseaux);
        afficherFuseaux();
        validerConfiguration = () => {
          const villes = selectionFuseaux.map((c) => c.value).filter(Boolean);
          return new Set(villes).size < villes.length ? 'Choisissez des villes différentes.' : '';
        };
        extra = () => {
          const variante = choixVariante.value;
          const villes = selectionFuseaux.map((c) => c.value).filter(Boolean);
          const { fuseau, fuseaux, ...reste } = objet.config;
          objet.config = variante === 'mondiale' ? { ...reste, fuseaux: villes }
            : { ...reste, ...(villes.length ? { fuseau: villes[0] } : {}) };
        };
      }
    }
    if (type === 'widget' && !dansPile) {
      taille = { value: `${it.w}×${it.h}` };
      const zoneTailles = el('div');
      actualiserTailles = () => {
        // Seuls l'horloge et la météo portent leur choix dans choixVariante ; les autres gardent la variante enregistrée.
        const v = varianteWidget(objet.type, choixVariante ? choixVariante.value : objet.config.variante);
        const formats = v ? v.tailles.filter(([w]) => w <= colonnesAffichees())
          : taillesWidget({ ...objet, config: { ...objet.config, variante: undefined } }, it);
        const options = optionsTailles(formats);
        // Sans taille valide, on prend la taille par défaut de la famille (la première de sa liste), pas la plus petite.
        if (!options.some(([cle]) => cle === taille.value)) taille.value = formats[0].join('×');
        zoneTailles.replaceChildren(...(options.length > 1 ? [section('Taille', segmente('Taille du widget', options, taille.value,
          (v) => { taille.value = v; }))] : choixVariante ? [section('Taille', el('p', { classe: 'muet taille-seule' }, options[0][2], options[0][1]))] : []));
      };
      actualiserTailles();
      if (choixVariante || zoneTailles.childElementCount) contenu.push(zoneTailles);
    }
    let selApp = null;
    // Les statistiques privées n'acceptent que leur période dans config ; aucune app au clic.
    if (type === 'widget' && !['meteo', 'prive-camera', 'prive-lumieres'].includes(objet.type) && !objet.type.startsWith('prive-stats-')) {
      selApp = optionsChoix(['', 'aucune', ...Object.keys(modele.apps)], objet.config.app || '', (v) => (v === '' ? 'Automatique' : v === 'aucune' ? 'Rien (ne pas ouvrir)' : modele.apps[v].label));
      contenu.push(champChoix('Ouvre au clic', selApp, {
        recherche: true, description: (id) => id === '' ? { court: 'Auto' } : id === 'aucune' ? { court: 'Rien' } : { icone: modele.apps[id].icone },
      }));
    }
    if (type === 'widget' && !dansPile && compatiblesEmpilage(p, it).length) contenu.push(section(null, bouton('Empiler avec…', () => panneauEmpiler(p, it))));
    const idxVisibles = destinationsVisibles(p, type, id);
    const page = optionsChoix(idxVisibles.map(String), String(p), (v) => libellePage(Number(v)));
    if (!dansPile) contenu.push(champChoix('Déplacer vers', page));
    const zone = retourPanneau();
    const champs = contenu.filter((n) => n.matches('label.champ, .panneau-choix'));
    const groupes = contenu.filter((n) => !n.matches('label.champ, .panneau-choix'));
    ouvrirPour(type === 'widget' ? 'Widget' : 'Dossier', ancreElement(p, dansPile ? 'pile' : type, dansPile?.id || id), rangeeVariantes(p, it, type, id, dansPile), section('Réglages', ...champs), ...groupes, zone,
      bouton('Appliquer', () => {
        const erreur = validerConfiguration();
        if (erreur) { zone.textContent = erreur; return; }
        const cible = Number(page.value);
        if (type === 'widget' && widgetExigePrive(objet) && !F().pages[cible].prive) { zone.textContent = 'Ce widget est réservé aux pages privées.'; return; }
        // En cas de refus de placement, le panneau conserve les références du modèle.
        const sauve = { label: objet.label, ...(type === 'dossier' ? { enfants: objet.enfants } : { config: objet.config }) };
        objet.label = nom.value.trim() || objet.label; extra();
        if (type === 'dossier' && objet.enfants.length === 0) {                         // comme sur iPad : un dossier vidé disparaît tout seul
          delete modele.dossiers[id];
          for (const pg of F().pages) pg.elements = pg.elements.filter((x) => !(x.type === 'dossier' && x.id === id));
          marquer(); redessiner(); msg.textContent = 'Dossier vide supprimé.'; fermerPanneau(); return;
        }
        if (selApp) { if (selApp.value) objet.config = { ...objet.config, app: selApp.value }; else { objet.config = { ...objet.config }; delete objet.config.app; } }
        if (dansPile) { marquer(); redessiner(); fermerPanneau(); return; }
        const [w, h] = taille ? taille.value.split('×').map(Number) : [it.w, it.h];   // taille choisie dans le panneau (conteneur : parmi les tailles permises)
        if (cible === p && w === it.w && h === it.h) { marquer(); redessiner(); fermerPanneau(); return; }
        const anciennesDimensions = { w: it.w, h: it.h };
        Object.assign(it, { w, h });
        const plan = cible === p
          ? planifier(it, p, cible, it.col, it.lig) || placementAutomatique(it, p, cible)
          : placementAutomatique(it, p, cible);
        if (!plan) {
          Object.assign(it, anciennesDimensions);
          Object.assign(objet, sauve);
          zone.textContent = 'Pas de place à cet endroit.';
          return;
        }
        marquer(); appliquerPoussee(plan, it, p, cible);
        const arrivee = F().pages[cible];
        if (cible !== p) supprimerPageSiVide(p);
        redessiner(arrivee.id); feuille.fermer(true);
        ancreElement(F().pages.indexOf(arrivee), type, id)?.focus({ preventScroll: true });
      }, 'principal'),
      !dansPile && section('Retirer', bouton('Retirer de la page', () => { F().pages[p].elements = F().pages[p].elements.filter((x) => x !== it); marquer(); redessiner(); fermerPanneau(); }, 'danger')));
  }

  // ---------- Ajouter : la galerie de widgets avec recherche, comme celle d'iPadOS ----------
  // Plus d'onglet « Apps » ni de barre de catégories (Tout, Serveur, Médias…) depuis le 25 novembre 2026, à la demande du
  // propriétaire : une app s'ajoute depuis la bibliothèque d'apps (glisser sur une page), comme sur iPadOS.
  let rechercheAjout = '', groupeAjout = '';
  // Chaque service, appareil ou conteneur a sa propre entrée dans la galerie (demande du propriétaire, 25 novembre 2026 : « tout séparer »).
  const NOMS_SERVICES = { qbittorrent: 'qBittorrent', crossseed: 'Cross-seed', cloudflared: 'Cloudflare', homeassistant: 'Home Assistant',
    filebrowser: 'File Browser', beszel: 'Beszel', beszelagent: 'Beszel Agent', appletv: 'Apple TV', playstation: 'PlayStation', xbox: 'Xbox' };
  const nomGroupe = (id) => NOMS_SERVICES[id] ?? (String(id).charAt(0).toUpperCase() + String(id).slice(1));
  const iconesGalerie = {
    Plex: 'plex.png', Kavita: 'kavita.svg', Horloge: 'pictos/widget-activite.svg', Météo: 'pictos/meteo-variable.svg',
    Calendrier: 'pictos/widget-sorties.svg', Disques: 'pictos/widget-disques.svg',
    Maison: 'familles/maison.svg', Appareils: 'familles/appareils.svg',
    Conteneurs: 'pictos/widget-conteneur.svg', Serveur: 'familles/serveur.svg', Électricité: 'pictos/widget-activite.svg',
  };
  // Icône d'une entrée de la galerie : celle prévue, sinon l'icône du service dans assets/icons, sinon l'icône du portail.
  const iconeGroupe = (groupe, id) => {
    if (iconesGalerie[groupe]) return '/assets/icons-v2/' + iconesGalerie[groupe];
    const nom = slug(groupe);
    if (['automatisation', 'medias', 'utilitaires'].includes(nom)) return '/assets/icons-v2/familles/' + nom + '.svg';
    const fichier = (ressources.icones ?? []).find((f) => f.slice(0, f.lastIndexOf('.')) === id)
      ?? (ressources.icones ?? []).find((f) => f.slice(0, f.lastIndexOf('.')) === id.replace(/-.*$/, ''));
    return fichier ? '/assets/icons/' + fichier : '/assets/icons-v2/portail.png';
  };
  const configParDefaut = (t) => t === 'meteo' ? { ville: 'Paris', lat: 48.8566, lon: 2.3522 }
    : t === 'prive-conteneur' ? { conteneur: conteneursConnus[0] || 'portail' }
    : t.startsWith('prive-stats-') ? { fenetre: '24h' } : {};
  const configurationVariante = (type, variante) => ({
    ...configParDefaut(type), variante,
    ...(type === 'horloge' && variante === 'mondiale' ? { fuseaux: [...VILLES_DEFAUT] } : {}),
    ...(type === 'horloge' && variante === 'ville' ? { fuseau: FUSEAU_DEFAUT } : {}),
    ...(type === 'disques' ? { source: variante } : {}),
  });
  function panneauAjouter() {
    let arreterApercuActif = () => {};
    // Chaque galerie reçoit un numéro ; nettoyer ou rouvrir en invalide les précédents. Un défilement animé encore en cours
    // dans une galerie quittée ne doit plus toucher à l'aperçu de la suivante (#685).
    let generationGalerie = 0;
    const nettoyerGalerie = () => {
      generationGalerie++;
      panneau.removeEventListener('close', nettoyerGalerie);
      arreterApercuActif();
      arreterApercuActif = () => {};
      if (nettoyerApercuGalerie === nettoyerGalerie) nettoyerApercuGalerie = () => {};
    };
    const q = () => rechercheAjout.trim().toLowerCase();
    const filtre = (nom) => !q() || String(nom).toLowerCase().includes(q());
    const info = el('p', { classe: 'ajout-info', role: 'status' });
    const retour = (t) => { info.textContent = t; };
    const zone = el('div', { classe: 'ajout-zone', id: 'ajout-zone', role: 'region' });

    // Tous les widgets sont proposés, même depuis une page publique : un widget privé (serveur, conteneur, maison…) est alors posé sur la
    // première page privée qui existe (demande du propriétaire, 25 novembre 2026 : « le maximum de widgets possible »).
    const ajouterWidget = (k, w1, h1, cible) => {
      const courante = cible?.page ?? Math.min(pageReelle(), F().pages.length - 1);
      let page = cible?.page, pos = cible;
      if (widgetExigePrive(modele.widgets[k]) && !pageEstPrivee(courante)) {
        page = F().pages.findIndex((p) => p.prive === true);
        pos = undefined;
        if (page < 0) {
          info.classList.add('avertissement');
          retour('Ce widget est privé : créez d’abord une page privée (Modifier les pages).');
          return false;
        }
      }
      const ajoute = placer('widget', k, w1, h1, page, pos);
      info.classList.toggle('avertissement', !ajoute);
      retour(ajoute ? (page !== undefined && page !== courante ? `Ajouté à la page privée ${page + 1}.` : 'Ajouté à la page.') : 'Ce widget ne tient pas sur la page choisie.');
      return ajoute;
    };

    const nomAppareil = (id) => (APPAREILS_RICHES.find(([sid]) => sid === id) ?? [])[1] ?? null;
    // Le groupe « Serveur » est réparti par appareil (demande du propriétaire, 26/11/2026) : chaque appareil a son entrée.
    const APPAREIL_DU_TYPE = {
      'prive-stats-cpu': 'Serveur', 'prive-stats-memoire': 'Serveur', 'prive-stats-reseau': 'Serveur', 'prive-stats-disques': 'Serveur',
      'prive-stats-temperatures': 'Serveur', 'prive-stats-temperature-cpu': 'Serveur', 'prive-conteneurs-sante': 'Conteneurs',
      'prive-stats-freebox': 'Freebox',
    };
    const groupeWidget = (type, nom, config = {}) => Object.hasOwn(APPAREIL_DU_TYPE, type) ? APPAREIL_DU_TYPE[type]
      : type === 'prive-machines' ? (NOMS_SERVEURS[config.machine] ?? 'Machines')
      : Object.hasOwn(FORMATS_SERVICES, config.service) ? nomGroupe(config.service)
      : type === 'prive-appareil' ? (NOMS_SERVEURS[config.appareil] ?? nomAppareil(config.appareil) ?? 'Appareils')
      : type === 'horloge' ? 'Horloge' : type === 'meteo' ? 'Météo' : type === 'sorties' ? 'Calendrier' : type === 'disques' ? 'Disques'
      : type === 'media-livres' ? 'Kavita' : ['lecture', 'media-recents', 'media-classement', 'media-historique', 'prive-lectures'].includes(type) ? 'Plex'
      : type === 'prive-conteneur' && config.conteneur ? (config.service ? nomGroupe(config.service) : config.conteneur)
      : ['prive-lumieres', 'prive-consommation', 'prive-activite', 'prive-camera'].includes(type) ? 'Maison' : type === 'prive-conteneurs' ? 'Conteneurs'
      : estInfoServeur(type) ? 'Serveur' : nom || 'Autres';
    // Détail d'une « app » : un aperçu par (widget, taille), comme la galerie d'iPadOS. On balaie les tailles d'un widget (points sous l'aperçu),
    // puis on passe au widget suivant. Titre, description, tailles, puis « Ajouter le widget » de la couleur de l'app.
    // `hote` : conteneur de la colonne de droite en grand écran (sans bouton retour ni titre d'app, la liste de gauche les remplace).
    function galerie(groupe, liste, hote = zone) {
      nettoyerGalerie();
      nettoyerApercuGalerie = nettoyerGalerie;
      panneau.addEventListener('close', nettoyerGalerie, { once: true });
      const generation = generationGalerie, vivante = () => generation === generationGalerie;
      const lateral = hote !== zone;
      const vues = liste.flatMap((e, i) => trierTailles(e.tailles).map((t) => ({ e, i, t })));
      const choix = liste.map((e) => e.tailles[0]);
      const rang = (i, t) => Math.max(0, vues.findIndex((v) => v.i === i && v.t[0] === t[0] && v.t[1] === t[1]));
      let index = rang(0, choix[0]);
      const piste = el('div', { classe: 'galerie-piste', role: 'group', 'aria-roledescription': 'carrousel', 'aria-label': 'Widgets ' + groupe });
      const slides = vues.map(({ e, i }, k) => {
        const apercu = el('div', { classe: 'galerie-widget-apercu', 'aria-hidden': 'true', inert: true });
        // « Variante 1, 2, 3… » au-dessus de l'aperçu (demande du propriétaire, 25 novembre 2026) : le numéro suit l'ordre des widgets
        // de l'app dans la galerie, le même pour toutes ses tailles. Seulement dans la galerie, jamais sur un widget posé.
        const variante = liste.length > 1 ? el('span', { classe: 'galerie-variante', texte: 'Variante ' + (i + 1) }) : null;
        const indisponible = el('p', { classe: 'galerie-etat-source', role: 'status', hidden: true });
        const slide = el('div', { classe: 'galerie-slide', role: 'group', 'aria-roledescription': 'aperçu',
          'aria-label': `${variante ? 'Variante ' + (i + 1) + ' · ' : ''}${e.nom} · ${libelleTaille(...vues[k].t)} · ${k + 1} sur ${vues.length}`, 'aria-hidden': String(k !== index) },
        variante, el('div', { classe: 'galerie-scene' }, apercu, indisponible), el('b', { classe: 'galerie-nom', texte: e.nom }),
        el('p', { classe: 'galerie-description', texte: e.config?.appareil === 'enedis' ? 'Votre consommation électrique (compteur Linky) : hier, le mois, en kWh et en euros.' : descriptionWidget(e.type) }),
        // Le cadenas posé sur ces widgets en modification n'est pas évident : la galerie dit la règle en toutes lettres (#876).
        widgetExigePrive(e) ? el('p', { classe: 'galerie-prive', texte: 'Visible seulement une fois connecté' }) : null);
        piste.append(slide);
        return { slide, apercu, indisponible };
      });
      const zoneTailles = el('div', { classe: 'galerie-tailles' }), points = el('div', { classe: 'galerie-points', 'aria-hidden': 'true' }), legende = el('p', { classe: 'muet galerie-legende', role: 'status' });
      let apercuActif;
      function rendreApercu(k) {
        if (!vivante()) return;
        const { e, t: [w, h] } = vues[k], cadre = slides[k].apercu;
        if (apercuActif?.k === k) return;
        arreterApercuActif();
        const controle = new AbortController();
        apercuActif = { k, minuteurs: creerGroupeMinuteurs() };
        arreterApercuActif = () => {
          if (apercuActif?.k !== k) return;
          controle.abort();
          apercuActif.minuteurs.arreter();
          cadre.replaceChildren();
          apercuActif = undefined;
        };
        cadre.style.setProperty('--largeur-apercu', (84 * w - 12) + 'px');
        cadre.style.setProperty('--hauteur-apercu', (84 * h - 12) + 'px');
        const grande = matchMedia('(min-width: 761px)').matches;   // grande feuille : aperçus plus grands
        cadre.style.setProperty('--zoom-apercu', String(grande ? (h >= 6 ? 0.72 : h >= 4 ? 0.9 : w === 2 ? 1.15 : 0.95) : w === 2 ? 0.9 : h >= 4 ? 0.60 : 0.66));
        const actif = apercuActif, { indisponible } = slides[k];
        const sources = new Map();
        // Sans aucune source disponible, l’aperçu nomme la cause la plus utile à l’administrateur (#685).
        const signaler = (chemin, etat) => {
          if (apercuActif !== actif) return;
          sources.set(chemin, etat);
          const etats = new Set(sources.values());
          const sansSource = !etats.has('disponible');
          cadre.classList.toggle('galerie-source-absente', sansSource);
          indisponible.hidden = !sansSource;
          if (sansSource) indisponible.textContent = ETATS_SOURCE_GALERIE[['privee', 'non_configuree', 'panne'].find((e) => etats.has(e))];
        };
        cadre.classList.remove('galerie-source-absente');
        indisponible.hidden = true;
        const csrf = lireCsrf();
        const format = { w, h, signal: controle.signal, pagePrivee: pageEstPrivee(pageReelle()) || widgetExigePrive(e),
          sourcesPrivees: Boolean(csrf) && csrf !== 'essai' };
        const contenu = actif.minuteurs.construire(() => construireAvecSourcesReelles(
          () => fabriquerWidget({ type: e.type, label: e.nom, config: e.config }, format), signaler));
        cadre.replaceChildren(...(contenu ? [contenu] : []));
      }
      const aller = (k) => piste.scrollTo({ left: k * piste.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      function majVue() {
        if (!vivante()) return;
        const { e, i, t } = vues[index];
        choix[i] = t;
        rendreApercu(index);
        slides.forEach(({ slide }, k) => slide.setAttribute('aria-hidden', String(k !== index)));
        legende.textContent = `${e.nom} · ${libelleTaille(t[0], t[1])} · ${t[0]} × ${t[1]} cases`;
        const tailles = trierTailles(e.tailles);
        zoneTailles.replaceChildren(...(tailles.length > 1 ? [segmente('Taille du widget', optionsTailles(tailles), t.join('×'),
          (v) => aller(rang(i, v.split('×').map(Number))))] : []));
        // Points = les tailles du widget affiché (comme sur iPadOS), pas la liste de tous les widgets de l'app.
        points.replaceChildren(...(tailles.length > 1 ? tailles.map(([w, h]) => el('i', { classe: w === t[0] && h === t[1] ? 'actif' : '' })) : []));
      }
      let attente = 0;
      piste.addEventListener('scroll', () => { cancelAnimationFrame(attente); attente = requestAnimationFrame(() => { const n = Math.round(piste.scrollLeft / Math.max(1, piste.clientWidth)); if (n !== index && n >= 0 && n < vues.length) { index = n; majVue(); } }); });
      // Les flèches changent de widget (la taille déjà choisie pour le widget voisin) ; le balayage parcourt les tailles puis les widgets.
      const voisin = (delta) => { const i = vues[index].i + delta; if (i >= 0 && i < liste.length) aller(rang(i, choix[i])); };
      const fleches = liste.length > 1 ? [bouton('‹', () => voisin(-1), 'galerie-fleche-g'), bouton('›', () => voisin(1), 'galerie-fleche-d')] : [];
      fleches.forEach((f, i) => f.setAttribute('aria-label', i ? 'Widget suivant' : 'Widget précédent'));
      const titre = el('h3', { classe: 'ajout-titre galerie-titre', tabindex: '-1', texte: groupe });
      majVue();
      const ajouter = bouton('Ajouter le widget', () => { const { e, i } = vues[index]; e.action(...choix[i]); }, 'principal');
      ajouter.classList.add('galerie-deposer');
      ajouter.style.setProperty('--couleur-ajout', couleurDuGroupe(groupe));
      ajouter.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || !ev.isPrimary) return;
        const { e } = vues[index], [w, h] = vues[index].t;
        commencerGlisser(slides[index].apercu, {
          kind: 'galerie', type: 'widget', id: idUnique('apercu-depot', modele.widgets), w, h, prive: widgetExigePrive(e),
          soulever: () => feuille.fermer(true),
          deposer: (cible) => e.action(w, h, cible),
        }, ev);
      });
      const retourBtn = Object.assign(bouton('‹', () => {
        dessiner();
        // Le focus revient sur la ligne du groupe qu'on vient de quitter, pas sur la première de la liste.
        const lignes = [...zone.querySelectorAll('.galerie-ligne')];
        (lignes.find((l) => l.getAttribute('aria-label')?.startsWith(groupe + ' : ')) ?? zone.querySelector('button'))?.focus();
      }, 'ajout-retour'), { title: 'Retour aux widgets', ariaLabel: 'Retour aux widgets' });
      hote.replaceChildren(...(lateral ? [] : [retourBtn, titre]),
        el('div', { classe: 'galerie-carrousel' }, piste, ...fleches), points, zoneTailles, legende,
        ajouter);
      piste.scrollLeft = index * piste.clientWidth;
      if (!lateral) titre.focus({ preventScroll: true });
    }
    const widgetsOnglet = () => {
      // Les widgets déjà configurés restent plaçables sous leur propre ID; Conteneurs et Machines se clonent depuis leur type ci-dessous.
      const libres = Object.entries(modele.widgets).filter(([k, w]) => !['prive-conteneurs', 'prive-machines'].includes(w.type) && listeTailles(w).length
        && !dejaPlace('widget', k) && filtre(w.label));
      // Le type générique « Conteneur » n'est plus proposé : chaque conteneur a déjà son entrée (ci-dessous), et ce modèle sans nom
      // tombait dans la première app de la liste (une variante « Conteneur » en trop dans Agregarr, signalé le 25 novembre 2026).
      // « Activité des appareils » (Maison, variante 4) n'est pas proposée (décision propriétaire, 26/11/2026).
      const types = Object.keys(TAILLES).filter((t) => !['prive-appareil', 'prive-catalogue', 'prive-conteneur', 'prive-activite'].includes(t));
      // Horloge numérique retirée de la galerie : elle faisait double emploi avec l'horloge par défaut (26/11/2026).
      const VARIANTES_MASQUEES = new Set(['horloge:numerique', 'disques:synology']);
      // Home Assistant n'a plus de widget (demande du propriétaire, 25 novembre 2026) ; son conteneur reste dans le widget Conteneurs.
      const sansWidget = conteneursConnus.filter((n) => !/^home-?assistant\d*$/i.test(n) && filtre(n));
      // Toutes les possibilités, rangées par « app » (service) comme dans la galerie de widgets d'iPadOS : liste d'apps, puis carrousel de ses widgets.
      const entrees = [];
      // Un widget retiré de l'accueil reste proposé sous son nom : le modèle générique de même réglage ferait une « variante »
      // identique (Disques, signalé le 8 décembre 2026). Le premier venu, celui de l'utilisateur, l'emporte.
      const vus = new Set();
      const ajoutE = (groupe, nom, type, tailles, action, config = configParDefaut(type)) => {
        const formats = tailles.filter(([w]) => w <= cfg().cols);
        if (!formats.length || !(filtre(nom) || filtre(groupe))) return;
        // « app » ne change pas l'aperçu ; pour Disques, seule la baie compte (la variante la répète).
        const { app, ...reglages } = type === 'disques' ? { source: config.variante ?? config.source ?? 'nexus' } : config;
        const cle = JSON.stringify([type, Object.entries(reglages).sort()]);
        if (!vus.has(cle)) { vus.add(cle); entrees.push({ groupe, nom, type, tailles: formats, action, config }); }
      };
      for (const [k, w] of libres) ajoutE(groupeWidget(w.type, w.label, w.config), w.label, w.type, listeTailles(w), (w1, h1, cible) => { const ok = ajouterWidget(k, w1, h1, cible); if (ok && !cible) panneauAjouter(); return ok; }, w.config);
      for (const t of types) {
        const variantes = VARIANTES_WIDGETS[t] ? Object.entries(VARIANTES_WIDGETS[t]).filter(([v]) => !VARIANTES_MASQUEES.has(t + ':' + v)).map(([v, modele]) =>
          { return { ...modele, config: configurationVariante(t, v) }; })
          : [];
        if (!variantes.length) variantes.push({ nom: NOMS_TYPES[t], tailles: TAILLES_AUTORISEES[t], config: configParDefaut(t) });
        for (const { nom: n, tailles, config } of variantes) {
          ajoutE(groupeWidget(t, NOMS_TYPES[t], config), n, t, tailles, (w, h, cible) => {
            const k = idUnique(slug(n), modele.widgets);
            modele.widgets[k] = { type: t, label: n, config: structuredClone(config) };
            const ok = ajouterWidget(k, w, h, cible);
            if (!ok) delete modele.widgets[k];
            return ok;
          }, config);
        }
      }
      // Appareils déjà reliés au portail (box, NAS, imprimante, consoles, Apple TV) : un widget riche (valeurs, état), jamais de nom de conteneur à saisir.
      for (const [sid, nom] of APPAREILS_RICHES) {
        // L’électricité n’a que des variantes. La Freebox et le Synology gardent aussi leur carte standard.
        const variantes = Object.entries(VARIANTES_WIDGETS['prive-appareil'] ?? {}).filter(([, v]) => v.appareil === sid);
        const modeles = variantes.map(([v, m]) => ({ nomW: m.nom, tailles: m.tailles, config: { appareil: sid, variante: v } }));
        if (!variantes.length || sid !== 'enedis') modeles.push({ nomW: nom, tailles: formatsAppareil(sid), config: { appareil: sid } });
        for (const { nomW, tailles, config } of modeles) {
          const varianteAppareil = config.variante && sid !== 'enedis';
          ajoutE(NOMS_SERVEURS[sid] ?? nom, nomW, 'prive-appareil', tailles, (w, h, cible) => {
            const k = idUnique('app-' + sid, modele.widgets);
            modele.widgets[k] = { type: 'prive-appareil', label: sid === 'enedis' ? nom : nomW, config: structuredClone(config) };
            const ok = ajouterWidget(k, w, h, cible);
            if (!ok) delete modele.widgets[k]; else if (!cible && !varianteAppareil) panneauAjouter();
            return ok;
          }, config);
        }
      }
      for (const n of sansWidget) {
        const service = serviceDuConteneur(n);
        const config = { conteneur: n, ...(service ? { service } : {}) };
        ajoutE(service ? nomGroupe(service) : n, n, 'prive-conteneur', taillesConteneur(service, n), (w, h, cible) => {
          const k = idUnique('ctr-' + slug(n), modele.widgets);
          modele.widgets[k] = { type: 'prive-conteneur', label: n, config };
          const ok = ajouterWidget(k, w, h, cible);
          if (!ok) delete modele.widgets[k]; else if (!cible) panneauAjouter();
          return ok;
        }, config);
      }
      const parGroupe = new Map();
      for (const e of entrees) { if (!parGroupe.has(e.groupe)) parGroupe.set(e.groupe, []); parGroupe.get(e.groupe).push(e); }
      const groupes = [...parGroupe].sort(([a], [b]) => a.localeCompare(b, 'fr'));
      // Grande feuille : liste d'apps à gauche, détail du widget à droite (comme la galerie d'iPadOS sur grand écran).
      const lateral = matchMedia('(min-width: 761px)').matches && groupes.length > 0;
      const detail = el('div', { classe: 'galerie-detail' });
      if (lateral && !groupes.some(([g]) => g === groupeAjout)) groupeAjout = groupes[0][0];
      const lignes = groupes.map(([groupe, liste]) => {
        const service = liste.find(({ config }) => config.service)?.config.service;
        const id = service ?? slug(groupe);
        const ligne = el('button', { type: 'button', classe: 'galerie-ligne', 'aria-label': `${groupe} : ${liste.length} ${liste.length > 1 ? 'widgets' : 'widget'}`,
          'aria-current': lateral ? String(groupe === groupeAjout) : null,
          onclick: () => {
            if (!lateral) { galerie(groupe, liste); return; }
            groupeAjout = groupe;
            ligne.parentElement.querySelectorAll('.galerie-ligne').forEach((n) => n.setAttribute('aria-current', String(n === ligne)));
            galerie(groupe, liste, detail);
          } },
          imageIconeApp(iconeGroupe(groupe, id), { classe: 'galerie-icone' }, { id }),
          el('span', { classe: 'galerie-texte' }, el('b', { texte: groupe }), el('small', { texte: liste.length + (liste.length > 1 ? ' widgets' : ' widget') })),
          el('span', { classe: 'galerie-fleche', 'aria-hidden': 'true', texte: '›' }));
        return ligne;
      });
      if (!lignes.length) return [el('p', { classe: 'muet', texte: q() ? 'Aucun widget ne correspond.' : 'Rien à ajouter pour le moment.' })];
      const colonne = el('div', { classe: 'galerie-liste', role: 'list' }, lignes);
      if (!lateral) return [colonne];
      colonne.classList.add('galerie-liste-laterale');
      const choisi = groupes.find(([g]) => g === groupeAjout);
      galerie(choisi[0], choisi[1], detail);
      return [el('div', { classe: 'galerie-large' }, colonne, detail)];
    };
    const dessiner = () => {
      nettoyerGalerie();
      zone.setAttribute('aria-label', 'Widgets');
      zone.replaceChildren(...widgetsOnglet().filter(Boolean));
    };
    const recherche = el('input', { type: 'search', classe: 'ajout-recherche', placeholder: 'Rechercher', 'aria-label': 'Rechercher', value: rechercheAjout });
    recherche.addEventListener('input', () => { rechercheAjout = recherche.value; dessiner(); });
    // La feuille s'ouvre avant le dessin : l'ouverture invalide les galeries déjà construites (numéro de génération),
    // et celle de la première app, dessinée trop tôt, perdait son aperçu et le suivi de ses tailles (#876).
    feuilleGrande = true;
    ouvrir('Ajouter', recherche, info, zone);
    dessiner();
  }


  // ---------- Fond d’écran ----------
  // Bulle d'information du premier passage, comme sur iPadOS (« Ajouter des widgets en modes portrait et paysage »).
  // Elle n'apparaît qu'une fois : le navigateur retient qu'elle a été lue (clé locale, sans effet si le stockage est bloqué).
  const CLE_BULLE_FOND = 'portail.bulle-fond-vue';
  function bulleModesDuFond(dialogue, contenu, retourFocus) {
    try { if (localStorage.getItem(CLE_BULLE_FOND)) return; } catch { /* stockage bloqué : la bulle s'affiche à chaque fois */ }
    const fermer = () => {
      try { localStorage.setItem(CLE_BULLE_FOND, '1'); } catch { /* stockage bloqué : tant pis, la bulle reviendra */ }
      bulle.remove(); contenu.inert = false; retourFocus.focus({ preventScroll: true });
    };
    const ok = el('button', { type: 'button', classe: 'fond-pilule fond-bulle-ok', texte: 'Continuer', onclick: fermer });
    const bulle = el('div', { classe: 'fond-bulle', role: 'alertdialog', 'aria-labelledby': 'fond-bulle-titre', 'aria-describedby': 'fond-bulle-texte' },
      el('h3', { id: 'fond-bulle-titre', texte: 'Ajouter des widgets en modes portrait et paysage' }),
      el('p', { id: 'fond-bulle-texte', texte: 'Le même fond d’écran sert en portrait et en paysage : l’image est recadrée selon l’écran. Les widgets se réorganisent aussi selon la largeur de l’écran.' }),
      ok);
    bulle.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermer(); } });
    contenu.inert = true;
    dialogue.append(bulle);
    ok.focus({ preventScroll: true });
  }

  function panneauFond() {
    if (dialogueFond.isConnected || terminaisonEnCours || deconnexionEnCours || !modele.pages.length) return;
    const r = modele.reglages;
    const initial = r.fond;
    // Galerie : le catalogue livré, plus le fond actuel s'il n'en fait pas partie (image importée ou ancienne disposition).
    const actuel = initial.mode === 'image' && (initial.chemin || initial.repli) && !fondLivre(initial.chemin || initial.repli) && !estFondPrive(initial.chemin || initial.repli)
      ? { id: 'actuel', nom: 'Fond actuel', chemin: initial.chemin || initial.repli, repli: initial.repli || initial.chemin,
        miniature: initial.chemin || initial.repli, x: initial.x ?? 50, y: initial.y ?? 50 } : null;
    const livres = actuel ? [actuel, ...FONDS_LIVRES] : FONDS_LIVRES;
    const typeInitial = initial.mode === 'image' ? 'paire' : initial.mode;   // plus de photo envoyée : seules les images du portail sont proposées
    let type = typeInitial, flou = initial.flou, luminosite = r.luminosite;
    const defaut = fondLivre(FOND_ARDOISE);
    const paire = type === 'paire' ? { ...initial } : { chemin: defaut.chemin, repli: defaut.repli, x: defaut.x, y: defaut.y };
    let couleur = initial.couleur || '#38617b', baseDegrade = couleur;
    let couleurFin = initial.couleurFin || '#152735';
    let enCours = false;
    let teinte = decomposerCouleur(couleur)[0];
    let degradeInitialise = initial.mode === 'degrade';
    const page = modele.pages[pageReelle()];
    const apercu = miniature(page && !page.prive ? page : modele.pages.find((p) => !p.prive) || modele.pages[0], initial);
    apercu.classList.add('fond-apercu');
    const couche = apercu.querySelector('.mini-fond');
    const zone = el('div', { classe: 'fond-scene' }, apercu);
    const zoneOptions = el('div', { classe: 'fond-options' });
    const retour = el('p', { classe: 'fond-retour', role: 'status' });
    const annuler = el('button', { type: 'button', classe: 'fond-pilule', autofocus: true, texte: 'Annuler',
      onclick: () => dialogueFond.close() });
    const ok = el('button', { type: 'button', classe: 'fond-pilule fond-ok', texte: 'OK', onclick: confirmer });
    const types = [
      ['paire', 'Paire', 'fond'], ['couleur', 'Couleur', 'couleur'], ['degrade', 'Dégradé', 'degrade'],
    ];
    const radios = types.map(([id, texte, dessin]) => {
      const input = el('input', { type: 'radio', name: 'choix-fond', value: id, checked: id === type });
      input.addEventListener('change', () => {
        type = id;
        if (type === 'degrade' && !degradeInitialise) {
          degradeInitialise = true;
          baseDegrade = couleur;
          const [h, s, l] = decomposerCouleur(couleur);
          couleurFin = composerCouleur(h, s, Math.max(4, l - 24));
        }
        retour.textContent = '';
        options();
        actualiser(true);
      });
      return el('label', { classe: 'fond-choix' }, input, el('span', { classe: 'fond-rond' }, icone(dessin)), el('span', { texte }));
    });
    const bascule = el('button', { type: 'button', classe: 'fond-choix fond-interrupteur', role: 'switch', 'aria-checked': !!flou,
      onclick: () => { flou = flou ? 0 : initial.flou || 100; actualiser(); } },
    el('span', { classe: 'fond-rond' }, icone('flou')), el('span', { texte: 'Flou' }));
    const rang = el('div', { classe: 'fond-commandes' },
      el('div', { classe: 'fond-choix-groupe', role: 'radiogroup', 'aria-label': 'Type de fond d’écran' }, radios), bascule);
    const luminositeImage = curseur('Luminosité du fond', .3, 1.3, .02, luminosite, (v) => { luminosite = v; actualiser(); });
    const panneau = el('div', { classe: 'fond-composition' }, zone,
      el('div', { classe: 'fond-pied' }, retour, rang, zoneOptions, luminositeImage));
    dialogueFond.replaceChildren(el('header', { classe: 'fond-en-tete' },
      annuler, el('h2', { id: 'titre-dialogue-fond', texte: 'Modifier le fond d’écran' }), ok), panneau);

    function cadrer() {
      const ecran = $('ecran');
      const largeur = ecran.clientWidth, hauteur = ecran.clientHeight;
      apercu.style.setProperty('--largeur-mini', largeur + 'px');
      apercu.style.setProperty('--hauteur-mini', hauteur + 'px');
      apercu.style.setProperty('--ratio-mini', `${largeur} / ${hauteur}`);
      const ratio = largeur / hauteur;
      apercu.style.width = Math.min(zone.clientWidth, zone.clientHeight * ratio, largeur * .78) + 'px';
    }

    function choix() {
      if (type === 'couleur') return { mode: 'couleur', couleur, flou };
      if (type === 'degrade') return { mode: 'degrade', couleur: baseDegrade, couleurFin, flou };
      const image = paire;
      return { mode: 'image', chemin: image.chemin || '',
        repli: image.repli || (fondLivre(image.chemin)?.repli ?? image.chemin) || '',
        x: image.x, y: image.y, flou };
    }

    let animation;
    function actualiser(fondu = false) {
      const sombre = document.body.classList.contains('sombre');
      peindreApercuFond(couche, choix(), { sombre, luminosite });
      bascule.setAttribute('aria-checked', String(!!flou));
      ok.disabled = enCours;
      if (fondu && !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.body.classList.contains('reduire-animations')) {
        animation?.cancel();
        animation = couche.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
      }
    }

    function curseur(nom, min, max, step, valeur, modifier) {
      const input = el('input', { type: 'range', min, max, step, value: valeur });
      input.addEventListener('input', () => modifier(input.valueAsNumber));
      return el('label', { classe: 'fond-curseur' }, el('span', { texte: nom }), input);
    }

    function echantillon(nom, fond, actif, action) {
      const bouton = el('button', { type: 'button', classe: 'fond-echantillon', 'aria-label': nom, 'aria-pressed': actif, onclick: action });
      bouton.style.backgroundImage = peintureFond(fond);
      return bouton;
    }

    function actualiserEchantillons(liste, actif) {
      [...liste.children].forEach((bouton, i) => bouton.setAttribute('aria-pressed', String(i === actif)));
    }

    // Images du portail : seules les images fournies sont proposées. Les miniatures sont légères et chargées à la demande :
    // l'image pleine taille n'est demandée que pour l'aperçu du fond choisi.
    const correspond = (fond) => (paire.chemin || paire.repli) === fond.chemin;
    function optionsImages() {
      const galerie = el('div', { classe: 'fond-galerie fond-galerie-images', role: 'group', 'aria-label': 'Fonds d’écran proposés' });
      livres.forEach((fond, i) => {
        const bouton = el('button', { type: 'button', classe: 'fond-vignette', 'aria-pressed': String(correspond(fond)), onclick: () => {
          if (!correspond(fond)) Object.assign(paire, { chemin: fond.chemin, repli: fond.repli, x: fond.x, y: fond.y });
          [...galerie.children].forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
          retour.textContent = '';
          actualiser(true);
        } },
        el('span', { classe: 'fond-vignette-image', 'aria-hidden': 'true' },
          el('img', { src: fond.miniature, alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' })),
        el('span', { classe: 'fond-vignette-nom', texte: fond.nom }));
        galerie.append(bouton);
      });
      zoneOptions.append(galerie);
    }

    function optionsCouleur() {
      const palette = ['#38617b', '#526f56', '#825466', '#9a7150', '#5a5180', '#34343a'];
      const liste = el('div', { classe: 'fond-galerie' });
      const [h, s, l] = decomposerCouleur(couleur);
      const valeurs = [teinte || h, s, l];
      const curseurs = el('div', { classe: 'fond-curseurs' }, ['Teinte', 'Saturation', 'Luminosité de la couleur'].map((nom, i) =>
        curseur(nom, 0, i === 0 ? 360 : 100, 1, valeurs[i], (v) => {
          valeurs[i] = v;
          teinte = valeurs[0];
          couleur = composerCouleur(...valeurs);
          actualiserEchantillons(liste, palette.indexOf(couleur));
          actualiser();
        })));
      palette.forEach((hex, i) => liste.append(echantillon(['Bleu', 'Vert', 'Rose', 'Ocre', 'Violet', 'Gris'][i],
        { mode: 'couleur', couleur: hex }, couleur === hex, () => {
          couleur = hex;
          valeurs.splice(0, 3, ...decomposerCouleur(hex));
          teinte = valeurs[0];
          curseurs.querySelectorAll('input').forEach((n, k) => { n.value = valeurs[k]; });
          actualiserEchantillons(liste, i);
          actualiser(true);
        })));
      zoneOptions.append(liste, curseurs);
    }

    function optionsDegrade() {
      const liste = el('div', { classe: 'fond-galerie' });
      const second = el('input', { type: 'color', value: couleurFin, 'aria-label': 'Deuxième couleur' });
      const premier = el('input', { type: 'color', value: baseDegrade, 'aria-label': 'Première couleur' });
      function variantes() {
        const [h, s, l] = decomposerCouleur(baseDegrade);
        const couleurs = [[0, 0, 26], [0, 8, -24], [30, 12, 4], [90, 4, 0], [180, -6, -4], [285, 8, 9]]
          .map(([a, b, c]) => composerCouleur((h + a) % 360, Math.max(0, Math.min(100, s + b)), Math.max(4, Math.min(96, l + c))));
        liste.replaceChildren(...couleurs.map((hex, i) => echantillon(`Dégradé ${i + 1}`,
          { mode: 'degrade', couleur: baseDegrade, couleurFin: hex }, hex === couleurFin, () => {
            second.value = couleurFin = hex;
            actualiserEchantillons(liste, i);
            actualiser(true);
          })));
      }
      premier.addEventListener('input', () => { baseDegrade = premier.value; variantes(); actualiser(); });
      second.addEventListener('input', () => { couleurFin = second.value; actualiserEchantillons(liste, -1); actualiser(); });
      variantes();
      zoneOptions.append(liste, el('div', { classe: 'fond-couleurs' },
        el('label', {}, 'Première couleur', premier), el('label', {}, 'Deuxième couleur', second)));
    }

    function options() {
      zoneOptions.replaceChildren();
      if (type === 'couleur') optionsCouleur();
      else if (type === 'degrade') optionsDegrade();
      else optionsImages();
    }

    async function confirmer() {
      if (ok.disabled) return;
      enCours = true;
      annuler.disabled = ok.disabled = true;
      zoneOptions.inert = rang.inert = luminositeImage.inert = true;
      retour.textContent = 'Enregistrement…';
      try {
        const reglages = { fond: choix(), luminosite };
        const rep = await api('disposition', { method: 'PUT', corps: { ...enregistree, reglages: { ...enregistree.reglages, ...reglages } } });
        if (!rep.ok) throw new Error(rep.donnees?.erreur || 'Enregistrement impossible. Réessayez.');
        const disposition = rep.donnees;
        if (quitte) return;
        enregistree = clone(disposition);
        modele.rev = enregistree.rev;
        const { fond, flouFond } = disposition.reglages;
        Object.assign(modele.reglages, { fond, flouFond, luminosite: disposition.reglages.luminosite });
        redessiner();
        dialogueFond.close();
      } catch (e) {
        retour.textContent = e.message || 'Enregistrement impossible. Réessayez.';
      } finally {
        enCours = false;
        annuler.disabled = zoneOptions.inert = rang.inert = luminositeImage.inert = false;
        if (dialogueFond.open) actualiser();
      }
    }

    dialogueFond.oncancel = (e) => {
      if (enCours) e.preventDefault();
    };
    const taille = new ResizeObserver(cadrer);
    const theme = new MutationObserver(() => actualiser());
    dialogueFond.addEventListener('close', () => {
      taille.disconnect();
      theme.disconnect();
      animation?.cancel();
      dialogueFond.remove();
      if (fenetre.estOuverte()) fenetre.rafraichir();
      personnaliser.focus({ preventScroll: true });
    }, { once: true });
    document.body.append(dialogueFond);
    options();
    actualiser();
    dialogueFond.showModal();
    cadrer();
    bulleModesDuFond(dialogueFond, panneau, annuler);
    taille.observe(zone);
    theme.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  // ---------- Modifier les pages ----------
  function miniature(pg, fondForce = null) {
    const accueil = $('ecran'), piste = $('pages');
    const { cols, placee } = dimensionsGrille();
    const source = [...piste.querySelectorAll('.page[data-p]')].find((n) => n.dataset.pageId === pg.id);
    const vignette = el('div', { classe: 'mini-cadre', 'aria-hidden': 'true', inert: true });
    const r = modele.reglages;
    const toile = el('div', { classe: 'mini-toile' });
    const couche = el('div', { classe: 'mini-fond' });
    const prive = pg.prive === true && !fondForce;
    peindreApercuFond(couche, prive ? FOND_PRIVE : fondForce ?? r.fond, { sombre: document.body.classList.contains('sombre'), luminosite: prive ? 1 : r.luminosite });
    toile.append(couche);
    const contenu = el('div', { classe: 'page mini-contenu' });
    contenu.style.setProperty('--cols', cols);
    const dimensions = getComputedStyle(accueil);
    for (const variable of ['--cell', '--cell-h', '--zoom-el', '--zoom-dock']) {
      contenu.style.setProperty(variable, dimensions.getPropertyValue(variable));
    }
    contenu.style.height = piste.clientHeight + 'px';
    const groupe = creerGroupeMinuteurs();
    const pageVue = redirigerReseauHistorique(redirigerElectriciteHistorique(modele)).pages.find((page) => page.id === pg.id) ?? pg;
    for (const it of projeterPage(pageVue.elements, cols)) {
      const existant = [...(source?.children ?? [])].find((n) => n.dataset.type === it.type && n.dataset.id === (it.ancienId ?? it.id));
      const noeud = existant?.cloneNode(true) ?? groupe.construire(() => fabriquerElementPage(modele, it));
      if (!noeud) continue;
      noeud.classList.add('element');
      noeud.dataset.type = it.type;
      noeud.style.gridColumn = placee ? `${it.col + 1} / span ${it.w}` : `span ${it.w}`;
      noeud.style.gridRow = placee ? `${it.lig + 1} / span ${it.h}` : `span ${it.h}`;
      contenu.append(noeud);
    }
    groupe.arreter();
    const dock = el('div', { classe: 'mini-dock' }, [...$('dock').querySelectorAll('.tuile')].map((n) => n.cloneNode(true)));
    for (const n of [contenu, dock]) {
      n.querySelectorAll('.retirer, .redim-widget').forEach((c) => c.remove());
      n.querySelectorAll('[id]').forEach((c) => c.removeAttribute('id'));
    }
    toile.append(contenu, dock);
    vignette.append(toile);
    return vignette;
  }

  function panneauPages() {
    const contenu = contenuPages();
    const ok = pastilleBouton('OK', 'coche', () => dialoguePages.close(), 'pb-verre');
    ok.autofocus = true;
    dialoguePages.replaceChildren(
      el('header', { classe: 'dialogue-pages-tete' }, el('h2', { id: 'titre-dialogue-pages', texte: 'Modifier les pages' }), ok),
      el('div', { classe: 'dialogue-pages-corps' }, contenu));
    dialoguePages.showModal();
  }
  dialoguePages.addEventListener('close', () => {
    rafraichirPages = null;
    dialoguePages.replaceChildren();
  });

  function contenuPages(rafraichirReglages) {
    const avis = el('p', { classe: 'pages-avis', role: 'status' });
    const grille = el('div', { classe: 'grille-pages', role: 'group', 'aria-label': 'Ordre des pages' });
    const cartesActives = () => [...grille.querySelectorAll('[data-carte-page]')];
    const trouveCarte = (id) => cartesActives().find((n) => n.dataset.cartePage === id);
    const nbPub = () => F().pages.filter((p) => !p.prive).length;
    const reduire = () => document.body.classList.contains('reduire-animations') || matchMedia('(prefers-reduced-motion: reduce)').matches;

    function numeroter() {
      const cartes = cartesActives();
      cartes.forEach((carte, i) => {
        const nom = `Page ${i + 1}`;
        const coche = carte.querySelector('.coche-page');
        const saisie = carte.querySelector('.mini-saisie');
        saisie.setAttribute('aria-label', nom + (!coche ? ', privée' : coche.getAttribute('aria-pressed') === 'true' ? ', visible' : ', masquée'));
        coche?.setAttribute('aria-label', `Afficher la page ${i + 1} sur cet appareil`);
        carte.querySelector('.mini-nom').textContent = nom;
        carte.querySelector('.mini-moins').setAttribute('aria-label', `Supprimer la page ${i + 1}`);
        const [gauche, droite] = carte.querySelectorAll('.mini-fleche');
        gauche.setAttribute('aria-label', `Avancer la page ${i + 1}`);
        droite.setAttribute('aria-label', `Reculer la page ${i + 1}`);
        gauche.disabled = i === 0;
        droite.disabled = i === cartes.length - 1;
        carte.querySelector('select')?.setAttribute('aria-label', `Type de la page ${i + 1}`);
      });
    }

    function deplacer(pg, carteCible) {
      const carte = trouveCarte(pg.id);
      if (!carte || !carteCible || carte === carteCible) return;
      const pages = F().pages, depart = pages.indexOf(pg);
      const destination = pages.findIndex((p) => p.id === carteCible.dataset.cartePage);
      if (depart < 0 || destination < 0) return;
      const focus = carte.contains(document.activeElement) ? document.activeElement : carte.querySelector('.mini-saisie');
      const avant = reduire() ? [] : cartesActives().map((n) => [n, n.getBoundingClientRect()]);
      const ancre = depart < destination ? carteCible.nextElementSibling : carteCible;
      pages.splice(depart, 1);
      pages.splice(destination, 0, pg);
      if (typeof grille.moveBefore === 'function') grille.moveBefore(carte, ancre);
      else grille.insertBefore(carte, ancre);
      numeroter();
      marquer();
      redessiner();
      (focus.disabled ? carte.querySelector('.mini-saisie') : focus).focus();
      const arrivees = avant.map(([n, origine]) => [n, origine, n.getBoundingClientRect()]);
      for (const [n, origine, fin] of arrivees) {
        if (origine.x === fin.x && origine.y === fin.y) continue;
        n.animate([{ transform: `translate(${origine.x - fin.x}px, ${origine.y - fin.y}px)` }, { transform: 'none' }],
          { duration: 180, easing: 'ease-out' });
      }
      avis.textContent = `Page déplacée en position ${cartesActives().indexOf(carte) + 1}.`;
    }

    function dessiner() {
      const pages = F().pages;
      const accueil = $('ecran');
      grille.style.setProperty('--largeur-mini', accueil.clientWidth + 'px');
      grille.style.setProperty('--hauteur-mini', accueil.clientHeight + 'px');
      grille.style.setProperty('--ratio-mini', `${accueil.clientWidth} / ${accueil.clientHeight}`);
      const liste = pages.filter((pg) => privees || !pg.prive);
      const visibles = new Set(filtrerPagesMasquees(pages.map((p) => ({ p })), masquees).map(({ p }) => p.id));
      const cartes = liste.map((pg) => {
        const index = () => cartesActives().indexOf(carte);
        const nom = () => `Page ${index() + 1}`;
        const voisine = (d) => cartesActives()[index() + d];
        const affichee = visibles.has(pg.id);
        const supprime = () => {
          if (!pg.prive && nbPub() <= 1) { avis.textContent = 'Il faut garder au moins une page publique.'; return; }
          if (pg.elements.length && !confirm(`${nom()} contient ${pg.elements.length} élément(s). Les retirer de l’accueil et supprimer la page ?`)) return;
          const numero = nom(), suivante = (voisine(1) ?? voisine(-1))?.dataset.cartePage;
          pages.splice(pages.indexOf(pg), 1);
          for (const profil of modele.profils ?? []) profil.pages = profil.pages.filter((id) => id !== pg.id);
          if (masquees.delete(pg.id)) visibiliteModifiee = true;
          marquer();
          redessiner();
          dessiner();
          (trouveCarte(suivante)?.querySelector('.mini-saisie') ?? grille.querySelector('.nouvelle'))?.focus();
          avis.textContent = `${numero} supprimée.`;
        };
        const vignette = miniature(pg);
        const saisie = el('div', { classe: 'mini-saisie', tabindex: 0, role: 'group',
          'aria-keyshortcuts': 'ArrowLeft ArrowRight ArrowUp ArrowDown' }, vignette);
        saisie.addEventListener('keydown', (ev) => {
          if (ev.key.startsWith('Arrow') && !ev.ctrlKey && !ev.metaKey) {
            ev.preventDefault();
            deplacer(pg, voisine(['ArrowLeft', 'ArrowUp'].includes(ev.key) ? -1 : 1));
          }
        });
        const controle = pg.prive ? el('span', { classe: 'mini-privee', texte: 'Privée' })
          : el('button', { type: 'button', classe: affichee ? 'coche-page oui' : 'coche-page',
            'aria-pressed': String(affichee),
            onclick: () => {
              if (affichee && pages.filter((p) => !p.prive && visibles.has(p.id)).length <= 1) {
                avis.textContent = 'Il faut garder au moins une page publique visible.'; return;
              }
              if (affichee) masquees.add(pg.id); else masquees.delete(pg.id);
              const numero = nom();
              visibiliteModifiee = true;
              boutonAnnuler.hidden = false;
              if (!enEdition) redessiner();
              dessiner();
              trouveCarte(pg.id)?.querySelector('.coche-page').focus();
              avis.textContent = affichee ? `${numero} masquée sur cet appareil.` : `${numero} affichée sur cet appareil.`;
            } }, affichee ? icone('coche') : null);
        // Dans Réglages, le type d’une page garde sa commande dédiée.
        const typePage = rafraichirReglages && el('select', { onchange: (ev) => {
          const champ = ev.currentTarget;
          const privee = champ.value === 'privee';
          if (privee && nbPub() <= 1) {
            avis.textContent = 'Il faut garder au moins une page publique.';
          } else if (!privee && pg.elements.some((it) => estElementPrive(it.type, it.id))) {
            avis.textContent = `${nom()} contient des éléments privés. Retirez-les avant de la rendre publique.`;
          } else {
            const numero = nom();
            if (privee) pg.prive = true; else delete pg.prive;
            if (masquees.delete(pg.id)) visibiliteModifiee = true;
            marquer();
            redessiner();
            dessiner();
            trouveCarte(pg.id)?.querySelector('select')?.focus();
            avis.textContent = privee ? `${numero} devenue privée.` : `${numero} devenue publique.`;
            return;
          }
          champ.value = pg.prive ? 'privee' : 'publique';
        } }, el('option', { value: 'publique', selected: !pg.prive, texte: 'Page publique' }),
        el('option', { value: 'privee', selected: pg.prive === true, texte: 'Page privée' }));
        const carte = el('div', { classe: affichee ? 'carte-page' : 'carte-page masquee', 'data-carte-page': pg.id },
          saisie,
          pg.prive ? el('span', { classe: 'badge-prive', 'aria-hidden': 'true' }, icone('cadenas')) : null,
          el('button', { type: 'button', classe: 'mini-moins', onclick: supprime, texte: '−' }),
          el('div', { classe: 'mini-bas' },
            el('button', { type: 'button', classe: 'mini-fleche', onclick: () => deplacer(pg, voisine(-1)) }, icone('gauche')),
            controle,
            el('button', { type: 'button', classe: 'mini-fleche', onclick: () => deplacer(pg, voisine(1)) }, icone('droite'))),
          el('span', { classe: 'mini-nom', 'aria-hidden': 'true' }), typePage || null);
        let geste, repere, animation;
        const cibleSous = (x, y) => {
          const n = document.elementFromPoint(x, y)?.closest('[data-carte-page]');
          return n && grille.contains(n) && n !== carte ? n : null;
        };
        function actualiserCible() {
          if (!geste?.glisse || !grille.isConnected) return;
          const cible = cibleSous(geste.clientX, geste.clientY);
          if (cible !== repere) {
            repere?.classList.remove('depot-page');
            repere = cible;
            repere?.classList.add('depot-page');
          }
          const zone = grille.closest('.dialogue-pages-corps, .ios-detail-contenu');
          if (!zone) return;
          const rect = zone.getBoundingClientRect();
          const y = geste.clientY;
          if (y < rect.top || y > rect.bottom) return;
          const v = y < rect.top + 36 ? -12 : y > rect.bottom - 36 ? 12 : 0;
          const avant = zone.scrollTop;
          if (v) zone.scrollTop += v;
          if (zone.scrollTop !== avant) animation = requestAnimationFrame(actualiserCible);
        }
        saisie.addEventListener('pointerdown', (ev) => {
          if (ev.button !== 0 || !ev.isPrimary) return;
          geste = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, glisse: false };
          saisie.setPointerCapture(ev.pointerId);
        });
        saisie.addEventListener('pointermove', (ev) => {
          if (geste?.id !== ev.pointerId || !geste.glisse && Math.hypot(ev.clientX - geste.x, ev.clientY - geste.y) < 8) return;
          geste.glisse = true;
          geste.clientX = ev.clientX;
          geste.clientY = ev.clientY;
          carte.classList.add('deplacee');
          cancelAnimationFrame(animation);
          actualiserCible();
        });
        const fin = (ev) => {
          if (geste?.id !== ev.pointerId) return;
          const cible = geste.glisse && ev.type === 'pointerup' ? cibleSous(ev.clientX, ev.clientY) : null;
          geste = null;
          cancelAnimationFrame(animation);
          carte.classList.remove('deplacee');
          repere?.classList.remove('depot-page');
          repere = null;
          if (cible) deplacer(pg, cible);
        };
        for (const evenement of ['pointerup', 'pointercancel', 'lostpointercapture']) saisie.addEventListener(evenement, fin);
        return carte;
      });
      const ajout = el('button', { type: 'button', classe: 'carte-page nouvelle', onclick: () => {
        const id = nouvelIdentifiant('page', pages);
        pages.push({ id, elements: [] });
        marquer();
        if (dialoguePages.open) {
          redessiner(id);
          dialoguePages.close();
        } else {
          void fenetre.fermer(false, { silencieux: true, immediat: true });
          if (enEdition) redessiner(id); else demarrerEdition(id);
        }
        msg.textContent = 'Ajoutez une app ou un widget pour conserver cette page.';
      } }, el('span', { classe: 'mini-cadre nouvelle-vide', 'aria-hidden': 'true', texte: '+' }), el('span', { texte: 'Nouvelle page' }));
      grille.replaceChildren(...cartes, ajout);
      numeroter();
    }

    dessiner();
    if (!rafraichirReglages) rafraichirPages = dessiner;
    const aide = el('p', { classe: 'pages-aide', texte: 'Décochez une page publique pour la masquer sur cet appareil.' });
    if (!brouillonDisponible()) return [aide, avis, grille];

    grille.inert = true;
    const reprendre = el('button', { type: 'button', classe: 'valider', texte: 'Reprendre les modifications', onclick: () => avecBrouillon(() => {
      reprendre.remove();
      grille.inert = false;
      dessiner();
      avis.textContent = 'Modifications reprises.';
      grille.querySelector('.mini-saisie')?.focus();
    }) });
    return [reprendre, aide, avis, grille];
  }


  // ---------- Barre d'outils ----------
  function enregistrerVisibilite() {
    if (!visibiliteModifiee) return;
    const ids = new Set(F().pages.filter((p) => !p.prive).map((p) => p.id));
    memoriserPagesMasquees([...masquees].filter((id) => ids.has(id)));
    visibiliteModifiee = false;
    boutonAnnuler.hidden = !modifie;
  }

  function refuserEnregistrement(message) {
    if (pousseeModifiee) {
      modele = clone(enregistree); modele.piles ??= {};
      projectionPortrait = null; pousseeModifiee = false; modifie = false;
      boutonAnnuler.hidden = !visibiliteModifiee;
      redessiner();
      message += ' La disposition enregistrée a été rétablie.';
    }
    return { ok: false, message };
  }

  async function sauver() {
    if (!modifie) { enregistrerVisibilite(); return { ok: true }; }
    const corps = restituerEditionPortrait(modele, projectionPortrait);
    if (corps.pages.some((page) => page.elements.some((it) => it.lig + it.h > GRILLE.lignes))) {
      return refuserEnregistrement('Cette page dépasse 16 rangées en portrait.');
    }
    const rep = await api('disposition', { method: 'PUT', corps });
    if (quitte) return { ok: false, message: 'Édition fermée.' };
    if (rep.ok) { pousseeModifiee = false; modele = clone(rep.donnees); projectionPortrait = null; enregistree = clone(rep.donnees); modifie = false; enregistrerVisibilite(); boutonAnnuler.hidden = true; msg.textContent = `Enregistré (révision ${modele.rev}).`; redessiner(); reinitialiserHistorique(); return { ok: true }; }
    if (pousseeModifiee && rep.statut === 409) {
      const recente = await api('disposition');
      if (recente.ok) {
        enregistree = clone(recente.donnees);
        return refuserEnregistrement('La disposition a changé entre-temps.');
      }
    }
    return refuserEnregistrement((rep.donnees?.erreur || 'Refusé.') + (rep.donnees?.details?.length > 1 ? ` (+${rep.donnees.details.length - 1} autre(s))` : ''));
  }
  async function annuler() {
    if (changements() && !confirm('Abandonner les modifications non enregistrées ?')) return;
    const rep = await api('disposition'); if (rep.ok) { pousseeModifiee = false; modele = clone(rep.donnees); projectionPortrait = null; enregistree = clone(rep.donnees); modifie = false; visibiliteModifiee = false; masquees = lirePagesMasquees(); boutonAnnuler.hidden = true; msg.textContent = 'Modifications abandonnées.'; fermerPanneau(); redessiner(); reinitialiserHistorique(); }
  }
  // Commandes flottantes de la modification.
  const TRACES = {
    plus: ['M12 5l0 14', 'M5 12l14 0'],
    pages: ['M12 4l-8 4l8 4l8 -4l-8 -4', 'M4 12l8 4l8 -4', 'M4 16l8 4l8 -4'],
    personnaliser: ['M4 6h4m4 0h8M4 12h10m4 0h2M4 18h3m4 0h9', 'M8 4v4m6 2v4m-7 2v4'],
    pinceau: ['M3 21v-4a4 4 0 1 1 4 4h-4', 'M21 3a16 16 0 0 0 -12.8 10.2', 'M21 3a16 16 0 0 1 -10.2 12.8', 'M10.6 9a9 9 0 0 1 4.4 4.4'],
    coche: ['M5 12l5 5l10 -10'],
    fond: ['M4 5h16v14H4z', 'm4 16 5-5 4 4 3-3 4 4', 'M15 9h.01'],
    couleur: ['M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.5-3.3 1.6 1.6 0 0 1 1.2-2.7H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9Z', 'M7 12h.01M9 7h.01M14 7h.01M17 10h.01'],
    degrade: ['M5 18 18 5M9 20 20 9M4 13l9-9M14 20l6-6'],
    flou: ['M12 3c2 3 7 7 7 11a7 7 0 1 1-14 0c0-4 5-8 7-11Z', 'M8.5 15a3.5 3.5 0 0 0 3.5 3'],
    cadenas: ['M5 11h14v9H5z', 'M8 11V8a4 4 0 0 1 8 0v3'],
    gauche: ['m14 6-6 6 6 6'],
    droite: ['m10 6 6 6-6 6'],
  };
  const icone = (nom) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, TRACES[nom].map((d) => svg('path', { d })));
  const pastilleBouton = (titre, nom, onclick, classe = '') => el('button', { type: 'button', classe: 'pb ' + classe, title: titre, 'aria-label': titre, onclick }, icone(nom));
  // « Terminer » enregistre automatiquement (comme iPadOS : les changements s'appliquent tout de suite) puis quitte l'édition.
  const perdre = () => !changements() || confirm('Les modifications non enregistrées seront perdues.');
  // Comme sur iPad : deux boutons ronds à côté du pinceau, ↶ annule un pas, ↷ le rétablit. Ils apparaissent après une modification.
  // « Tout annuler » (retour à la dernière version enregistrée) reste disponible : appui long sur ↶ ou Maj + clic.
  const tracerFleche = (sens) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: sens < 0 ? 'M9 14 4 9l5-5' : 'M15 14l5-5-5-5' }), svg('path', { d: sens < 0 ? 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11' : 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13' }));
  let appuiLong = null, appuiLongFait = false;
  const boutonPas = el('button', { type: 'button', classe: 'pb pb-verre', 'aria-label': 'Annuler la dernière modification', title: 'Annuler (appui long : tout annuler)',
    onpointerdown: () => { appuiLongFait = false; clearTimeout(appuiLong); appuiLong = setTimeout(() => { appuiLongFait = true; void annuler(); }, 650); },
    onpointerup: () => clearTimeout(appuiLong), onpointerleave: () => clearTimeout(appuiLong), onpointercancel: () => clearTimeout(appuiLong),
    onclick: (e) => {
      if (appuiLongFait) { appuiLongFait = false; return; }
      if (e.shiftKey || !pasHistorique(-1)) void annuler();
    } }, tracerFleche(-1));
  const boutonRetablir = el('button', { type: 'button', classe: 'pb pb-verre', 'aria-label': 'Rétablir la modification annulée', title: 'Rétablir',
    onclick: () => pasHistorique(1) }, tracerFleche(1));
  const boutonAnnuler = el('div', { classe: 'pastille-historique', role: 'group', 'aria-label': 'Historique des modifications', hidden: true }, boutonPas, boutonRetablir);
  let terminaisonEnCours = false;                              // un double clic ne doit pas envoyer deux enregistrements
  async function terminer() {
    if (quitte || terminaisonEnCours || deconnexionEnCours) return;
    terminaisonEnCours = true;
    annulerGlisser?.();
    try {
      if (changements()) { const r = await sauver(); if (!r.ok) { msg.textContent = r.message; return; } }
      quitter(); surFin(enregistree, privees);
    } finally { terminaisonEnCours = false; }
  }
  // « Annuler » (et Échap) quitte sans enregistrer : l’accueil reprend la dernière version enregistrée, après confirmation
  // s’il y a des changements. Un brouillon éventuel du serveur n’est pas touché.
  function abandonner() {
    if (quitte || terminaisonEnCours || deconnexionEnCours || !perdre()) return;
    quitter(); surFin(enregistree, privees);
  }
  let deconnexionEnCours = false;
  async function verrouillerSession() {
    if (quitte || deconnexionEnCours || terminaisonEnCours || !perdre()) return;
    deconnexionEnCours = true;
    try {
      const r = await api('deconnexion', { method: 'POST', corps: {} });
      if (quitte) return;
      if (!r.ok && r.statut !== 401) return 'Déconnexion impossible. Réessayez.';
      const retourReglages = fenetre.estOuverte();
      quitter();
      verrouiller(retourReglages);
    } finally { deconnexionEnCours = false; }
  }

  const ajouterWidget = () => panneauAjouter();
  // La pastille « pinceau » regroupe les actions de modification de l’accueil.
  const menuPersonnaliser = el('div', { id: 'menu-personnaliser', classe: 'menu-personnaliser', popover: 'auto', role: 'group', 'aria-label': 'Modifier l’écran d’accueil' });
  const personnaliser = el('button', { type: 'button', classe: 'pb pb-verre menu-pinceau', popovertarget: menuPersonnaliser.id,
    title: 'Modifier l’écran d’accueil', 'aria-label': 'Modifier l’écran d’accueil', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icone('pinceau'));
  const commande = (nom, dessin, action) => el('button', { type: 'button', onclick: () => {
    menuPersonnaliser.hidePopover();
    personnaliser.focus({ preventScroll: true });
    action();
  } }, icone(dessin), el('span', { texte: nom }));
  // « Personnaliser » : feuille basse flottante avec aperçu direct (comme iPadOS), au lieu d'ouvrir Réglages > Apparence.
  // Les changements passent par marquer() : ils sont annulables pas à pas et enregistrés par ✓ comme le reste.
  const personnalisation = creerPersonnaliser({
    reglages: () => modele.reglages,
    modifier: () => { marquer(); redessinerDiffere(); },
    surFermeture: () => personnaliser.focus({ preventScroll: true }),
  });
  const ouvrirPersonnaliser = () => personnalisation.ouvrir();
  menuPersonnaliser.append(
    commande('Ajouter un widget', 'plus', ajouterWidget),
    commande('Personnaliser', 'personnaliser', ouvrirPersonnaliser),
    commande('Modifier le fond d’écran', 'fond', panneauFond),
    commande('Modifier les pages', 'pages', panneauPages));
  menuPersonnaliser.addEventListener('toggle', (e) => {
    personnaliser.setAttribute('aria-expanded', String(e.newState === 'open'));
    if (e.newState === 'open') menuPersonnaliser.querySelector('button').focus();
  });
  barre.replaceChildren(
    el('div', { classe: 'pastille-barre gauche' }, personnaliser, boutonAnnuler),
    menuPersonnaliser, msg,
    el('div', { classe: 'pastille-barre droite' },
      el('button', { type: 'button', classe: 'pb pb-verre texte', texte: 'Annuler', title: 'Quitter sans enregistrer', onclick: abandonner }),
      pastilleBouton('Terminer', 'coche', terminer, 'pb-verre ok')));

  const bloquerLiens = (e) => {
    if (document.body.classList.contains('edition') && e.target.closest('a')) e.preventDefault();
  };
  const avantFermeture = (e) => { if (changements()) { e.preventDefault(); e.returnValue = ''; } };
  const surRedim = () => {
    const focus = document.activeElement;
    const carte = focus?.closest('[data-carte-page]');
    redessiner();
    if (rafraichirPages && dialoguePages.open) {
      const rang = carte ? [...carte.querySelectorAll('[tabindex], button')].indexOf(focus) : -1;
      rafraichirPages();
      if (rang >= 0) {
        dialoguePages.querySelector(`[data-carte-page="${CSS.escape(carte.dataset.cartePage)}"]`)
          ?.querySelectorAll('[tabindex], button')[rang]?.focus();
      }
    }
  };

  // Les curseurs redessinent après une courte pause, pas à chaque cran.
  const redessinerDiffere = (() => { let t; return () => { clearTimeout(t); t = setTimeout(redessiner, 120); }; })();

  // ---------- Fenêtre Réglages (façon iPadOS) ----------
  const fenetre = creerFenetre({
    reinitialiser() {
      const suivant = reinitialiserAccueil(restituerEditionPortrait(modele, projectionPortrait));
      if (!suivant) return 'La réorganisation ne tient pas dans les pages disponibles.';
      modele = suivant; projectionPortrait = null; marquer(); redessiner();
      return null;
    },
    modele: () => modele, ressources: () => ressources,
    // Le catalogue a changé la disponibilité d'un module : l'accueil et la recherche suivent sans recharger la page.
    modulesActifs: (liste) => {
      modele.modulesActifs = liste;
      definirModules(liste);
      setDock(dockAffiche(F().dock, { appStoreVisible: liste.includes('appstore') }));
      redessiner();
      dispatchEvent(new CustomEvent('modules-actifs', { detail: liste }));
    },
    pageActuelle: () => Math.min(pageReelle(), F().pages.length - 1),
    enregistrerWidgetConteneurs,
    retirerPlacementApp: (id, dock) => retirerPlacement({
      id, dock, type: 'app', p: Math.min(pageReelle(), F().pages.length - 1),
    }),
    placerApp: (id) => {
      const p = Math.min(pageReelle(), F().pages.length - 1);
      const pos = premierLibre(p, 1, 1);
      if (!pos) return 'Pas de place sur cette page.';
      retirerAppDeLaDisposition(modele, id);
      F().pages[p].elements.push({ type: 'app', id, ...pos, w: 1, h: 1 });
      marquer(); redessiner();
    },
    retirerApp: (id) => { retirerAppDeLaDisposition(modele, id); marquer(); redessiner(); },
    placerAppDock: (id) => {
      if (F().dock.includes(id)) return;
      if (dockPlein()) return 'Le dock est plein.';
      retirerAppDeLaDisposition(modele, id); insererDansDock(id);
      marquer(); redessiner();
    },
    privees: () => privees, setPrivees: (v) => { privees = v; surChoixPrivees(v); msg.textContent = v ? 'Pages privées affichées.' : 'Pages privées masquées.'; redessiner(); },
    ajouterConteneurSuggere: ({ id, nom }) => ajouterConteneur(id, '', nom),
    marquer, redessiner, redessinerDiffere, contenuPages, ajouterConteneur, ajouterAppareilDetecte, ajouterConteneurDetecte: (nom) => ajouterConteneur(nom, serviceDuConteneur(nom)), retirerConteneur, reglerConteneur, widgetDuConteneur, pageDuConteneur, conteneursInfos: () => conteneursInfos, conteneursConnus: () => conteneursConnus, services: SERVICES, formApp: (id, apres) => formApp(id, apres), modifie: changements, enregistrer: sauver,
    modifierAccueil: () => avecBrouillon(() => {
      fenetre.fermer(false, { silencieux: true });
      demarrerEdition();
    }),
    nomAdministrateur, verrouiller: verrouillerSession, ouvrirCentreNotifications,
    apresFermeture: () => {
      if (quitte || enEdition) return;
      if (brouillonRepris) conserverBrouillon();
      quitter();
      surFin(enregistree, privees);
    },
  });

  function capturerBrouillon() {
    return {
      base: clone(enregistree),
      modele: clone(restituerEditionPortrait(modele, projectionPortrait)),
      modifie,
      masquees: visibiliteModifiee ? new Set(masquees) : null,
    };
  }

  function fusionnerAvecBrouillon(courant, priorite) {
    if (brouillon.masquees && courant.masquees && !priorite) return null;
    const repris = fusionnerBrouillon(brouillon.base, enregistree, brouillon.modele, priorite);
    if (!repris) return null;
    const fusion = courant.modifie ? fusionnerBrouillon(enregistree, courant.modele, repris, priorite) : repris;
    const visibilite = priorite === 'courant' ? courant.masquees ?? brouillon.masquees : brouillon.masquees ?? courant.masquees;
    return fusion && { base: courant.base, modele: fusion, modifie: JSON.stringify(fusion) !== JSON.stringify(enregistree), masquees: visibilite };
  }

  function reprendreBrouillon(priorite) {
    if (!brouillonDisponible()) return true;
    const fusion = fusionnerAvecBrouillon(capturerBrouillon(), priorite);
    if (!fusion) return false;
    modele = fusion.modele;
    projectionPortrait = null;
    modifie = fusion.modifie;
    visibiliteModifiee = Boolean(fusion.masquees);
    if (fusion.masquees) masquees = new Set(fusion.masquees);
    reinitialiserHistorique();
    brouillonRepris = true;
    surRepriseBrouillon();
    msg.textContent = 'Modifications reprises.';
    return true;
  }

  function avecBrouillon(continuer) {
    if (reprendreBrouillon()) { continuer(); return; }
    if (dialogueBrouillon) return;
    let choix = false;
    const choisir = (priorite) => {
      if (!reprendreBrouillon(priorite)) return;
      choix = true;
      dialogue.close();
      continuer();
    };
    const dialogue = el('dialog', { classe: 'dialogue-pages', 'aria-labelledby': 'titre-conflit-brouillon' },
      el('header', { classe: 'dialogue-pages-tete' }, el('h2', { id: 'titre-conflit-brouillon', texte: 'Reprendre le brouillon' })),
      el('div', { classe: 'dialogue-pages-corps' },
        el('p', { texte: 'Certains éléments ont aussi changé ailleurs. Les autres modifications du brouillon seront conservées.' }),
        el('button', { type: 'button', classe: 'valider', texte: 'Garder les valeurs actuelles', onclick: () => choisir('courant') }),
        el('button', { type: 'button', classe: 'valider', texte: 'Garder les valeurs du brouillon', onclick: () => choisir('brouillon') }),
        el('button', { type: 'button', texte: 'Annuler', autofocus: true, onclick: () => dialogue.close() })));
    dialogueBrouillon = dialogue;
    dialogue.addEventListener('close', () => {
      dialogue.remove();
      dialogueBrouillon = null;
      if (!choix && !quitte && !enEdition && !fenetre.estOuverte()) {
        quitter();
        surFin(enregistree, privees);
      }
    }, { once: true });
    document.body.append(dialogue);
    dialogue.showModal();
  }

  function demarrerEdition(pageId) {
    if (enEdition) return;
    enEdition = true; document.body.classList.add('edition'); document.body.append(barre, panneau, dialoguePages);
    addEventListener('click', bloquerLiens, true); addEventListener('resize', surRedim);
    const reprise = prendreMaintienAccueil();
    redessiner(reprise?.pageId ?? pageId);
    if (reprise) {
      const p = F().pages.findIndex((page) => page.id === reprise.pageId);
      const noeud = p >= 0 ? ancreElement(p, reprise.type, reprise.id)
        : [...$('dock').querySelectorAll('[data-dock]')].find((n) => n.dataset.dock === reprise.id);
      if (noeud) commencerGlisser(noeud, { kind: p >= 0 ? 'page' : 'dock', p: p >= 0 ? p : undefined,
        type: reprise.type, id: reprise.id }, reprise.debut, reprise);
    }
  }
  const recherche = installerRecherche({ lire: () => ({ disposition: modele, session: true, privees }),
    autorisee: () => enEdition && !fenetre.estOuverte() && !document.querySelector('dialog[open]') });
  const expirerRecherche = () => {
    const retourReglages = fenetre.estOuverte();
    $('dossier').querySelector('dialog[open]')?.close();
    quitter();
    verrouiller(retourReglages, true);
  };
  const sortirAuClavier = (e) => {
    if (e.key === 'Escape' && annulerGlisser) { e.preventDefault(); annulerGlisser(); return; }
    if (e.key !== 'Escape' || e.defaultPrevented || !enEdition || document.querySelector('dialog[open], .menu-personnaliser:popover-open, .menu-contextuel:not([hidden])') || document.body.classList.contains('perso')) return;
    e.preventDefault();
    abandonner();
  };
  addEventListener('keydown', sortirAuClavier);
  function conserverBrouillon() {
    annulerGlisser?.();
    if (!changements()) return;
    const courant = capturerBrouillon();
    const fusion = brouillonDisponible() ? fusionnerAvecBrouillon(courant) : null;
    surVerrou(fusion ?? courant, { fusionne: Boolean(fusion), repris: brouillonRepris });
  }

  const quitterPourVerrou = () => {
    conserverBrouillon();
    quitter();
    surFin(enregistree, privees);
  };
  addEventListener('fermer-editeur-verrou', quitterPourVerrou);
  addEventListener('session-expiree', expirerRecherche);
  function quitter() {
    annulerGlisser?.();
    quitte = true;
    dialogueBrouillon?.remove();
    dialogueBrouillon = null;
    recherche.supprimer(); surMenu(null);
    removeEventListener('session-expiree', expirerRecherche);
    removeEventListener('fermer-editeur-verrou', quitterPourVerrou);
    removeEventListener('nouvelle-page', surNouvellePage);
    removeEventListener('keydown', sortirAuClavier);
    fenetre.detruire();
    enEdition = false;
    document.body.classList.remove('edition');
    $('dossier').querySelector('dialog[open]')?.close();
    feuille.fermer(true); personnalisation.fermer();
    if (dialoguePages.open) dialoguePages.close();
    if (dialogueFond.open) dialogueFond.close();
    barre.remove(); panneau.remove(); dialoguePages.remove();
    removeEventListener('click', bloquerLiens, true); removeEventListener('beforeunload', avantFermeture); removeEventListener('resize', surRedim);
  }

  // Récupérer un format proposé pour les placements hérités qui ne correspondent plus au service.
  function normaliserConteneurs() {
    let change = false;
    F().pages.forEach((pg, q) => {
      for (const e of pg.elements) {
        const w = e.type === 'widget' ? modele.widgets[e.id] : null;
        if (!w || w.type !== 'prive-conteneur') continue;
        const [rw, rh] = taillePourConteneur(w.config.service, e, w.config.conteneur);
        if (e.w === rw && e.h === rh) continue;
        const pos = libre(q, e.col, e.lig, rw, rh, e) ? { col: e.col, lig: e.lig } : (() => { const tmp = pg.elements; pg.elements = tmp.filter((x) => x !== e); const r = premierLibre(q, rw, rh); pg.elements = tmp; return r; })();
        if (pos) { Object.assign(e, { w: rw, h: rh, ...pos }); change = true; }
      }
    });
    if (change) { marquer(); redessiner(); }
  }

  // Un widget dont le conteneur n'existe plus sur le serveur est supprimé (liste réelle non vide seulement ; jamais en démonstration).
  function purgerIntrouvables(d) {
    if (!d || d.demo || !Array.isArray(d.elements) || d.elements.length === 0) return;
    const connus = new Set(d.elements.map((e) => e.nom));
    for (const [, w] of Object.entries(modele.widgets)) {
      if (w.type !== 'prive-conteneur' || w.config.service === 'synology' || !w.config.conteneur || connus.has(w.config.conteneur)) continue;
      retirerConteneur(w.config.conteneur);
    }
  }

  // ---------- Démarrage : on ouvre la fenêtre Réglages, comme sur iOS ----------
  (async () => {
    const r = await api('ressources');
    if (quitte) return;
    if (r.statut === 401) { expirerRecherche(); return; }
    if (r.ok) ressources = r.donnees;
    api('prive/conteneurs').then((c) => {
      if (quitte) return;
      if (c.ok && !c.donnees?.demo) {
        const elements = c.donnees.elements.filter((e) => typeof e.nom === 'string');
        conteneursConnus = elements.map((e) => e.nom);
        conteneursInfos = elements.map((e) => ({ nom: e.nom, etat: String(e.etat || '') }));
      }
      if (!brouillon) {
        purgerIntrouvables(c.donnees);
        if (modifie) sauver();
      }
    });
    for (const css of ['/admin/app/fenetre-reglages.css', '/admin/app/reglages-conteneurs-apps.css', '/admin/app/reglages-ipados.css']) if (!document.querySelector(`link[href="${css}"]`)) document.head.append(el('link', { rel: 'stylesheet', href: css }));
    addEventListener('beforeunload', avantFermeture);
    adapterModele();
    if (!brouillon) {
      normaliserConteneurs();
      // Les tailles héritées sont corrigées à l’ouverture. Un brouillon attend une action explicite.
      if (modifie) await sauver();
    }
    if (quitte) return;
    surMenu(actionContextuelle);
    if (actionInitiale) actionContextuelle(...actionInitiale);
    else if (demarrerEnEdition) {
      avecBrouillon(() => demarrerEdition());
    }   // cadenas : on passe directement en modification
    else fenetre.ouvrir(pageReglages?.section, pageReglages?.sous);   // recherche rapide : ouverture directe d'une page de Réglages
  })();
}
