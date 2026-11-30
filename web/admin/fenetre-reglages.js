import { journalConnexions } from './journal-connexions.js';
import { PALIERS_ZOOM, appliquerZoomEcran, controleTailleTexte, libelleTailleTexte, memoriserAccessibilite, optionAccessibilite, zoomEcran } from '/app/accessibilite.js';
import { peindreApercuFond } from '/app/affichage.js';
import { definirRegion, exemple as exempleRegion, LOCALES_FORMAT } from '/app/region.js';
import { coordonneesMeteo, sombreMaintenant } from '/app/heure-apparence.js';
import { animerFermeture, choisirOuvertureApps, equiperFenetre, lireOuvertureApps, OUVERTURES_APPS } from '/app/fenetres.js';
// Fenêtre « Réglages » façon iPadOS : liste à gauche (titre, recherche, groupes, icônes colorées), détail à droite.
// Sur petit écran (iPhone) : pile de navigation avec bouton retour. Elle pilote le même modèle que l'éditeur.
import { el, lienSur, svg } from '/app/dom.js';
import { api, lireCsrf, setCsrf } from '/app/connexion.js';
import { imageIconeApp } from '/app/icones-apps.js';
import { contenuInformations } from '/app/informations.js';
import { carteCompte } from '/app/reglages-visiteur.js';
import { correspondRecherche, emplacementApp, groupesAlphabetiques, valeursCategories } from './reglages-modele.js';
import { groupe, interrupteur, menuChoix, rangee, segmente } from './composants-ios.js';
import { reglagesEcheances } from './echeances-reglages.js';
import { reglagesNotifications, titreNotification } from './notifications-reglages.js';
import { ouvrirHistoriqueDepuisReglages } from './navigation-notifications.js';
import { serviceSansDocker } from '/app/services-modele.js';

const PARENTS = { informations: 'general', langue: 'general', reinitialisation: 'general',
  verre: 'apparence', programmation: 'apparence', credits: 'informations', mentions: 'informations', animation: 'accessibilite',
  texte: 'accessibilite', echeances: 'securite', pages: 'accueil', dock: 'accueil' };
const TITRES = { general: 'Général', accessibilite: 'Accessibilité', apparence: 'Apparence',
  accueil: 'Écran d’accueil', multitache: 'Multitâche et fenêtres', recherche: 'Recherche',
  journal: 'Journal', reseau: 'Réseau', notifications: 'Notifications', activite: 'Activité', securite: 'Code et sécurité', apps: 'Apps',
  conteneurs: 'Conteneurs', pages: 'Pages', dock: 'Dock',
  langue: 'Langue et région', reinitialisation: 'Réinitialiser',
  verre: 'Verre', programmation: 'Options d’apparence automatique', informations: 'Informations', credits: 'Crédits', mentions: 'Mentions légales', animation: 'Animation',
  texte: 'Affichage et taille du texte', echeances: 'Accès et échéances' };
const navigationPrincipale = (id) => PARENTS[id] ? navigationPrincipale(PARENTS[id]) : id;
const MOTS = { general: 'langue région date fuseau réinitialiser', accueil: 'icônes activités lecture Plex',
  dock: 'taille survol masquer bibliothèque', texte: 'gras taille police',
  accessibilite: 'contraste transparence étiquettes I/O', informations: 'version conteneurs stockage',
  credits: 'licence polices photos DejaVu', mentions: 'confidentialité conditions cookies', multitache: 'fenêtres plein écran double clic dock',
  recherche: 'Spotlight suggestions recherches récentes',
  journal: 'connexions tentatives visites ip navigateur matériel localisation historique', reseau: 'appareils Freebox Wi-Fi Ethernet connexions', notifications: 'Discord alerte supervision', activite: 'temps écran appareil lumières historique durée', apparence: 'clair sombre verre icônes',
  echeances: 'renouvellement certificat jeton domaine accès', animation: 'réduire mouvement', securite: 'mot de passe connexion double authentification pages privées administrateur se déconnecter' };

function listeAlphabetique(entrees, nom, rendre) {
  const index = el('nav', { classe: 'ios-index', 'aria-label': 'Index alphabétique' });
  const titres = new Map();
  const groupes = groupesAlphabetiques(entrees, nom, { chiffresFin: true }).map(([lettre, elements]) => {
    const titre = el('h3', { classe: 'ios-lettre', id: 'ios-apps-lettre-' + (lettre === '#' ? 'autres' : lettre), tabindex: '-1', texte: lettre });
    titres.set(lettre, titre);
    return el('section', { classe: 'ios-lettre-section' }, titre, el('div', { classe: 'ios-liste' }, elements.map(rendre)));
  });
  for (const lettre of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#') {
    const titre = titres.get(lettre);
    index.append(titre ? el('button', { type: 'button', texte: lettre, 'aria-controls': titre.id,
      'aria-label': lettre === '#' ? 'Chiffres et autres caractères' : `Lettre ${lettre}`, onclick: () => {
      titre.focus({ preventScroll: true }); titre.scrollIntoView({ block: 'start' });
    } }) : el('span', { 'aria-hidden': 'true', texte: lettre }));
  }
  return el('div', { classe: 'ios-alphabetique' }, el('div', { classe: 'ios-lettres' }, groupes), index);
}

const ETATS_SOURCES = { ok: 'Répond', demo: 'Démonstration', inconnu: 'Inconnu', indisponible: 'Indisponible', 'hors-ligne': 'Hors ligne' };
const ETATS_DOCKER = { running: 'En marche', exited: 'Arrêté', dead: 'Arrêté', created: 'Arrêté',
  paused: 'En pause', restarting: 'Redémarrage', removing: 'Retrait en cours' };
const ETATS_ACCES = { coffre: 'Défini', absent: 'Non défini', serveur: 'Fourni par le serveur' };
function pastilleEtat(etat, docker = false) {
  const libelles = docker ? ETATS_DOCKER : ETATS_SOURCES;
  const libelle = Object.hasOwn(libelles, etat) ? libelles[etat] : 'État inconnu';
  return el('span', { classe: 'ios-etat', 'data-etat': etat, texte: libelle });
}

function apercuFond(r, classe, premierPlan) {
  const couche = el('div', { classe: 'ios-apercu-fond' });
  peindreApercuFond(couche, r.fond, { sombre: classe === 'ios-mode-sombre' });
  return el('div', { classe: 'ios-echantillon ' + classe, 'aria-hidden': 'true' }, couche, premierPlan);
}

// Une borne du curseur : un texte ou un petit dessin (nœud SVG).
const borne = (b) => (typeof b === 'string' ? el('span', { 'aria-hidden': 'true', texte: b }) : el('span', { 'aria-hidden': 'true', classe: 'ios-borne-dessin' }, b));
// Petit dock dessiné : n icônes de côté c dans une barre arrondie (sert aux deux bouts du curseur « Taille du dock »).
const dessinDock = (n, c) => {
  const largeur = n * c + (n + 1) * 2, haut = c + 6;
  return svg('svg', { viewBox: `0 0 ${largeur} ${haut}`, width: largeur, height: haut, 'aria-hidden': 'true' },
    [svg('rect', { x: 0, y: 0, width: largeur, height: haut, rx: Math.min(6, haut / 2.4), fill: 'currentColor', opacity: '.22' }),
      ...Array.from({ length: n }, (_, i) => svg('rect', { x: 2 + i * (c + 2), y: 3, width: c, height: c, rx: c * 0.28, fill: 'currentColor', opacity: '.85' }))]);
};
function curseur(titre, min, max, valeur, bornes, modifier, format = (v) => v + ' %') {
  const controle = el('input', { type: 'range', classe: 'ios-curseur', min, max, value: valeur, 'aria-label': titre, 'aria-valuetext': format(valeur) });
  const affiche = el('output', { texte: format(valeur), 'aria-hidden': 'true' });
  controle.addEventListener('input', () => {
    const v = Number(controle.value);
    affiche.value = format(v); controle.setAttribute('aria-valuetext', format(v)); modifier(v);
  });
  return el('div', { classe: 'ios-reglage-curseur' }, el('span', { texte: titre }), affiche,
    el('div', { classe: 'ios-rail' }, borne(bornes[0]), controle, borne(bornes[1])));
}

function choixVisuels(nom, options, valeur, changer, apparence = false) {
  const classe = 'ios-choix-visuels' + (apparence ? ' ios-choix-apparence' : '');
  return el('fieldset', { classe }, el('legend', { classe: 'ios-visuellement-cache', texte: nom }),
    ...options.map(([id, texte, image]) => {
      const input = el('input', { type: 'radio', name: nom, value: id, checked: id === valeur });
      input.addEventListener('change', () => changer(id));
      const libelle = el('span', { texte });
      return el('label', { classe: 'ios-choix-visuel' }, image, ...(apparence ? [libelle, input] : [input, libelle]));
    }));
}


// Tracés Tabler (licence MIT) pour les icônes colorées de la liste.
const TRACES = {
  grille: ['M4 4h6v6h-6z', 'M14 4h6v6h-6z', 'M4 14h6v6h-6z', 'M14 14h6v6h-6z'],
  photo: ['M15 8h.01', 'M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12z', 'M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5', 'M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3'],
  pages: ['M7 7m0 2.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z', 'M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1'],
  dock: ['M4 4m0 2a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2z', 'M4 15h16'],
  cadenas: ['M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6z', 'M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0', 'M8 11v-4a4 4 0 1 1 8 0v4'],
  oeil: ['M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0', 'M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6'],
  roue: ['M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z', 'M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0'],
  acces: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M10 16.5l2 -3l2 3m-2 -3v-2l3 -1m-6 0l3 1', 'M12 7.5l0 .01'],
  contraste: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 3v18', 'M12 9l4.65 -4.65', 'M12 14.3l7.37 -7.37'],
  cloche: ['M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6', 'M9 17v1a3 3 0 0 0 6 0v-1'],
  plus: ['M12 5l0 14', 'M5 12l14 0'],
  loupe: ['M10 10m-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M21 21l-6 -6'],
  activite: ['M3 12h4l3-8l4 16l3-8h4'],
  info: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 11v5', 'M12 8h.01'],
  langue: ['M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M3 12h18', 'M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0 -18'],
  reseau: ['M9 3h6v5H9z M12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z'],
  routeur: ['M3 15h18v5H3z M6 15V7m12 8V7M7 17.5h.1m3 0h.1'],
  wifi: ['M3 8a14 14 0 0 1 18 0M6 12a9 9 0 0 1 12 0M9 16a4 4 0 0 1 6 0m-3 4h.01'],
  ordinateur: ['M3 4h18v12H3z M8 21h8m-4-5v5'],
  telephone: ['M7 2h10v20H7z M11 19h2'],
  tablette: ['M4 3h16v18H4z M11 18h2'],
  montre: ['M7 7h10v10H7z M10 7V3h4v4m-4 10v4h4v-4m-2-10v3l2 1'],
  manette: ['M7 7h10c3 0 4 4 4 8s-3 4-5 0H8c-2 4-5 4-5 0s1-8 4-8zm0 2v5m-2-2h4m7-2h.1m2 3h.1'],
  imprimante: ['M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7zM6 11h.1'],
  nas: ['M4 3h16v18H4z M4 12h16M7 8h.1m3 0h.1M7 16h.1m3 0h.1'],
  lampe: ['M9 17h6m-5 4h4M9 15c0-2-3-2-3-6a6 6 0 1 1 12 0c0 4-3 4-3 6'],
  camera: ['M3 6h13v12H3z M16 10l5-3v10l-5-3'],
  'appareil-reseau': ['M5 5h14v14H5z M9 9h6v6H9zM3 9h2m-2 6h2m14-6h2m-2 6h2'],
  redemarrer: ['M3 12a9 9 0 1 1 2.6 6.4', 'M3 4v8h8'],
};
const pictogramme = (nom, couleur) => el('span', { classe: 'ios-pict', style: null, 'data-c': couleur },
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, TRACES[nom].map((d) => svg('path', { d }))));

const ETATS_RESEAU = { 'en-ligne': 'En ligne', 'hors-ligne': 'Hors ligne', decouvert: 'Découvert', indisponible: 'Indisponible' };
const TYPES_RESEAU = {
  appletv: 'Apple TV', iphone: 'iPhone', ipad: 'iPad', montre: 'Montre', mac: 'Mac', console: 'Console',
  imprimante: 'Imprimante', nas: 'NAS', lampe: 'Lampe', camera: 'Caméra', domotique: 'Domotique', tv: 'Téléviseur',
  switch: 'Switch', routeur: 'Routeur', ordinateur: 'Ordinateur', appareil: 'Autre appareil',
};
const ICONES_RESEAU = {
  internet: 'langue', routeur: 'routeur', wifi: 'wifi', ethernet: 'reseau', port: 'reseau', switch: 'reseau',
  appletv: 'ordinateur', iphone: 'telephone', ipad: 'tablette', montre: 'montre', mac: 'ordinateur', console: 'manette',
  imprimante: 'imprimante', nas: 'nas', lampe: 'lampe', camera: 'camera', domotique: 'lampe', tv: 'ordinateur', ordinateur: 'ordinateur',
};
const DATE_RESEAU = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const FORMAT_RESEAU = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
function volumeReseau(v, suffixe = '') {
  if (!Number.isFinite(v)) return null;
  const unite = v >= 1e9 ? [1e9, 'Go'] : v >= 1e6 ? [1e6, 'Mo'] : v >= 1000 ? [1000, 'ko'] : [1, 'o'];
  return FORMAT_RESEAU.format(v / unite[0]) + ' ' + unite[1] + suffixe;
}
const debitReseau = (v) => volumeReseau(v, '/s');

let rubriqueReduite, notificationReduite;

export function creerFenetre(ctx) {
  let ouverte = false, courante = 'accueil', recherche = '', detailOuvert = false;
  let notificationCourante = null, notificationParente = null;
  let reseau;
  resetReseau();
  const sectionPrivee = id => id === 'reseau' || id === 'journal';
  const sectionsPriveesVisibles = () => ctx.privees() && Boolean(lireCsrf() && lireCsrf() !== 'essai');
  let infosSupervision = null, chargementSupervision = null, numeroChargementSupervision = 0;
  let donneesActivite = null, chargementActivite = null, numeroActivite = 0, periodeActivite = 'jour', appareilActivite = null, erreurActivite = false;
  const detailActivite = new Map();
  let informations, informationsLegales, commandes, fondFerme = false;
  let rechercheConteneur = '', rechercheApps = '', conteneurOuvert = null;
  let attenteConteneur = null, revenirAppDepuisNotification = null;
  let diagnostic, etatsDocker;
  let focusNotificationsApp = false;
  let animerOuverture = false, animerDetail = false;      // animations jouées seulement à l'ouverture et au changement de section (pas à chaque redessin)
  const racine = el('dialog', { id: 'reglages', 'aria-label': 'Réglages' });
  const surface = el('div', { classe: 'ios-surface' });
  racine.append(surface);
  document.body.append(racine);
  racine.addEventListener('close', () => {
    if (!ouverte || racine.open) return;
    ouverte = false;
    racine.querySelector('.ios-feuille-acces[open]')?.close();
    surface.replaceChildren();
    resetReseau();
    if (!fondFerme) {
      ctx.apresFermeture();
      // Le retour de l’éditeur redessine le dock et peut remplacer le lanceur initial.
      if (racine.classList.contains('app-plein-ecran') && !document.querySelector('dialog[open]')) {
        document.querySelector('#dock [data-systeme="reglages"]')?.focus({ preventScroll: true });
      }
    }
  });
  const SECTIONS = [
    ['general', 'roue', 'gris', 2], ['accessibilite', 'acces', 'bleu', 2],
    ['apparence', 'contraste', 'noir', 2], ['accueil', 'grille', 'bleu', 2],
    ['multitache', 'pages', 'bleu', 2], ['recherche', 'loupe', 'gris', 2],
    ['notifications', 'cloche', 'rouge', 3], ['reseau', 'reseau', 'violet', 3],
    ['securite', 'cadenas', 'rouge', 4], ['journal', 'cadenas', 'bleu', 4], ['apps', 'grille', 'violet', 5], ['conteneurs', 'dock', 'bleu', 5],
  ].map(([id, pict, couleur, groupe]) => ({ id, titre: TITRES[id], pict, couleur, groupe }));
  let retourTexte = PARENTS.texte;
  let appCourante = null;                       // sous-page « Apps » : null (liste) ou l'identifiant d'une app

  // ---------- briques de l'interface ----------
  function ligne({ pict, couleur, image, ...options }) {
    const icone = options.icone ?? (image ? el('img', { classe: 'ios-pict photo', src: image, alt: '' }) : pict ? pictogramme(pict, couleur) : null);
    return rangee({ ...options, icone });
  }
  const champLigne = (libelle, entree) => el('label', { classe: 'ios-ligne champ' }, el('span', { classe: 'ios-titre', texte: libelle }), entree);


  // Grande carte d'en-tête en haut de chaque page principale (icône, titre, description), comme dans Réglages d'iPadOS.
  const DESCRIPTIONS = {
    general: 'Informations sur le portail, langue et fuseau horaire.',
    accessibilite: 'Animations réduites, contraste renforcé et texte en gras pour mieux lire le portail.',
    activite: 'Durées d’activité et derniers changements de vos appareils.',
  };
  function detailAvecHero(id) {
    const section = SECTIONS.find((s) => s.id === id);
    const sousPage = PARENTS[id] || (id === 'notifications' && notificationCourante) || (id === 'apps' && appCourante) || (id === 'conteneurs' && conteneurOuvert) || (id === 'activite' && appareilActivite);
    const hero = section && DESCRIPTIONS[id] && !sousPage
      ? [el('section', { classe: 'ios-hero' }, pictogramme(section.pict, section.couleur), el('h3', { texte: section.titre }), el('p', { texte: DESCRIPTIONS[id] }))] : [];
    return [...hero, ...detail[id]()];
  }
  const lienPage = (titre, id, valeur, pict, couleur) =>
    ligne({ titre, valeur, pict, couleur, chevron: true, destination: id, onclick: () => aller(id) });
  function afficherSousPage() {
    animerDetail = true;
    afficher();
    racine.querySelector('.ios-titre-barre')?.focus({ preventScroll: true });
  }

  function confirmerRetrait(nom, description, retirer) {
    const titre = el('h1', { id: 'ios-retrait-titre', texte: `Retirer « ${nom} » de l’écran ?` });
    const feuille = el('dialog', { classe: 'ios-feuille-actions', 'aria-labelledby': titre.id, 'aria-describedby': 'ios-retrait-description' }, titre,
      el('p', { id: 'ios-retrait-description', texte: description }),
      el('form', { method: 'dialog' },
        el('button', { type: 'submit', value: 'retirer', classe: 'rouge', texte: 'Retirer de l’écran' }),
        el('button', { type: 'submit', value: 'annuler', autofocus: true, texte: 'Annuler' })));
    racine.append(feuille);
    feuille.addEventListener('close', () => {
      const confirme = feuille.returnValue === 'retirer';
      feuille.remove();
      if (confirme) retirer();
    }, { once: true });
    feuille.showModal();
  }

  function rechercheDetail(libelle, valeur, filtrer, zone) {
    const champ = el('input', { type: 'search', classe: 'ios-recherche', placeholder: libelle, 'aria-label': libelle, value: valeur,
      oninput: (e) => { filtrer(e.currentTarget.value); zone.closest('.ios-detail-contenu').scrollTop = 0; },
      onkeydown: (e) => {
        if (e.key !== 'ArrowDown') return;
        const premier = zone.querySelector('.ios-lettres button, .ios-liste button');
        if (premier) { e.preventDefault(); premier.focus(); }
      } });
    return el('label', { classe: 'ios-recherche-cadre ios-recherche-detail' }, pictogramme('loupe', 'rien'), champ);
  }

  async function enregistrerWidgetConteneurs(id, label, statut) {
    if (attenteConteneur) return false;
    statut.textContent = 'Enregistrement…';
    const attente = ctx.enregistrerWidgetConteneurs(id, label);
    attenteConteneur = attente;
    const erreur = await attente;
    attenteConteneur = null;
    statut.textContent = erreur || 'Modification enregistrée.';
    statut.classList.toggle('rouge', Boolean(erreur));
    return !erreur;
  }

  // Depuis le 26 novembre 2026 (revue de sécurité), le serveur refuse qu'une adresse change de serveur sans ressaisir les clés
  // du service dans la même demande : sinon l'ancienne clé partirait vers le nouveau serveur. La feuille de l'adresse propose donc
  // aussi ces clés, obligatoires seulement quand le serveur (schéma, hôte ou port) change.
  const origineDe = (v) => { try { return new URL(v).origin; } catch { return null; } };
  function modifierAcces(service, champ, actualiser, tous = []) {
    const titre = el('h1', { id: 'ios-acces-titre', texte: champ.libelle });
    const feuille = el('dialog', { classe: 'ios-feuille-actions ios-feuille-acces', 'aria-labelledby': titre.id });
    const erreur = el('p', { classe: 'ios-acces-erreur', role: 'alert' });
    const saisie = champ.choix
      ? el('select', { autofocus: true, required: true, 'aria-labelledby': titre.id },
        el('option', { value: '', texte: 'Choisir une valeur' }),
        champ.choix.map(([id, libelle]) => el('option', { value: id, texte: libelle })))
      : el('input', { type: champ.secret ? 'password' : champ.id === 'url' ? 'url' : 'text',
        autofocus: true, required: true, autocomplete: champ.secret ? 'new-password' : 'off',
        spellcheck: 'false', autocapitalize: 'off', maxlength: champ.longueurMax ?? (champ.id === 'url' ? 200 : undefined),
        'aria-labelledby': titre.id });
    if (!champ.secret) saisie.value = champ.valeur || '';
    const annuler = el('button', { type: 'button', texte: 'Annuler', onclick: () => feuille.close() });
    const enregistrer = el('button', { type: 'submit', texte: 'Enregistrer' });
    const effacer = el('button', { type: 'button', classe: 'rouge ios-acces-effacer', texte: 'Effacer',
      disabled: champ.etat !== 'coffre', // raison-78: acces-hors-coffre
      title: champ.etat !== 'coffre' ? 'Seules les valeurs du coffre peuvent être effacées ici.' : null,
      onclick: () => envoyer({ supprimer: [champ.id] }) });
    const cles = champ.id === 'url' ? tous.filter((c) => c.secret && !c.facultatif && c.etat !== 'absent').map((c) => ({ c,
      saisie: el('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', autocapitalize: 'off',
        'aria-label': c.libelle + ' (à ressaisir si le serveur change)', placeholder: c.libelle }) })) : [];
    const blocCles = cles.length ? el('div', { classe: 'ios-acces-cles' },
      el('p', { classe: 'ios-pied', texte: 'Si le serveur change, ressaisissez aussi :' }), ...cles.map(({ saisie: s }) => s)) : null;
    // Modifier ou effacer une clé demande le mot de passe administrateur (26/11/2026) ; il n'est jamais gardé.
    const mdpAdmin = champ.secret || cles.length ? el('input', { type: 'password', autocomplete: 'current-password', maxlength: 200,
      'aria-label': 'Mot de passe administrateur', placeholder: 'Mot de passe administrateur' }) : null;
    const commandes = el('fieldset', { classe: 'ios-acces-commandes' }, saisie, blocCles, mdpAdmin, erreur,
      el('div', { classe: 'ios-acces-boutons' }, annuler, enregistrer), effacer);
    feuille.append(titre, el('form', { onsubmit: (e) => {
      e.preventDefault();
      if (!saisie.value.trim()) return;
      const champs = { [champ.id]: saisie.value };
      if (cles.length && origineDe(saisie.value.trim()) !== origineDe(champ.valeur || '')) {
        const manque = cles.find(({ saisie: s }) => !s.value.trim());
        if (manque) { erreur.textContent = 'Le serveur change : ressaisissez « ' + manque.c.libelle + ' ».'; manque.saisie.focus(); return; }
        for (const { c, saisie: s } of cles) champs[c.id] = s.value;
      }
      void envoyer({ champs });
    } }, commandes));
    async function envoyer(corps) {
      if (commandes.disabled) return;
      commandes.disabled = true; // raison-78: acces-en-cours
      erreur.textContent = '';
      // La valeur saisie ne reste pas à l’écran pendant la requête, même si elle est refusée.
      saisie.value = '';
      for (const { saisie: s } of cles) s.value = '';
      if (mdpAdmin) { corps = { ...corps, motDePasse: mdpAdmin.value }; mdpAdmin.value = ''; }
      const rep = await api('prive/acces/' + service, { method: 'POST', corps });
      if (!feuille.open) return;
      if (rep.ok && Array.isArray(rep.donnees?.champs)) {
        feuille.close();
        actualiser(rep.donnees.champs, champ.id);
        return;
      }
      // Le serveur dit pourquoi il refuse (format, serveur changé…) : on l'affiche au lieu d'un message vague (26/11/2026).
      erreur.textContent = rep.statut === 429 ? 'Trop de tentatives. Réessayez dans un quart d’heure.' : rep.donnees?.erreur || 'Impossible de modifier cet accès.';
      commandes.disabled = false;
      saisie.focus();
    }
    feuille.addEventListener('cancel', (e) => {
      e.stopPropagation();
      if (commandes.disabled) e.preventDefault();
    });
    feuille.addEventListener('close', () => {
      saisie.value = '';
      for (const { saisie: s } of cles) s.value = '';
      feuille.remove();
    }, { once: true });
    racine.append(feuille);
    feuille.showModal();
  }

  function accesDuService(service) {
    const zone = el('div');
    if (!service) return zone;
    const droits = el('div');
    // « Tester la connexion » (26/11/2026) : lit la route existante du service et dit tout de suite si l'accès marche,
    // sans aller vérifier sur l'accueil. Lancé aussi automatiquement après chaque enregistrement.
    const resultatTest = el('p', { classe: 'ios-pied', role: 'status' });
    async function tester() {
      resultatTest.textContent = 'Test en cours…';
      resultatTest.classList.remove('rouge');
      const rep = await api(service === 'enedis' ? 'prive/enedis' : 'prive/service/' + encodeURIComponent(service));
      if (!resultatTest.isConnected) return;
      const ok = rep.ok && rep.donnees && rep.donnees.demo !== true && !rep.donnees.alerte;
      resultatTest.textContent = ok ? 'Connexion réussie.' : rep.ok && rep.donnees?.demo ? 'Pas encore configuré (données de démonstration).'
        : rep.donnees?.erreur === 'consentement' ? 'Connexion à MyElectricalData réussie, mais Enedis refuse l’accès au compteur : consentement à donner sur le site MyElectricalData.'
        : rep.donnees?.erreur === 'connexion' ? 'Client ID ou Client Secret refusés par MyElectricalData.'
        : rep.ok && rep.donnees?.alerte === 'consentement' ? 'Accès refusé : consentement ou clé à renouveler.' : 'Service injoignable ou clé refusée.';
      resultatTest.classList.toggle('rouge', !ok);
    }
    // Informations non secrètes (adresse, hôte, identifiant…) masquées par défaut, révélées par un interrupteur
    // (demande du propriétaire, 26/11/2026). Les clés ne sont jamais envoyées au navigateur : rien à révéler ici.
    // « Afficher les informations » montre tout, clés comprises (choix du propriétaire, 26/11/2026 : « je suis déjà en admin ») ;
    // les clés du coffre sont demandées au serveur seulement à ce moment-là, puis oubliées quand on masque ou quitte l'onglet.
    let reveler = false, cles = {};
    const afficherChamps = (champs, focus) => {
      const visibles = champs.filter((champ) => champ.secret ? champ.etat !== 'absent' : champ.valeur);
      const texte = (champ) => champ.secret
        ? (champ.etat !== 'absent' ? (reveler ? cles[champ.id] ?? '(fichier secret du serveur)' : '••••••••') : null)
        : champ.valeur ? (reveler ? champ.valeur : '••••••••') : null;
      const boutons = champs.map((champ) => ligne({
        titre: champ.libelle, valeur: ETATS_ACCES[champ.etat], sousTitre: texte(champ),
        chevron: true, onclick: () => modifierAcces(service, champ, afficherChamps, champs),
      }));
      const masquer = () => { reveler = false; cles = {}; if (zone.isConnected) afficherChamps(champs); };
      if (visibles.length) boutons.unshift(rangee({ titre: 'Afficher les informations',
        controle: interrupteur(reveler, async (v) => {
          if (!v) { masquer(); zone.querySelector('[role="switch"]')?.focus({ preventScroll: true }); return; }
          const rep = await api('prive/acces/' + service + '/reveler', { method: 'POST', corps: {} });
          cles = rep.ok && rep.donnees?.valeurs && typeof rep.donnees.valeurs === 'object' ? rep.donnees.valeurs : {};
          reveler = true; afficherChamps(champs); zone.querySelector('[role="switch"]')?.focus({ preventScroll: true });
          // Tout se masque de nouveau dès qu'on quitte l'onglet ou l'app (comme un écran verrouillé).
          document.addEventListener('visibilitychange', function remasquer() {
            if (!document.hidden) return;
            document.removeEventListener('visibilitychange', remasquer);
            if (reveler) masquer();
          });
        }) }));
      const test = champs.length ? groupe(null, [ligne({ titre: 'Tester la connexion', onclick: () => void tester() })], resultatTest) : null;
      zone.replaceChildren(...(champs.length ? [groupe('Accès à l’API', boutons, 'Ces accès sont enregistrés dans le coffre du serveur. Modifier ou effacer une clé demande le mot de passe administrateur.'), test] : []), droits);
      if (focus) void tester();
      if (focus) boutons[champs.findIndex(({ id }) => id === focus) + (visibles.length ? 1 : 0)]?.focus({ preventScroll: true });
    };
    async function charger() {
      zone.replaceChildren(el('p', { classe: 'ios-pied', role: 'status', texte: 'Chargement des accès…' }));
      const rep = await api('prive/acces');
      if (!zone.isConnected) return;
      if (!rep.ok) {
        zone.replaceChildren(groupe(null, [ligne({ titre: 'Réessayer', onclick: charger })],
          el('p', { classe: 'ios-pied rouge', role: 'alert', texte: 'Impossible de lire les accès.' })));
        return;
      }
      const services = rep.donnees?.services ?? {};
      afficherChamps(Object.hasOwn(services, service) ? services[service] : []);
      if (service !== 'freebox') return;
      const repDroits = await api('prive/freebox/droits');
      if (!droits.isConnected || !repDroits.ok || !repDroits.donnees?.droits?.length) return;
      const noms = { calls: 'Journal des appels', settings: 'Réglages de la Freebox',
        home: 'Alarme et maison connectée', player: 'Gestion du Player' };
      droits.replaceChildren(groupe('Droits Freebox OS', repDroits.donnees.droits
        .filter((id) => Object.hasOwn(noms, id)).map((id) => ligne({ titre: noms[id], valeur: 'Droit à accorder' })),
      'Freebox OS → Paramètres → Gestion des accès → Applications'));
    }
    void charger();
    return zone;
  }

  const nomService = (id) => ({
    beszel: 'Beszel Hub', beszelagent: 'Beszel Agent', cloudflared: 'Tunnel Cloudflare', homeassistant: 'Home Assistant',
    crossseed: 'Cross-seed', plex: 'Plex', kavita: 'Kavita', qbittorrent: 'qBittorrent',
    freebox: 'Freebox', synology: 'Synology', appletv: 'Apple TV', playstation: 'PlayStation', xbox: 'Xbox',
    imprimante: 'Imprimante', netgear: 'Netgear', tautulli: 'Tautulli', gluetun: 'Gluetun',
    prowlarr: 'Prowlarr', sonarr: 'Sonarr', radarr: 'Radarr', seerr: 'Seerr', posterizarr: 'Posterizarr',
    filebrowser: 'File Browser', dockhand: 'Dockhand', nexus: 'Serveur',
  })[id] ?? id ?? '';

  function entreesConteneurs(m) {
    const docker = new Map(), appareils = [], services = [];
    for (const [id, w] of Object.entries(m.widgets)) {
      const c = w.config;
      if (w.type === 'prive-conteneur' && !serviceSansDocker(c.service)) {
        if (!docker.has(c.conteneur)) docker.set(c.conteneur, { id, w, nom: c.conteneur, source: c.service, docker: true, suiviDocker: c.conteneur });
      } else if (w.type === 'prive-appareil' || w.type === 'prive-serveur' || w.type === 'prive-conteneur') {
        const source = c.appareil || c.machine || c.service;
        const suivi = w.type === 'prive-serveur' ? 'serveur-' + source : source === 'netgear' ? 'appareil-netgear' : 'service-' + source;
        appareils.push({ id, w, nom: w.label, source, suivi });
      } else if (w.type === 'prive-catalogue') {
        services.push({ id, w, nom: w.label, source: c.service, suivi: 'service-' + c.service, suiviDocker: c.conteneur });
      }
    }
    const tries = (entrees) => [...entrees].sort((a, b) => a.w.label.localeCompare(b.w.label, 'fr', { numeric: true }));
    // Un appareil n'apparaît qu'une fois (signalé le 26/11/2026 : « 2 fois la Freebox », un widget Débits et un widget Freebox) :
    // on garde de préférence un widget posé sur une page, puis le premier rencontré. Ses accès sont les mêmes.
    const places = new Set(m.pages.flatMap((p) => p.elements.filter((e) => e.type === 'widget').map((e) => e.id)));
    const parSource = new Map();
    for (const a of appareils) {
      const deja = parSource.get(a.source);
      if (!deja || (!places.has(deja.id) && places.has(a.id))) parSource.set(a.source, a);
    }
    return [['Conteneurs Docker', tries(docker.values())], ['Appareils et hôtes', tries(parSource.values())], ['Services du catalogue', tries(services)]];
  }

  function iconeService({ w, source, nom }) {
    const apps = ctx.modele().apps;
    const ressources = ctx.ressources().icones ?? [];
    const alias = { homeassistant: 'home-assistant', portail: 'portail', playstation: 'playstation', imprimante: 'hp' };
    const ids = [source, nom].filter(Boolean);
    const image = ids.map((id) => Object.hasOwn(apps, id) ? apps[id].icone : null).find(Boolean);
    const fichier = ids.map((id) => ressources.find((f) => f.slice(0, f.lastIndexOf('.')) === (alias[id] || id))).find(Boolean);
    return w.config.icone || image || (fichier ? '/assets/icons/' + fichier : null);
  }

  const lireDiagnostic = () => diagnostic ??= api('prive/diagnostic');
  function indicateur({ suivi, suiviDocker }) {
    const etat = suiviDocker && ctx.conteneursInfos().find(({ nom }) => nom === suiviDocker)?.etat;
    const pastille = pastilleEtat(etat || '', Boolean(suiviDocker));
    if (suiviDocker) pastille.dataset.suiviDocker = suiviDocker;
    if (suivi) pastille.dataset.suivi = suivi;
    return pastille;
  }

  function chargerEtatsConteneurs(pastilles) {
    const maj = (pastille, etat, docker) => {
      const nouvelle = pastilleEtat(etat, docker);
      pastille.dataset.etat = etat;
      pastille.textContent = nouvelle.textContent;
    };
    if (pastilles.some((p) => p.dataset.suiviDocker)) {
      etatsDocker ??= api('prive/conteneurs');
      etatsDocker.then((rep) => {
        if (!rep.ok) return;
        const etats = new Map(rep.donnees.elements.map(({ nom, etat }) => [nom, etat]));
        for (const p of pastilles.filter((p) => p.dataset.suiviDocker)) {
          const etat = etats.get(p.dataset.suiviDocker);
          if (etat) maj(p, etat, true);
          if (etat && rep.donnees.demo) p.textContent += ' · Démo';
        }
      });
    }
    if (pastilles.some((p) => p.dataset.suivi && !p.dataset.suiviDocker)) {
      lireDiagnostic().then((rep) => {
        for (const p of pastilles.filter((p) => p.dataset.suivi && !p.dataset.suiviDocker)) {
          const etat = rep.donnees?.sources?.[p.dataset.suivi];
          if (etat) maj(p, etat, false);
        }
      });
    }
  }

  function retourConteneur() {
    const cible = 'conteneur-' + conteneurOuvert;
    conteneurOuvert = null;
    afficherSousPage();
    racine.querySelector(`[data-destination="${CSS.escape(cible)}"]`)?.focus();
  }

  const modifier = () => { ctx.marquer(); (ctx.redessinerDiffere || ctx.redessiner)(); majListe(); };   // curseurs : on redessine après une courte pause, pas à chaque cran
  const bascule = (titre, objet, cle, { defaut = false } = {}) => {
    const controle = interrupteur(objet[cle] ?? defaut, (v) => { objet[cle] = v; modifier(); });
    return champLigne(titre, controle);
  };
  function basculeAccessibilite(titre, a, cle) {
    return champLigne(titre, interrupteur(optionAccessibilite(a, cle), (v) => {
      if (cle !== 'etiquettesIO') a[cle] = v;
      memoriserAccessibilite(cle, v);
      modifier();
    }));
  }

  function reglagesIcones(r) {
    const styles = [['automatique', 'Auto'], ['clair', 'Clair'], ['sombre', 'Sombre'], ['transparent', 'Transparent'], ['teinte', 'Teinté']];
    const miniature = (style) => el('span', { classe: 'ios-icones-miniature', 'data-style-apercu': style },
      ...['maison', 'fichiers'].map((id) => el('span', { classe: 'tuile' },
        el('img', { src: `/assets/icons-v2/systeme/${id}${style === 'sombre' || style === 'automatique' && document.body.classList.contains('sombre') ? '-sombre' : ''}.png`, alt: '' }))));
    const choix = choixVisuels('Style des icônes', styles.map(([id, nom]) => [id, nom, miniature(id)]), r.icones.style || 'automatique', (style) => {
      r.icones.style = style; modifier(); afficher();
      racine.querySelector('.ios-icones-styles input:checked')?.focus({ preventScroll: true });
    });
    choix.classList.add('ios-icones-styles');
    const couleur = el('input', { type: 'color', value: r.icones.teinte });
    couleur.addEventListener('input', () => { r.icones.teinte = couleur.value; modifier(); });
    const saturation = el('input', { type: 'range', min: 0, max: 100, value: r.icones.saturation });
    saturation.addEventListener('input', () => { r.icones.saturation = Number(saturation.value); modifier(); });
    return groupe('Icônes', [choix,
      ...(r.icones.style === 'teinte' ? [champLigne('Couleur de teinte', couleur), champLigne('Saturation', saturation)] : []),
      bascule('Grandes icônes sans noms', r.icones, 'grandes')]);
  }
  function lireInformations() {
    if (!informations) {
      const attente = {};
      informations = attente;
      api('prive/informations').then((rep) => {
        if (informations !== attente) return;
        informations = rep.ok ? { donnees: rep.donnees } : { erreur: true };
        if (ouverte && courante === 'informations') {
          const contenu = racine.querySelector('.ios-detail-contenu');
          const active = document.activeElement;
          const destination = contenu?.contains(active) && active.dataset.destination;
          contenu?.replaceChildren(...detailAvecHero(courante));
          if (destination === 'mentions' || destination === 'credits') {
            contenu.querySelector(`[data-destination="${destination}"]`)?.focus({ preventScroll: true });
          }
        }
      });
    }
    return informations;
  }

  function chargerActivite() {
    const numero = ++numeroActivite, periode = periodeActivite;
    const requete = api('prive/activite?periode=' + encodeURIComponent(periode));
    chargementActivite = requete;
    erreurActivite = false;
    requete.then((rep) => {
      if (numero !== numeroActivite) return;
      donneesActivite = rep.ok ? rep.donnees : null;
      erreurActivite = !rep.ok;
    }).catch(() => { if (numero === numeroActivite) { donneesActivite = null; erreurActivite = true; } })
      .finally(() => {
        if (numero !== numeroActivite) return;
        chargementActivite = null;
        if (ouverte && courante === 'activite') racine.querySelector('.ios-detail-contenu')?.replaceChildren(...detailAvecHero('activite'));
        majListe();
      });
    return requete;
  }

  const dureeActivite = (ms) => {
    if (!Number.isFinite(ms) || ms <= 0) return '0 min';
    const minutes = Math.floor(ms / 60000), h = Math.floor(minutes / 60), m = minutes % 60;
    return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
  };
  const dateActivite = (ms, format = 'short') => Number.isFinite(ms)
    ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...(format === 'long' ? { dateStyle: 'full', timeStyle: 'short' } : { dateStyle: 'short', timeStyle: 'short' }) }).format(new Date(ms))
    : 'Aucun changement connu';
  const couleurActivite = { lumieres: '#ff9f0a', appareils: '#0a84ff', atelier: '#30b0c7' };

  function graphiqueActivite(tranches, series, legende, intitulé) {
    const max = Math.max(1, ...tranches.map((t, i) => series.reduce((n, s) => n + (t[s.id] ?? s.valeurs?.[i] ?? 0), 0)));
    const largeur = 720, haut = 150, plafond = 112, pas = largeur / Math.max(tranches.length, 1), marge = Math.max(3, Math.min(12, pas * .25));
    const svgGraph = svg('svg', { viewBox: `0 0 ${largeur} ${haut}`, role: 'img', 'aria-label': intitulé, classe: 'activite-graphique' });
    const lignes = [0, .5, 1].map((v) => svg('line', { x1: 0, x2: largeur, y1: 12 + plafond * v, y2: 12 + plafond * v, stroke: 'currentColor', opacity: '.1' }));
    svgGraph.append(...lignes);
    const bulle = el('div', { classe: 'stats-bulle activite-bulle', role: 'tooltip', hidden: true });
    const afficherBulle = (barre, t, i) => {
      bulle.replaceChildren(el('b', { texte: t.libelle || t.date || `Point ${i + 1}` }));
      for (const s of series) {
        const valeur = t[s.id] ?? s.valeurs?.[i] ?? 0;
        bulle.append(el('div', { classe: 'activite-ligne-bulle' }, el('i', { 'data-cat': s.id }), el('span', { texte: `${s.nom} · ${dureeActivite(valeur)}` })));
      }
      bulle.hidden = false;
      const r = barre.getBoundingClientRect(), x = Math.max(8, Math.min(innerWidth - 250, r.left + r.width / 2 - 120));
      const y = r.top > 140 ? r.top - 12 : r.bottom + 12;
      bulle.style.setProperty('--stats-x', `${x}px`); bulle.style.setProperty('--stats-y', `${y}px`);
      bulle.classList.toggle('dessous', r.top <= 140);
    };
    tranches.forEach((t, i) => {
      const x = i * pas + marge / 2, w = Math.max(2, pas - marge);
      const total = series.reduce((n, s) => n + (t[s.id] ?? s.valeurs?.[i] ?? 0), 0);
      let y = 12 + plafond;
      const rectangles = [];
      for (const s of series) {
        const valeur = t[s.id] ?? s.valeurs?.[i] ?? 0;
        if (!valeur) continue;
        const h = valeur / max * plafond; y -= h;
        rectangles.push(svg('rect', { x, y, width: w, height: Math.max(1, h), rx: Math.min(4, w / 2), fill: couleurActivite[s.id] || s.couleur || '#8e8e93' }));
      }
      if (!total) rectangles.push(svg('rect', { x, y: 12 + plafond - 2, width: w, height: 2, rx: 1, fill: '#8e8e93', opacity: '.4' }));
      const barre = svg('g', { tabindex: '0', role: 'img', 'aria-label': `${t.libelle || t.date}: ${series.map((s) => `${s.nom}, ${dureeActivite(t[s.id] ?? s.valeurs?.[i] ?? 0)}`).join(', ')}` }, rectangles);
      barre.addEventListener('pointerenter', () => afficherBulle(barre, t, i));
      barre.addEventListener('focus', () => afficherBulle(barre, t, i));
      barre.addEventListener('pointerleave', () => { bulle.hidden = true; });
      barre.addEventListener('blur', () => { bulle.hidden = true; });
      svgGraph.append(barre);
      if (tranches.length <= 14 || i % Math.ceil(tranches.length / 12) === 0) svgGraph.append(svg('text', { x: x + w / 2, y: haut - 4, 'text-anchor': 'middle', fill: 'currentColor', opacity: '.65', texte: (t.libelle || t.date || '').replace(' h', '') }));
    });
    const cle = el('div', { classe: 'activite-legende' }, ...legende.map((s) => el('span', { classe: 'activite-legende-item' }, el('i', { 'data-cat': s.id }), el('span', { texte: s.nom }))));
    return el('div', { classe: 'activite-graphique-zone' }, svgGraph, cle, bulle);
  }

  // ---------- pages de détail ----------
  function resetReseau() {
    reseau = { donnees: null, chargement: false, erreur: false, appareil: null, recherche: '', etat: 'tout',
      type: 'tout', tri: 'nom', ouverts: new Map() };
  }

  async function chargerReseau() {
    const vue = reseau;
    if (!sectionsPriveesVisibles() || vue.chargement) return;
    vue.chargement = true;
    const rep = await api('prive/reseau');
    if (vue !== reseau || !ouverte) return;
    vue.chargement = false;
    if (rep.statut === 401) {
      resetReseau();
      dispatchEvent(new CustomEvent('session-expiree'));
      return;
    }
    vue.donnees = rep.ok ? rep.donnees : null;
    vue.erreur = !rep.ok;
    if (sectionsPriveesVisibles() && courante === 'reseau') afficher();
  }

  function boutonReseau(texte, onclick) {
    return el('button', { classe: 'ios-reseau-action', type: 'button', texte, onclick });
  }

  function ouvrirAppareilReseau(id) {
    reseau.appareil = id;
    afficherSousPage();
  }

  function ligneAppareilReseau(a) {
    const mesure = Number.isFinite(a.signal) ? a.signal + ' dBm' : Number.isFinite(a.vitesse) ? a.vitesse + ' Mbit/s' : null;
    return el('button', { classe: 'ios-reseau-appareil', type: 'button', 'data-appareil-reseau': a.id,
      onclick: () => ouvrirAppareilReseau(a.id) },
    pictogramme(ICONES_RESEAU[a.type] ?? 'appareil-reseau', 'rien'),
    el('span', { classe: 'ios-reseau-identite' }, el('strong', { texte: a.nom }),
      el('small', { texte: [a.ip, mesure].filter(Boolean).join(' · ') || TYPES_RESEAU[a.type] || 'Appareil' })),
    el('span', { classe: 'ios-reseau-etat', 'data-etat': a.etat, role: 'img', 'aria-label': ETATS_RESEAU[a.etat] ?? 'État inconnu', title: ETATS_RESEAU[a.etat] ?? 'État inconnu' }),   // boule seule, sans texte (25/11/2026)
    a.nouveau ? el('span', { classe: 'ios-reseau-nouveau', texte: 'Nouveau' }) : null);
  }

  function complementsFreebox() {
    const zone = el('div', { classe: 'ios-freebox-details' });
    async function charger() {
      zone.replaceChildren(el('p', { classe: 'ios-pied', role: 'status', texte: 'Lecture de la Freebox…' }));
      const r = await api('prive/freebox/details');
      if (!zone.isConnected) return;
      if (!r.ok) {
        zone.replaceChildren(groupe(null, [ligne({ titre: 'Réessayer', onclick: charger })],
          el('p', { classe: 'ios-pied', role: 'status', texte: 'Relevés Freebox indisponibles.' })));
        return;
      }
      const d = r.donnees ?? {};
      const champ = (titre, valeur) => valeur != null ? ligne({ titre, valeur: String(valeur) }) : null;
      const liste = (titre, lignes) => lignes.some(Boolean) ? groupe(titre, lignes.filter(Boolean)) : null;
      const dhcp = d.dhcp ?? {};
      const systeme = d.systeme ?? {};
      const fibre = d.fibre ?? {};
      const div = [
        liste('Système et fibre', [
          champ('Freebox OS', systeme.firmware),
          champ('Durée de fonctionnement', Number.isFinite(systeme.duree) ? dureeActivite(systeme.duree * 1000) : null),
          champ('Mise à jour', typeof systeme.miseAJour === 'boolean' ? systeme.miseAJour ? 'Disponible' : 'À jour' : null),
          champ('Signal fibre', typeof fibre.signal === 'boolean' ? fibre.signal ? 'Présent' : 'Coupé' : null),
          champ('Réception optique', Number.isFinite(fibre.rx) ? fibre.rx + ' dBm' : null),
          champ('Émission optique', Number.isFinite(fibre.tx) ? fibre.tx + ' dBm' : null),
        ]),
        liste('Appels récents', (d.appels ?? []).map((a) => ligne({
          titre: [a.nom, a.numero].filter(Boolean).join(' · ') || a.type,
          sousTitre: [a.type, a.date ? DATE_RESEAU.format(a.date * 1000) : null].filter(Boolean).join(' · '),
        }))),
        liste('DHCP', [
          champ('Serveur DHCP', typeof dhcp.actif === 'boolean' ? dhcp.actif ? 'Activé' : 'Désactivé' : null),
          champ('Début de plage', dhcp.debut), champ('Fin de plage', dhcp.fin),
          ...(dhcp.baux ?? []).map((b) => champ(b.ip, b.fixe ? 'Bail statique'
            : Number.isFinite(b.restant) ? 'Bail dynamique · ' + dureeActivite(b.restant * 1000) : 'Bail dynamique')),
        ]),
        liste('Redirections de ports', (d.redirections ?? []).map((p) => ligne({
          titre: p.protocole + ' ' + p.debut + (p.fin > p.debut ? '–' + p.fin : ''),
          sousTitre: p.destination + ' · Port ' + p.local,
          valeur: typeof p.active === 'boolean' ? p.active ? 'Active' : 'Inactive' : null,
        }))),
        liste('Maison connectée', [
          champ('Alarme', d.maison?.alarme),
          ...(d.maison?.capteurs ?? []).flatMap((c) => c.mesures.length ? c.mesures.map((m) => ligne({
            titre: m.libelle, sousTitre: c.nom, valeur: typeof m.valeur === 'boolean' ? m.valeur ? 'Oui' : 'Non' : String(m.valeur),
          })) : [c.nom ? ligne({ titre: c.nom }) : null]),
        ]),
      ].filter(Boolean);
      zone.replaceChildren(...div);
    }
    void charger();
    return zone;
  }

  function detailReseau(a) {
    const vue = reseau;
    const statut = el('p', { classe: 'ios-pied', role: 'status' });
    const champNom = el('input', { type: 'text', maxlength: 80, autocomplete: 'off', value: a.nom, placeholder: 'Nom détecté' });
    const interfaceReseau = [a.interfaceNas,
      a.lien === 'wifi' ? a.bande ? 'Wi-Fi ' + a.bande + ' GHz' : 'Wi-Fi'
        : a.lien === 'netgear' ? 'Netgear GS308E' : a.lien === 'ethernet' ? 'Ethernet' : null,
      Number.isInteger(a.portBox) ? 'Port Freebox ' + a.portBox : null,
      Number.isInteger(a.portSwitch) ? 'Port Netgear ' + a.portSwitch : null].filter(Boolean).join(' · ');
    const champs = [
      ['État', ETATS_RESEAU[a.etat]], ['Type', TYPES_RESEAU[a.type]], ['Adresse IP', a.ip], ['Adresse MAC', a.mac],
      ['Constructeur', a.constructeur], ['Interface', interfaceReseau],
      ['Signal Wi-Fi', Number.isFinite(a.signal) ? a.signal + ' dBm' : null],
      ['Vitesse du lien', Number.isFinite(a.vitesse) ? a.vitesse + ' Mbit/s' : null],
      ['Débit descendant', debitReseau(a.descendant)], ['Débit montant', debitReseau(a.montant)],
      ['Première vue', a.premiereVue ? DATE_RESEAU.format(a.premiereVue) : null],
      ['Dernière vue', a.derniereVue ? DATE_RESEAU.format(a.derniereVue) : null],
      ['Dernière activité', a.derniereActivite ? DATE_RESEAU.format(a.derniereActivite) : null],
    ];
    const url = lienSur(a.url);
    const actions = [];
    async function envoyer(action, nom) {
      if (vue.sauvegarde) return;
      vue.sauvegarde = true;
      for (const bouton of actions) bouton.disabled = true; // raison-78: reseau-ecriture-en-cours
      const rep = await api('prive/reseau', { method: 'POST', corps: { id: a.id, action, ...(nom === undefined ? {} : { nom }) } });
      vue.sauvegarde = false;
      if (vue !== reseau || !sectionsPriveesVisibles() || courante !== 'reseau' || vue.appareil !== a.id) return;
      if (rep.statut === 401) return dispatchEvent(new CustomEvent('session-expiree'));
      for (const bouton of actions) bouton.disabled = false;
      if (!rep.ok) {
        statut.textContent = rep.statut === 400 ? 'Saisissez un nom sans adresse IP ni adresse MAC.' : 'Impossible d’enregistrer. Réessayez.';
        return;
      }
      vue.donnees = rep.donnees;
      vue.statut = action === 'renommer' ? 'Nom enregistré.' : action === 'ignorer' ? 'Appareil ignoré.'
        : action === 'reactiver' ? 'Appareil réaffiché.' : 'Appareil marqué comme connu.';
      afficherSousPage();
    }
    statut.textContent = vue.statut ?? '';
    vue.statut = null;
    const enregistrer = el('button', { classe: 'ios-reseau-action', type: 'submit', texte: 'Enregistrer' });
    const ignorer = boutonReseau(a.ignore ? 'Réafficher cet appareil' : 'Ignorer cet appareil', () => envoyer(a.ignore ? 'reactiver' : 'ignorer'));
    actions.push(enregistrer);
    if (!a.infrastructure) actions.push(ignorer);
    if (a.nouveau) actions.push(boutonReseau('Marquer comme connu', () => envoyer('connaitre')));
    return [
      el('section', { classe: 'ios-reseau-fiche' },
        el('form', { classe: 'ios-reseau-nom', onsubmit: (e) => { e.preventDefault(); envoyer('renommer', champNom.value); } },
          el('label', {}, el('span', { texte: 'Nom de l’appareil' }), champNom), enregistrer), statut,
        el('dl', { classe: 'ios-reseau-champs' }, champs.map(([nom, valeur]) => el('div', {},
          el('dt', { texte: nom }), el('dd', { texte: valeur || '—' }))))),
      el('div', { classe: 'ios-reseau-actions' },
        url ? el('a', { classe: 'ios-reseau-action', href: url, target: '_blank', rel: 'noopener noreferrer', texte: 'Ouvrir l’interface' }) : null,
        ...actions.slice(1)),
      a.id === vue.donnees.arbre.enfants[0].appareil ? complementsFreebox() : null,
    ].filter(Boolean);
  }

  function pageReseau() {
    if (!sectionsPriveesVisibles()) return [];
    if (!reseau.donnees && !reseau.erreur) {
      void chargerReseau();
      return [el('p', { classe: 'ios-pied', role: 'status', texte: 'Lecture du réseau…' })];
    }
    const actualiser = boutonReseau('Actualiser', async () => {
      actualiser.disabled = true; // raison-78: reseau-lecture-en-cours
      await chargerReseau();
      if (actualiser.isConnected) actualiser.disabled = false;
    });
    if (reseau.erreur || !reseau.donnees?.configure) {
      return [el('p', { classe: 'ios-pied', role: 'status',
        texte: reseau.erreur ? 'Les relevés réseau sont momentanément indisponibles.' : 'Configurez l’accès Freebox pour afficher le réseau.' }), actualiser];
    }
    const d = reseau.donnees;
    const box = d.arbre.enfants[0];
    const selection = d.appareils.find((a) => a.id === reseau.appareil);
    if (selection) return detailReseau(selection);
    const zone = el('div', { classe: 'ios-reseau-resultats' });
    const resultat = el('span', { classe: 'ios-visuellement-cache', role: 'status' });
    const trier = (a, b) => {
      if (reseau.tri === 'signal' && (a.signal ?? -Infinity) !== (b.signal ?? -Infinity)) return (b.signal ?? -Infinity) - (a.signal ?? -Infinity);
      if (reseau.tri === 'recent' && a.derniereVue !== b.derniereVue) return (b.derniereVue ?? 0) - (a.derniereVue ?? 0);
      return a.nom.localeCompare(b.nom, 'fr', { numeric: true });
    };
    function presenter() {
      const filtre = reseau.recherche.trim();
      const actifs = filtre || reseau.etat !== 'tout' || reseau.type !== 'tout';
      const retenus = d.appareils.filter((a) => (!a.infrastructure || actifs) && (reseau.etat === 'ignores' ? a.ignore : !a.ignore)
        && (['tout', 'ignores'].includes(reseau.etat) || (reseau.etat === 'nouveaux' ? a.nouveau : a.etat === reseau.etat))
        && (reseau.type === 'tout' || a.type === reseau.type)
        && correspondRecherche(filtre, a.nom, a.ip, a.constructeur));
      // Carte façon Home Assistant : la Freebox en haut, puis trois colonnes (Ethernet Freebox, derrière le switch Netgear, Wi-Fi),
      // chaque appareil en ligne avec sa pastille et son IP (demande du propriétaire, 25 novembre 2026).
      const segmentDe = (a) => a.lien === 'wifi' ? 'wifi'
        : (a.lien === 'netgear' || a.portSwitch != null) ? 'netgear' : 'ethernet';
      const COLONNES = [['ethernet', 'Ethernet Freebox', 'ethernet'], ['netgear', 'Ethernet · Netgear GS308E', 'switch'], ['wifi', 'Wi-Fi Freebox', 'wifi']];
      const enLigne = retenus.filter((a) => !a.infrastructure && a.etat === 'en-ligne');
      const boxDev = d.appareils.find((a) => a.id === (box.appareil ?? '')) ?? null;
      const tuileBox = boxDev ? el('button', { classe: 'ios-reseau-box', type: 'button', 'aria-label': 'Fiche ' + boxDev.nom,
        onclick: () => ouvrirAppareilReseau(boxDev.id) },
        el('span', { classe: 'ios-reseau-etat', 'data-etat': boxDev.etat, role: 'img',
          'aria-label': ETATS_RESEAU[boxDev.etat] ?? 'État inconnu', title: ETATS_RESEAU[boxDev.etat] ?? 'État inconnu' }),
        el('span', { classe: 'ios-reseau-identite' }, el('strong', { texte: boxDev.nom }),
          el('small', { texte: boxDev.ip || 'Freebox' }))) : null;
      const colonnes = el('div', { classe: 'ios-reseau-colonnes' }, COLONNES.map(([id, titre, icone]) => {
        const liste = enLigne.filter((a) => segmentDe(a) === id).sort(trier);
        return el('section', { classe: 'ios-reseau-colonne', 'data-segment': id },
          el('header', { classe: 'ios-reseau-colonne-tete' },
            pictogramme(ICONES_RESEAU[icone] ?? 'reseau', 'rien'),
            el('span', {}, el('strong', { texte: titre }),
              el('small', { texte: liste.length + (liste.length === 1 ? ' appareil' : ' appareils') }))),
          el('div', { classe: 'ios-reseau-colonne-liste' },
            liste.length ? liste.map(ligneAppareilReseau) : el('p', { classe: 'ios-reseau-vide', texte: 'Aucun appareil.' })));
      }));
      const horsArbre = retenus.filter((a) => a.etat !== 'en-ligne' || a.ignore).sort(trier);
      // Racine « Internet » seulement quand la Freebox est connue : sans elle, son trait ne relierait rien.
      const arbre = reseau.etat === 'ignores' ? null : el('div', { classe: 'ios-reseau-carte' },
        tuileBox ? el('span', { classe: 'ios-reseau-internet', texte: 'Internet' }) : null, tuileBox, colonnes);
      const volet = horsArbre.length ? el('details', { classe: 'ios-reseau-hors', open: Boolean(actifs) || reseau.ouverts.get('hors') },
        el('summary', { texte: (reseau.etat === 'ignores' ? 'Appareils ignorés' : 'Appareils découverts ou hors ligne') + ' (' + horsArbre.length + ')',
          onclick: (e) => reseau.ouverts.set('hors', !e.currentTarget.parentElement.open) }),
        el('div', { classe: 'ios-reseau-hors-liste' }, horsArbre.map(ligneAppareilReseau))) : null;
      zone.replaceChildren(...[arbre, volet, !retenus.length ? el('p', { classe: 'ios-pied', texte: actifs
        ? 'Aucun appareil ne correspond aux filtres.' : 'Aucun appareil détecté.' }) : null].filter(Boolean));
      resultat.textContent = retenus.length + (retenus.length === 1 ? ' appareil' : ' appareils');
    }
    const champ = el('input', { type: 'search', classe: 'ios-recherche', 'aria-label': 'Rechercher un appareil',
      placeholder: 'Nom, IP ou constructeur', value: reseau.recherche, oninput(e) { reseau.recherche = e.target.value; presenter(); } });
    const filtres = [['tout', 'Tout'], ['en-ligne', 'En ligne'], ['hors-ligne', 'Hors ligne'], ['nouveaux', 'Nouveaux'],
      ...(d.appareils.some((a) => a.ignore) ? [['ignores', 'Ignorés']] : [])];
    const etats = el('div', { classe: 'ios-reseau-filtres', role: 'group', 'aria-label': 'État des appareils' },
      filtres.map(([id, texte]) => el('button', { type: 'button', texte, 'aria-pressed': String(reseau.etat === id), onclick(e) {
        reseau.etat = id;
        for (const bouton of etats.children) bouton.setAttribute('aria-pressed', String(bouton === e.currentTarget));
        presenter();
      } })));
    const choix = (libelle, cle, options) => el('label', {}, el('span', { texte: libelle }),
      el('select', { onchange(e) { reseau[cle] = e.target.value; presenter(); } },
        options.map(([value, texte]) => el('option', { value, texte, selected: value === reseau[cle] }))));
    const types = Object.entries(TYPES_RESEAU).filter(([id]) => d.appareils.some((a) => a.type === id));
    presenter();
    return [el('section', { classe: 'ios-reseau' },
      el('div', { classe: 'ios-reseau-resume' },
        ...[[d.compteurs.enLigne, 'En ligne'], [d.compteurs.horsLigne, 'Hors ligne'], [d.compteurs.nouveaux, 'Nouveaux']].map(([v, nom]) =>
          el('div', {}, el('strong', { texte: String(v) }), el('span', { texte: nom }))),
        el('div', { classe: 'ios-reseau-wan' }, el('span', { texte: 'Débit de la Freebox' }),
          el('strong', { texte: '↓ ' + (debitReseau(d.arbre.descendant) ?? '—') + '  ↑ ' + (debitReseau(d.arbre.montant) ?? '—') }),
          box.appareil ? boutonReseau('Fiche Freebox', () => ouvrirAppareilReseau(box.appareil)) : null)),
      el('div', { classe: 'ios-reseau-outils' },
        el('div', { classe: 'ios-reseau-barre-recherche' }, champ, actualiser),
        el('div', { classe: 'ios-reseau-barre-filtres' }, etats,
          el('div', { classe: 'ios-reseau-tris' }, choix('Type', 'type', [['tout', 'Tous les types'], ...types]),
          choix('Trier par', 'tri', [['nom', 'Nom'], ['signal', 'Signal'], ['recent', 'Dernière vue']])))),
      resultat, zone)];
  }

  const detail = {
    journal: () => sectionsPriveesVisibles() ? [journalConnexions()] : [],
    reseau: pageReseau,
    activite() {
      const attendre = () => [groupe(null, [el('p', { classe: 'ios-pied activite-message', role: erreurActivite ? 'alert' : 'status', texte: erreurActivite ? 'Activité indisponible pour le moment.' : 'Chargement de l’activité…' }),
        erreurActivite ? ligne({ titre: 'Réessayer', pict: 'activite', couleur: 'violet', onclick: () => { erreurActivite = false; chargerActivite(); afficher(); } }) : null].filter(Boolean))];
      if (appareilActivite) {
        let etatDetail = detailActivite.get(appareilActivite + ':' + periodeActivite);
        if (!etatDetail) {
          etatDetail = { chargement: true };
          detailActivite.set(appareilActivite + ':' + periodeActivite, etatDetail);
          const id = appareilActivite, periode = periodeActivite;
          api(`prive/activite/${encodeURIComponent(id)}?periode=${encodeURIComponent(periode)}`).then((rep) => {
            if (appareilActivite !== id || periodeActivite !== periode) return;
            detailActivite.set(id + ':' + periode, rep.ok ? { donnees: rep.donnees } : { erreur: true }); afficher();
          }).catch(() => { if (appareilActivite === id && periodeActivite === periode) { detailActivite.set(id + ':' + periode, { erreur: true }); afficher(); } });
        }
        if (etatDetail.chargement || etatDetail.erreur) return [
          groupe(null, [el('p', { classe: 'ios-pied activite-message', role: etatDetail.erreur ? 'alert' : 'status', texte: etatDetail.erreur ? 'Historique de cet appareil indisponible.' : 'Chargement de l’historique…' }),
            etatDetail.erreur ? ligne({ titre: 'Réessayer', pict: 'activite', couleur: 'violet', onclick: () => { detailActivite.delete(appareilActivite + ':' + periodeActivite); afficher(); } }) : null].filter(Boolean)),
        ];
        const a = etatDetail.donnees;
        const legende = [{ id: 'actif', nom: 'Actif', couleur: couleurActivite[a.categorie] }, { id: 'inconnu', nom: 'Inconnu', couleur: '#8e8e93' }];
        const serie = [{ ...legende[0], valeurs: a.tranches.map((t) => t.active) }, { ...legende[1], valeurs: a.tranches.map((t) => t.inconnu) }];
        const courbe = graphiqueActivite(a.tranches, serie, legende, `Activité de ${a.nom} sur ${periodeActivite === 'jour' ? '24 heures' : '7 jours'}`);
        const changements = a.changements.length ? a.changements.map((c) => ligne({ titre: c.etat, sousTitre: dateActivite(c.date, 'long') }))
          : [ligne({ titre: 'Aucun changement connu', sousTitre: 'sur cette période' })];
        return [
          groupe('État actuel', [ligne({ titre: a.etat, sousTitre: a.actif ? 'Actif' : 'Dernier état connu', avant: el('span', { classe: 'activite-pastille ' + (a.actif ? 'actif' : 'inactif'), 'aria-hidden': 'true' }) }),
            ligne({ titre: 'Durée active', valeur: dureeActivite(a.total) }), ligne({ titre: 'Dernier changement', sousTitre: dateActivite(a.dernierChangement, 'long') })]),
          groupe(periodeActivite === 'jour' ? 'Aujourd’hui' : '7 derniers jours', [courbe]),
          groupe('Changements d’état', changements, 'Les 50 changements les plus récents de la période.'),
        ];
      }
      if (!donneesActivite && !chargementActivite && !erreurActivite) chargerActivite();
      if (!donneesActivite) return attendre();
      // Les lumières n'apparaissent pas ici (elles sont dans l'app Maison) : comme sur iOS, Réglages ne montre pas ce qui s'allume chez soi.
      const d = { ...donneesActivite, categories: donneesActivite.categories.filter((c) => c.id !== 'lumieres'),
        appareils: donneesActivite.appareils.filter((a) => a.categorie !== 'lumieres') };
      d.total = d.appareils.reduce((somme, a) => somme + (a.duree || 0), 0);
      const segment = segmente('Période', [['jour', 'Aujourd’hui'], ['semaine', '7 derniers jours']], periodeActivite, (p) => {
        periodeActivite = p; donneesActivite = null; chargementActivite = null; erreurActivite = false; detailActivite.clear(); chargerActivite();
        racine.querySelector('.ios-detail-contenu')?.replaceChildren(...detailAvecHero('activite'));
      }, { classe: 'ios-segments', classeBouton: 'ios-segment' });
      const comparaison = d.comparaison.difference === 0 ? 'Comme la période précédente'
        : `${d.comparaison.difference > 0 ? '+' : '−'}${dureeActivite(Math.abs(d.comparaison.difference))} par rapport à la période précédente`;
      const resumer = el('div', { classe: 'activite-resume' }, el('span', { classe: 'activite-surtitre', texte: 'Temps actif cumulé' }),
        el('strong', { texte: `${dureeActivite(d.total)} d’activité` }), el('span', { classe: 'activite-comparaison', texte: comparaison }));
      const legende = d.categories.map((c) => ({ ...c, nom: c.nom }));
      const courbe = graphiqueActivite(d.tranches, legende, legende, periodeActivite === 'jour' ? 'Temps actif par heure aujourd’hui' : 'Temps actif par jour sur les sept derniers jours');
      const maximum = Math.max(1, ...d.appareils.map((a) => a.duree));
      const lignes = [];
      for (const cat of d.categories) {
        const appareils = d.appareils.filter((a) => a.categorie === cat.id);
        if (!appareils.length) continue;
        lignes.push(groupe(cat.nom, appareils.map((a) => el('button', { type: 'button', classe: 'ios-ligne activite-appareil', 'data-appareil': a.id,
          onclick: () => { appareilActivite = a.id; afficher(); } },
          el('i', { classe: 'activite-icone', 'data-cat': a.categorie, 'aria-hidden': 'true' }, a.categorie === 'lumieres' ? '●' : a.categorie === 'atelier' ? '⌁' : '◉'),
          el('span', { classe: 'activite-appareil-texte' }, el('span', { classe: 'ios-titre', texte: a.nom }),
            el('span', { classe: 'activite-etat' }, el('i', { classe: 'activite-pastille ' + (a.actif ? 'actif' : 'inactif'), 'aria-hidden': 'true' }), el('span', { texte: a.etat })),
            el('progress', { classe: 'activite-progression', max: maximum, value: a.duree, 'aria-label': `${a.nom}, ${dureeActivite(a.duree)}` })),
          el('span', { classe: 'activite-duree', texte: dureeActivite(a.duree) }), el('span', { classe: 'ios-chevron', 'aria-hidden': 'true' }))),
          appareils.length ? null : 'Aucun appareil configuré dans cette catégorie.'));
      }
      return [
        groupe(null, [resumer, segment]),
        groupe(periodeActivite === 'jour' ? 'Par heure' : 'Par jour', [courbe]),
        ...lignes,
        d.appareils.length ? null : groupe('Appareils', [el('p', { classe: 'ios-pied activite-message', texte: 'Aucun appareil n’est configuré pour le suivi.' })]),
      ].filter(Boolean);
    },
    accueil() {
      const m = ctx.modele(), r = m.reglages;
      const accueil = r.accueil ??= {};
      const choisir = (v) => { accueil.bibliothequeSeulement = v; modifier(); afficher(); racine.querySelector(`[data-destination="apps-${v}"]`)?.focus(); };
      const destination = (titre, valeur) => {
        const active = Boolean(accueil.bibliothequeSeulement) === valeur;
        const coche = active ? svg('svg', { class: 'ios-coche', viewBox: '0 0 20 20', 'aria-hidden': 'true' },
          svg('path', { d: 'M4 10l4 4 8-8' })) : null;
        const bouton = ligne({ titre, controle: coche, destination: 'apps-' + valeur, onclick: () => choisir(valeur) });
        bouton.setAttribute('aria-pressed', String(active));
        return bouton;
      };
      return [
        reglagesIcones(r),
        groupe('Nouvelles apps téléchargées', [
          destination('Sur l’écran d’accueil', false), destination('Bibliothèque d’apps seulement', true),
        ], 'Les nouvelles apps apparaissent dans la bibliothèque. Choisissez si elles sont aussi placées sur la page d’accueil actuelle.'),
        groupe('Dock', [bascule('Afficher la bibliothèque dans le Dock', r.dock, 'bibliotheque', { defaut: true }),
          bascule('Afficher les apps récentes dans le Dock', r.dock, 'recentes'),
          lienPage('Taille et comportement du Dock', 'dock', null, 'dock', 'gris')]),
        groupe('Pastilles de notification', [bascule('Pastilles sur les icônes', r.icones, 'pastilles', { defaut: true }),
          bascule('Pastilles dans la bibliothèque d’apps', r.icones, 'pastillesBibliotheque', { defaut: true })],
        'Les pastilles indiquent si les appareils du réseau répondent.'),
        groupe('Organisation des pages', [bascule('Afficher les noms des apps', r, 'etiquettes', { defaut: true }),
          lienPage('Pages', 'pages', String(m.pages.length), 'pages', 'orange'),
          ligne({ pict: 'grille', couleur: 'bleu', titre: 'Modifier l’écran d’accueil',
            sousTitre: 'Déplacer, redimensionner, ajouter', chevron: true, onclick: ctx.modifierAccueil })]),
      ];
    },
    multitache() {
      const r = ctx.modele().reglages;
      const m = r.multitache ??= { mode: 'fenetres', doubleClic: false };
      const choix = choixVisuels('Ouverture des apps', OUVERTURES_APPS.map(([id, titre]) => [id, titre, apercuFond(r,
        id === 'plein-ecran' ? 'ios-mode-fenetre plein-ecran' : 'ios-mode-fenetre fenetres',
        el('span', { classe: 'ios-fenetre-miniature' }))]), lireOuvertureApps(), async (mode) => {
        if (!(await choisirOuvertureApps(mode)) && racine.open) {
          const valide = lireOuvertureApps();
          for (const input of choix.querySelectorAll('input[type="radio"]')) input.checked = input.value === valide;
        }
      });
      return [groupe('Ouverture des apps', [choix], 'Ce choix est mémorisé dans ce navigateur.'),
        groupe('Fenêtres et Dock', [bascule('Double clic sur la barre de titre pour agrandir', m, 'doubleClic'),
          bascule('Afficher et masquer automatiquement le Dock', r.dock, 'masquer')])];
    },
    recherche() {
      const r = ctx.modele().reglages.recherche ??= {};
      const choix = menuChoix('Suggérer des apps', [0, 3, 5, 8].map((id) => ({
        id, nom: id ? `${id} apps` : 'Aucune',
      })), [3, 5, 8].includes(r.suggestions) ? r.suggestions : 0, (v) => { r.suggestions = v; modifier(); });
      return [
        groupe('Avant la recherche', [ligne({ titre: 'Suggérer des apps', controle: choix.bouton }),
          bascule('Afficher les recherches récentes', r, 'recentes')],
        'Les recherches récentes sont conservées sur cet appareil.'),
        groupe('Sources cherchées', [['Apps', 'apps'], ['Serveur', 'serveur'], ['Pages, dossiers et widgets', 'pages']].map(([titre, cle]) =>
          bascule(titre, r, cle, { defaut: true }))),
      ];
    },
    general() {
      return [
        groupe(null, [lienPage(TITRES.informations, 'informations', null, 'info', 'gris'),
          lienPage(TITRES.langue, 'langue', null, 'langue', 'bleu')]),
        groupe(null, [lienPage(TITRES.reinitialisation, 'reinitialisation', null, 'redemarrer', 'orange')]),
      ];
    },
    langue() {
      // Comme « Langue et région » d'iPadOS : format de l'heure, premier jour de la semaine, unités, puis un exemple qui suit les choix.
      const r = ctx.modele().reglages;
      const g = r.region ??= { heures: '24', semaine: 'lundi', unites: 'metrique' };
      const change = (cle, valeur) => { g[cle] = valeur; definirRegion(r); modifier(); afficher(); };
      const ex = exempleRegion(g);
      const semaine = menuChoix('Premier jour de la semaine', [['lundi', 'Lundi'], ['samedi', 'Samedi'], ['dimanche', 'Dimanche']]
        .map(([id, nom]) => ({ id, nom })), g.semaine, (v) => change('semaine', v));
      const unites = menuChoix('Température', [{ id: 'metrique', nom: 'Celsius (°C)' }, { id: 'imperial', nom: 'Fahrenheit (°F)' }],
        g.unites, (v) => change('unites', v));
      const langue = menuChoix('Langue des formats', Object.entries(LOCALES_FORMAT).map(([id, nom]) => ({ id, nom })),
        g.locale ?? 'fr-FR', (v) => change('locale', v));
      const fuseaux = [...new Set(['UTC', 'Europe/Paris', ...Intl.supportedValuesOf('timeZone')])];
      const fuseau = el('select', { 'aria-label': 'Fuseau horaire', onchange: (event) => change('fuseau', event.target.value) },
        ...fuseaux.map((id) => el('option', { value: id, selected: id === (g.fuseau ?? 'Europe/Paris'), texte: id.replaceAll('_', ' ') })));
      return [
        groupe(null, [ligne({ titre: 'Langue des formats', controle: langue.bouton }), ligne({ titre: 'Fuseau horaire', controle: fuseau })],
          'La langue des formats s’applique aux dates et aux heures du portail. Les menus sont en français.'),
        groupe('Heure', [champLigne('Format 24 h', interrupteur(g.heures !== '12', (v) => change('heures', v ? '24' : '12')))],
          'Sur 12 h, l’heure s’affiche avec AM ou PM dans la barre d’état et les horloges.'),
        groupe('Région', [ligne({ titre: 'Premier jour de la semaine', controle: semaine.bouton }),
          ligne({ titre: 'Température', controle: unites.bouton })], 'Le calendrier et la météo suivent ces choix.'),
        groupe('Exemple de format', [ligne({ titre: 'Heure', valeur: ex.heure }), ligne({ titre: 'Date', valeur: ex.date }),
          ligne({ titre: 'Nombre', valeur: ex.nombre }), ligne({ titre: 'Température', valeur: ex.temperature })]),
      ];
    },
    reinitialisation() {
      const alerte = el('p', { role: 'status', classe: 'ios-pied' });
      const reinitialiser = () => {
        if (!confirm('Réinitialiser les pages publiques ? Les dossiers et piles en seront retirés. Les pages privées et la sécurité sont conservées.')) return;
        alerte.textContent = ctx.reinitialiser() || 'Pages publiques réorganisées. Enregistrez pour confirmer les changements.';
      };
      return [groupe(null, [ligne({ titre: 'Réinitialiser la disposition publique', rouge: true, onclick: reinitialiser })], alerte)];
    },
    informations() {
      const rep = lireInformations(), d = rep.donnees;
      const champ = (titre, valeur) => ligne({ titre, valeur: valeur ?? 'Indisponible' });
      const date = d?.dernierEnregistrement ? new Intl.DateTimeFormat('fr-FR', {
        dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris',
      }).format(new Date(d.dernierEnregistrement)) : '—';
      const octets = (n) => {
        if (n == null) return null;
        const [unite, diviseur] = n >= 1e9 ? ['gigabyte', 1e9] : n >= 1e6 ? ['megabyte', 1e6]
          : n >= 1000 ? ['kilobyte', 1000] : ['byte', 1];
        return new Intl.NumberFormat('fr-FR', { style: 'unit', unit: unite, maximumFractionDigits: 2 }).format(n / diviseur);
      };
      const mentions = groupe(null, [lienPage(TITRES.mentions, 'mentions'), lienPage(TITRES.credits, 'credits')]);
      if (!d) return [groupe(null, [ligne({ titre: rep.erreur ? 'Informations indisponibles' : 'Chargement…' })]), mentions];
      return [
        groupe('Portail', [champ('Nom', d.nom), champ('Version', d.version),
          champ('Révision de la disposition', ctx.modele().rev), champ('Dernier enregistrement', date)]),
        groupe('Inventaire', [champ('Pages', d.pages), champ('Pages privées', ctx.modele().pages.filter((p) => p.prive).length), champ('Apps', d.apps), champ('Widgets', d.widgets), champ('Conteneurs détectés', d.conteneurs)]),
        groupe('Stockage des données', [champ('Utilisé par le dossier', octets(d.stockage?.utilise)),
          champ('Disponible sur le volume', octets(d.stockage?.disponible))]),
        mentions,   // le groupe « Connexion / Certificat » a été retiré (« État inconnu » ne servait à rien), 25 novembre 2026
      ];
    },
    accessibilite() {
      const a = ctx.modele().reglages.accessibilite;
      return [groupe('Vision', [lienPage(TITRES.texte, 'texte', libelleTailleTexte(a.tailleTexte), 'contraste', 'bleu'),
        lienPage(TITRES.animation, 'animation', optionAccessibilite(a, 'animations') ? 'Réduite' : 'Standard', 'activite', 'vert')]),
      groupe('Général', [basculeAccessibilite('Contraste renforcé', a, 'contraste'),
        basculeAccessibilite('Étiquettes I/O', a, 'etiquettesIO')])];
    },
    animation() {
      const a = ctx.modele().reglages.accessibilite;
      const pastille = el('span', { classe: 'ios-mouvement-pastille', 'aria-hidden': 'true' });
      const apercu = el('div', { classe: 'ios-mouvement-apercu' }, pastille,
        el('button', { type: 'button', texte: 'Jouer l’aperçu', onclick: () => {
          pastille.getAnimations().forEach((animation) => animation.cancel());
          if (optionAccessibilite(a, 'animations')) {
            pastille.animate([{ opacity: .15 }, { opacity: 1 }], { duration: 260 });
            return;
          }
          pastille.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(88px)' }, { transform: 'translateX(0)' }], { duration: 540 });
        } }));
      return [groupe('Aperçu', [apercu]), groupe('Mouvement', [basculeAccessibilite('Réduire les animations', a, 'animations')],
        'Réduit les transitions et le mouvement des icônes.')];
    },
    texte() {
      const a = ctx.modele().reglages.accessibilite;
      const exemple = el('div', { classe: 'ios-apercu-texte' }, el('strong', { texte: 'Page d’accueil' }), el('p', { texte: 'Les titres et les libellés suivent la taille de texte choisie.' }));
      const maj = () => { exemple.style.setProperty('--texte-apercu', (a.tailleTexte ?? 100) / 100); exemple.classList.toggle('gras', a.gras); };
      maj();
      return [groupe('Aperçu', [exemple, controleTailleTexte(a.tailleTexte, (v) => { a.tailleTexte = v; maj(); modifier(); }),
        champLigne('Texte en gras', interrupteur(a.gras, (v) => { a.gras = v; maj(); modifier(); }))]),
      groupe(null, [basculeAccessibilite('Réduire la transparence', a, 'transparenceReduite')], 'Réduit le flou et augmente l’opacité des surfaces.')];
    },
    apparence() {
      const r = ctx.modele().reglages;
      const apercu = (classe) => apercuFond(r, classe, el('span', { classe: 'ios-heure-apercu', texte: '09:41' }));
      const horaire = r.apparenceAuto ??= { mode: 'systeme', debut: '20:00', fin: '07:00' };
      const automatique = r.apparence === 'automatique';
      const choisir = (mode, focus) => {
        r.apparence = mode;
        modifier();
        afficher();
        racine.querySelector(focus)?.focus({ preventScroll: true });
      };
      const auto = interrupteur(automatique, (v) => {
        const sombre = sombreMaintenant(r.apparence, horaire, coordonneesMeteo(ctx.modele()), matchMedia('(prefers-color-scheme: dark)').matches);
        choisir(v ? 'automatique' : sombre ? 'sombre' : 'clair', '[aria-label="Automatique"]');
      });
      auto.setAttribute('aria-label', 'Automatique');
      // En mode automatique, les radios restent disponibles pour forcer l’une des deux apparences.
      const choix = choixVisuels('Choisir une apparence',
        [['clair', 'Claire', apercu('ios-mode-clair')], ['sombre', 'Sombre', apercu('ios-mode-sombre')]],
        r.apparence, (v) => choisir(v, '.ios-choix-apparence input:checked'), true);
      return [
        groupe('Apparence', [choix, champLigne('Automatique', auto)],
          'Le mode Automatique peut suivre l’appareil, le lever et le coucher du soleil ou vos horaires.'),
        groupe(null, [
          ...(automatique ? [lienPage(TITRES.programmation, 'programmation', null, 'contraste', 'gris')] : []),
          lienPage(TITRES.verre, 'verre', r.intensiteVerre == null || r.intensiteVerre === 15 ? 'Par défaut' : r.intensiteVerre + ' %', 'photo', 'cyan'),
          lienPage('Taille du texte', 'texte', libelleTailleTexte(r.accessibilite.tailleTexte), 'contraste', 'bleu'),
          bascule('Texte en gras', r.accessibilite, 'gras'),
        ]),
        // Zoom de l’écran : réglage local à cet appareil (stocké dans le navigateur, jamais dans la disposition).
        groupe('Zoom de l’écran', PALIERS_ZOOM.map(([id, nom]) => ligne({ titre: nom, coche: zoomEcran() === id,
          onclick: () => { memoriserAccessibilite('zoomEcran', id); appliquerZoomEcran(); afficher(); } })),
        'Agrandit ou réduit tout le portail, sur cet appareil seulement.'),
        groupe('Options d’accessibilité', [basculeAccessibilite('Réduire les animations', r.accessibilite, 'animations')]),
      ];
    },
    programmation() {
      const r = ctx.modele().reglages, horaire = r.apparenceAuto;
      const options = [['systeme', 'Système'], ['soleil', 'Sombre jusqu’au lever du soleil'], ['horaires', 'Programme personnalisé']];
      // Comme iPadOS : une liste de choix à coche (plus de menu déroulant du système).
      const choisir = (v) => { horaire.mode = v; modifier(); afficher(); };
      const lignesProgramme = options.map(([v, nom]) => ligne({ titre: nom, coche: horaire.mode === v, onclick: () => choisir(v) }));
      const heure = (cle, label) => {
        const input = el('input', { type: 'time', value: horaire[cle], required: true, 'aria-label': label });
        input.addEventListener('change', () => {
          const autre = cle === 'debut' ? 'fin' : 'debut';
          if (!input.value || input.value === horaire[autre]) {
            input.setCustomValidity('Choisissez une heure différente de l’autre horaire.');
            input.reportValidity();
            input.value = horaire[cle];
            input.setCustomValidity('');
            return;
          }
          horaire[cle] = input.value; modifier();
        });
        return champLigne(label, input);
      };
      return [groupe('Options', lignesProgramme),
        ...(horaire.mode === 'horaires' ? [groupe('Horaires', [heure('debut', 'Sombre à'), heure('fin', 'Claire à')])] : [])];
    },
    verre() {
      const r = ctx.modele().reglages;
      const verre = apercuFond(r, 'ios-verre-apercu', el('span', { texte: 'Serveur' }));
      const montrerVerre = (v) => verre.style.setProperty('--verre-apercu', v / 100);
      montrerVerre(r.intensiteVerre ?? 15);
      return [groupe(null, [verre, curseur('Intensité du verre', 0, 100, r.intensiteVerre ?? 15, ['◇', '◆'], (v) => {
        r.intensiteVerre = v; montrerVerre(v); modifier();
      })])];
    },
    notifications() {
      if (infosSupervision === null && !chargementSupervision) {
        const numero = ++numeroChargementSupervision;
        chargementSupervision = api('prive/supervision/notifications').then((rep) => {
          if (numero === numeroChargementSupervision) infosSupervision = rep.ok && Array.isArray(rep.donnees?.themes) ? rep.donnees : { themes: [] };
        }).catch(() => {
          if (numero === numeroChargementSupervision) infosSupervision = { themes: [] };
        }).finally(() => {
          if (numero !== numeroChargementSupervision) return;
          chargementSupervision = null;
          if (ouverte && courante === 'notifications') {
            const titreActif = document.activeElement === racine.querySelector('.ios-titre-barre');
            afficher();
            if (titreActif) racine.querySelector('.ios-titre-barre')?.focus({ preventScroll: true });
          }
        });
      }
      return reglagesNotifications({
        ctx, info: infosSupervision, page: notificationCourante, ligne,
        ouvrirHistorique: () => ouvrirHistoriqueDepuisReglages(() => fermer(false), () => ctx.ouvrirCentreNotifications?.()),
        actualiserSalons(salons) {
          if (!infosSupervision) return;
          const geres = new Set([...salons.map(({ id }) => id), 'journaux-synology']);
          const anciens = (infosSupervision.salonsConnus ?? []).filter((id) => !geres.has(id));
          infosSupervision.salonsConnus = [...anciens, ...salons.filter(({ etat }) => etat !== 'absent').map(({ id }) => id)];
        },
        ouvrir(id) {
          notificationParente = notificationCourante;
          notificationCourante = id; animerDetail = true; afficher();
          racine.querySelector('.ios-titre-barre')?.focus({ preventScroll: true });
        },
        rafraichir(cle) {
          afficher();
          const cible = cle && racine.querySelector(`[data-notif-focus="${cle}"]`);
          (cible || racine.querySelector('.ios-titre-barre'))?.focus({ preventScroll: true });
        },
      });
    },
    apps() {
      const m = ctx.modele();
      const statut = el('p', { classe: 'ios-pied', role: 'status' });
      if (appCourante && Object.hasOwn(m.apps, appCourante)) {
        const id = appCourante, a = m.apps[id];
        const etat = emplacementApp(m, id, ctx.pageActuelle());
        const notification = el('div', { hidden: true });
        api('prive/supervision/notifications').then((rep) => {
          const application = rep.donnees?.applications?.find((app) => app.id === id);
          const type = rep.donnees?.sources?.flatMap((s) => s.types).find((t) => t.app === id);
          const source = rep.donnees?.themes?.find((t) => t.types.includes(type?.id));
          if (!rep.ok || (!application && !source) || !notification.isConnected) return;
          const acces = ligne({ titre: 'Notifications', sousTitre: 'Centre, bannières et pastilles',
            pict: 'cloche', couleur: 'rouge', chevron: true, destination: 'app-notifications', onclick: () => {
              infosSupervision = rep.donnees; notificationCourante = application ? 'app-' + application.id : source.id;
              revenirAppDepuisNotification = id; courante = 'notifications'; afficherSousPage();
            } });
          notification.replaceWith(acces);
          if (focusNotificationsApp && document.activeElement === racine.querySelector('.ios-titre-barre')) acces.focus();
          focusNotificationsApp = false;
        });
        const surEcran = etat.libelle !== 'Bibliothèque seulement';
        const placer = (f, cle) => {
          const erreur = f(id);
          if (erreur) { statut.textContent = erreur; statut.classList.add('rouge'); return false; }
          afficher();
          racine.querySelector(`[data-emplacement="${cle}"]`)?.focus({ preventScroll: true });
          return true;
        };
        const placement = (titre, cle, pict, couleur, actif, f) => {
          const controle = interrupteur(actif, (v) => {
            if (!placer(v ? f : (idApp) => ctx.retirerPlacementApp(idApp, cle === 'dock'), cle)) controle.checked = actif;
          });
          controle.dataset.emplacement = cle;
          return ligne({ titre, pict, couleur, controle });
        };
        // En-tête commun aux fiches (26/11/2026) : comme les fiches Conteneurs, icône, nom et emplacement en haut.
        const entete = el('section', { classe: 'ios-hero ios-hero-conteneur', 'aria-label': 'App' },
          a.icone ? imageIconeApp(a.icone, { classe: 'ios-pict photo' }, { id }) : pictogramme('grille', 'gris'),
          el('h3', { texte: a.label }), el('p', { texte: etat.libelle }));
        return [entete, groupe(`Autoriser ${a.label} à accéder à :`, [notification,
          placement('Placer sur la page actuelle', 'page', 'grille', 'bleu', etat.page, ctx.placerApp),
          placement('Placer dans le Dock', 'dock', 'dock', 'violet', etat.dock, ctx.placerAppDock),
        ]), ...(surEcran ? [groupe(null, [ligne({ titre: 'Retirer de l’écran', rouge: true, onclick: () =>
          confirmerRetrait(a.label, 'L’app reste disponible dans la bibliothèque.', () => {
            placer(ctx.retirerApp, 'page');
          }) })])] : []), statut];
      }

      const apps = Object.entries(m.apps);
      const zone = el('div');
      const resultats = el('p', { classe: 'ios-visuellement-cache', role: 'status' });
      const dessiner = (valeur) => {
        rechercheApps = valeur;
        const vues = apps.filter(([id, a]) => correspondRecherche(valeur, a.label, emplacementApp(m, id, ctx.pageActuelle()).libelle));
        resultats.textContent = `${vues.length} résultat${vues.length === 1 ? '' : 's'}`;
        zone.replaceChildren(vues.length ? listeAlphabetique(vues, ([, a]) => a.label, ([id, a]) =>
          ligne({ icone: a.icone ? imageIconeApp(a.icone, { classe: 'ios-pict photo' }, { id }) : null,
            pict: 'grille', couleur: 'gris', titre: a.label, sousTitre: emplacementApp(m, id, ctx.pageActuelle()).libelle,
            destination: 'app-' + id, chevron: true, onclick: () => { appCourante = id; afficherSousPage(); } }))
          : el('p', { classe: 'ios-pied', texte: 'Aucune app ne correspond.' }));
      };
      dessiner(rechercheApps);
      return [rechercheDetail('Rechercher dans les apps', rechercheApps, dessiner, zone),
        statut, resultats, zone];
    },
    conteneurs() {
      const m = ctx.modele();
      const statut = el('p', { classe: 'ios-pied', role: 'status' });
      const groupes = entreesConteneurs(m);
      const entree = groupes.flatMap(([, entrees]) => entrees).find(({ id }) => id === conteneurOuvert);
      if (entree) {
        const { nom, w, source, docker } = entree;
        const icone = iconeService(entree);
        const etat = indicateur(entree);
        chargerEtatsConteneurs([etat]);
        const entete = el('section', { classe: 'ios-hero ios-hero-conteneur', 'aria-label': 'État du service' },
          icone ? el('img', { classe: 'ios-pict photo', alt: '', src: icone }) : pictogramme('dock', 'bleu'),
          el('h3', { texte: w.label }), nom !== w.label ? el('p', { texte: nom }) : null, etat);
        const { id } = entree;
        const lab = el('input', { type: 'text', maxlength: 60, value: w.label, required: true,
          onchange: async () => {
            const label = () => ctx.modele().widgets[id]?.label ?? w.label;
            if (lab.value.trim() === label()) { lab.value = label(); return; }
            lab.readOnly = true;
            await enregistrerWidgetConteneurs(id, lab.value, statut);
            lab.value = label();
            if (lab.isConnected) {
              racine.querySelector('.ios-titre-barre').textContent = lab.value;
              entete.querySelector('h3').textContent = lab.value;
            }
            lab.readOnly = false;
          }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); lab.blur(); lab.focus(); } } });
        return [entete, groupe('Affichage', [champLigne('Nom affiché', lab)], 'Les modifications sont enregistrées au fur et à mesure.'),
          accesDuService(source),
          docker ? null : groupe('Service', [ligne({ titre: nomService(source) })]),
          groupe(null, [ligne({ titre: 'Retirer de l’écran', rouge: true, onclick: () =>
            confirmerRetrait(lab.value, docker ? 'Le widget sera retiré de l’accueil. Le conteneur continue de fonctionner.'
              : 'Le widget sera retiré de l’accueil.', async () => {
              if (await enregistrerWidgetConteneurs(id, null, statut)) retourConteneur();
            }) })]), statut];
      }

      const zone = el('div');
      const resultats = el('p', { classe: 'ios-visuellement-cache', role: 'status' });
      const materiels = el('div');
      const nomsDetectes = { freebox: 'Freebox', synology: 'Synology', imprimante: 'Imprimante HP', xbox: 'Xbox', appletv: 'Apple TV' };
      let annonces = [];
      function dessinerMateriels(valeur) {
        const connus = new Set(Object.values(m.widgets).map(w => w.config?.appareil));
        const choix = annonces.filter(id => Object.hasOwn(nomsDetectes, id) && !connus.has(id) && correspondRecherche(valeur, nomsDetectes[id]));
        materiels.replaceChildren(...(choix.length ? [groupe('Nouvel appareil détecté', choix.map(id => ligne({
          titre: nomsDetectes[id], pict: 'reseau', couleur: 'bleu', valeur: 'Ajouter', sousTitre: 'Appareil du réseau local',
          onclick: () => {
            const erreur = ctx.ajouterAppareilDetecte(id);
            statut.textContent = erreur || nomsDetectes[id] + ' ajouté sur une page privée.';
            dessiner(valeur);
          }
        })))] : []));
      }
      if (sectionsPriveesVisibles()) api('prive/appareils-detectes').then(r => {
        if (!r.ok || !materiels.isConnected) return;
        annonces = r.donnees.appareils || []; dessinerMateriels(rechercheConteneur);
      });
      const dessiner = (valeur) => {
        rechercheConteneur = valeur;
        const pastilles = [];
        // Une seule liste alphabétique avec l'index A-Z à droite, comme les Apps et l'app Contacts d'iOS (26/11/2026) ;
        // le type (conteneur Docker, appareil, service) reste écrit sous le nom.
        const genres = new Map(groupes.flatMap(([titre, entrees]) => entrees.map((e) => [e, titre])));
        const vues = groupes.flatMap(([, entrees]) => entrees)
          .filter(({ nom, w, source }) => correspondRecherche(valeur, nom, w.label, nomService(source)));
        const rendreLigne = (item) => {
          const { id, nom, w, source } = item;
          const etat = indicateur(item);
          pastilles.push(etat);
          const detail = source ? `Service ${nomService(source)}` : nom !== w.label ? nom : genres.get(item);
          return ligne({ image: iconeService(item), pict: 'dock', couleur: 'bleu', titre: w.label, sousTitre: detail,
            controle: etat, chevron: true, destination: 'conteneur-' + id,
            onclick: () => { conteneurOuvert = id; afficherSousPage(); } });
        };
        const liste = vues.length ? listeAlphabetique(vues, (item) => item.w.label, rendreLigne) : null;
        resultats.textContent = `${pastilles.length} résultat${pastilles.length === 1 ? '' : 's'}`;
        // Détection (26/11/2026, premier morceau) : conteneurs qui tournent sur le serveur sans widget, proposés à l'ajout comme
        // les « Nouveaux appareils » d'iOS. Home Assistant reste exclu (pas de widget, décision du 25/11/2026).
        const suivis = new Set(Object.values(m.widgets).filter((w) => w.type === 'prive-conteneur').map((w) => w.config?.conteneur));
        const detectes = ctx.conteneursConnus().filter((n) => !suivis.has(n) && !/^home-?assistant\d*$/i.test(n)
          && correspondRecherche(valeur, n)).sort((a, b) => a.localeCompare(b, 'fr'));
        const groupeDetectes = detectes.length ? groupe('Détectés sur le serveur', detectes.map((n) => ligne({
          pict: 'dock', couleur: 'gris', titre: n, sousTitre: 'Conteneur sans widget', valeur: 'Ajouter', accent: true,
          onclick: () => {
            const erreur = ctx.ajouterConteneurDetecte(n);
            statut.textContent = erreur || '« ' + n + ' » ajouté sur une page privée.';
            statut.classList.toggle('rouge', Boolean(erreur));
            if (!erreur) dessiner(valeur);
          } })), 'Ces conteneurs tournent sur le serveur mais n’ont pas encore de widget.') : null;
        zone.replaceChildren(liste ?? el('p', { classe: 'ios-pied', texte: 'Aucun élément ne correspond.' }), groupeDetectes ?? '');
        dessinerMateriels(valeur);
        chargerEtatsConteneurs(pastilles);
      };
      dessiner(rechercheConteneur);
      return [rechercheDetail('Rechercher un conteneur', rechercheConteneur, dessiner, zone), resultats, materiels, zone,
        statut];
    },
    pages() { return [el('div', { classe: 'ios-bloc libre' }, ctx.contenuPages(() => afficher()))]; },
    dock() {
      const r = ctx.modele().reglages; r.dock ??= { taille: 'moyen', agrandir: true, masquer: false, bibliotheque: true };
      const d = r.dock;
      const change = (cle, v) => { d[cle] = v; modifier(); };
      const dessinerDock = () => el('span', { classe: 'ios-echantillon-dock' }, ...ctx.modele().dock.slice(0, 5).map((id) => {
        const app = ctx.modele().apps[id];
        return app ? el('img', { src: app.icone, alt: '' }) : el('i', { texte: '⚙' });
      }));
      const apercu = apercuFond(r, 'ios-apercu-dock', dessinerDock());
      const tailles = [['petit', 'Petit'], ['moyen', 'Moyen'], ['grand', 'Grand']];
      const index = tailles.findIndex(([id]) => id === d.taille);
      const maj = (v) => { apercu.dataset.taille = v; change('taille', v); };
      apercu.dataset.taille = d.taille || 'moyen';
      const controle = curseur('Taille du dock', 0, 2, Math.max(0, index), [dessinDock(5, 4), dessinDock(3, 11)], (v) => { maj(tailles[v][0]); }, (v) => tailles[v][1]);
      return [
        groupe('Taille du dock', [apercu, controle]),
        groupe('Comportement', [
          champLigne('Agrandir au survol', interrupteur(d.agrandir !== false, (v) => change('agrandir', v))),
          champLigne('Masquer automatiquement', interrupteur(d.masquer === true, (v) => change('masquer', v))),
          champLigne('Bouton Bibliothèque d’apps', interrupteur(d.bibliotheque !== false, (v) => change('bibliotheque', v))),
        ], 'Déplacez les icônes du dock en mode modification. Réglages reste à droite.'),
      ];
    },
    echeances() { return [reglagesEcheances()]; },
    securite() {
      const actuel = el('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Mot de passe actuel', placeholder: 'Requis' });
      const nouveau = el('input', { type: 'password', autocomplete: 'new-password', 'aria-label': 'Nouveau mot de passe', placeholder: '12 caractères minimum' });
      const retour = el('p', { classe: 'ios-pied', role: 'status' });
      const secours = el('span', { classe: 'ios-valeur', texte: '…' });
      api('journal-acces').then((r) => { secours.textContent = r.ok ? String(r.donnees.secoursRestants) : 'Indisponible'; });
      // Interrupteur « Demander le mot de passe » : réseau privé seulement ; pour le couper, on confirme avec le mot de passe.
      const interrupteurMdp = interrupteur(true, async (v) => {
        const r = await api('securite/mot-de-passe-requis', { method: 'POST', corps: { requis: v, motDePasse: actuel.value } });
        actuel.value = '';
        if (!r.ok) { interrupteurMdp.checked = !v; retour.textContent = r.donnees?.erreur || 'Échec.'; retour.classList.add('rouge'); return; }
        if (r.donnees.csrf) setCsrf(r.donnees.csrf);
        retour.classList.remove('rouge');
        retour.textContent = v ? 'Mot de passe réactivé.' : 'Mot de passe désactivé : l’administration est ouverte sur le réseau privé.';
      });
      interrupteurMdp.disabled = true; // raison-78: politique-mot-de-passe
      api('etat').then((r) => {
        if (!r.ok) return;
        interrupteurMdp.checked = r.donnees.sansAuth !== true;
        interrupteurMdp.disabled = r.donnees.modifiable !== true; // raison-78: politique-mot-de-passe
        if (r.donnees.sansAuth) retour.textContent = 'Attention : l’administration est ouverte, sans mot de passe (réseau privé seulement).';
      });
      return [
        groupe('Mot de passe', [champLigne('Demander le mot de passe', interrupteurMdp), champLigne('Mot de passe actuel', actuel), champLigne('Nouveau mot de passe', nouveau),
          ligne({ titre: 'Changer le code d’accès', accent: true, onclick: async () => {
            const r = await api('mot-de-passe', { method: 'POST', corps: { actuel: actuel.value, nouveau: nouveau.value } });
            actuel.value = ''; nouveau.value = '';
            if (r.ok) { setCsrf(r.donnees.csrf); retour.textContent = 'Mot de passe changé. Les autres sessions sont fermées.'; retour.classList.remove('rouge'); }
            else { retour.textContent = r.donnees?.erreur || 'Échec.'; retour.classList.add('rouge'); }
          } })], 'Pour couper le mot de passe (réseau privé seulement), saisissez le mot de passe actuel puis basculez l’interrupteur ; le réactiver ne demande rien.'), retour,
        // « Exporter le coffre » (26/11/2026) : fichier .env de toutes les clés, après le mot de passe saisi plus haut.
        groupe('Sauvegarde', [ligne({ titre: 'Exporter le coffre (.env)', accent: true, onclick: async () => {
          const motDePasse = actuel.value;
          actuel.value = '';
          if (!motDePasse) { retour.textContent = 'Saisissez d’abord le mot de passe actuel.'; retour.classList.add('rouge'); actuel.focus(); return; }
          const r = await api('prive/coffre/exporter', { method: 'POST', corps: { motDePasse } });
          if (!r.ok || typeof r.donnees?.texte !== 'string') {
            retour.textContent = r.statut === 429 ? 'Trop de tentatives. Réessayez plus tard.' : r.donnees?.erreur || 'Export impossible.';
            retour.classList.add('rouge');
            return;
          }
          const lien = el('a', { href: URL.createObjectURL(new Blob([r.donnees.texte], { type: 'text/plain' })),
            download: 'nexus-coffre-' + new Date().toISOString().slice(0, 10) + '.env' });
          document.body.append(lien); lien.click(); lien.remove();
          setTimeout(() => URL.revokeObjectURL(lien.href), 10_000);
          retour.classList.remove('rouge');
          retour.textContent = r.donnees.nombre + ' valeurs exportées. Rangez ce fichier en lieu sûr : il contient vos clés en clair.';
        } })], 'Saisissez le mot de passe actuel ci-dessus. Pensez aussi à sauvegarder le dossier appdata/portail (coffre.json et coffre.cle ensemble).'),
        groupe(null, [lienPage(TITRES.echeances, 'echeances')]),
        groupe('Double authentification', [ligne({ titre: 'Codes de secours restants', controle: secours })], 'Chaque code de secours ne sert qu’une fois, si vous perdez votre téléphone.'),
        groupe('Verrouillage automatique', [ligne({ titre: 'Durée de la session', valeur: '7 jours' })],
          'Le serveur applique cette durée fixe.'),
        groupe('Session', [el('button', { type: 'button', classe: 'ios-ligne compte-deconnexion rouge',
          texte: 'Se déconnecter', onclick: (e) => deconnecter(e.currentTarget) })]),
      ];
    },
  };
  const parentCourant = () => courante === 'texte' ? retourTexte : PARENTS[courante];
  const sectionCourante = () => navigationPrincipale(parentCourant() || courante);
  const titreCourant = () => courante === 'reseau' && reseau.appareil
    ? reseau.donnees?.appareils.find((a) => a.id === reseau.appareil)?.nom ?? TITRES.reseau
    : courante === 'notifications' && notificationCourante ? titreNotification(notificationCourante, infosSupervision) || TITRES.notifications
    : courante === 'activite' && appareilActivite ? detailActivite.get(appareilActivite + ':' + periodeActivite)?.donnees?.nom || 'Appareil'
    : courante === 'apps' && appCourante ? ctx.modele().apps[appCourante]?.label || TITRES.apps
      : courante === 'conteneurs' && conteneurOuvert ? ctx.modele().widgets[conteneurOuvert]?.label || TITRES.conteneurs : TITRES[courante];
  const indexe = SECTIONS.concat(Object.keys(PARENTS).map((id) => {
    const parent = SECTIONS.find((s) => s.id === navigationPrincipale(id));
    return { ...parent, id, titre: TITRES[id], sous: TITRES[PARENTS[id]] };
  }));
  async function deconnecter(bouton) {
    const retour = el('p', { classe: 'ios-pied rouge', role: 'alert' });
    const groupe = bouton.closest('.compte-bloc, .ios-groupe');
    groupe.querySelector('[role="alert"]')?.remove();
    bouton.disabled = true; // raison-78: deconnexion-en-cours
    try {
      const erreur = await ctx.verrouiller();
      if (erreur && bouton.isConnected) { retour.textContent = erreur; groupe.append(retour); }
    } catch {
      if (bouton.isConnected) { retour.textContent = 'Déconnexion impossible. Réessayez.'; groupe.append(retour); }
    } finally { bouton.disabled = false; }
  }
  function liste() {
    const q = recherche.trim();
    const valeurs = valeursCategories(ctx.modele(), ctx.conteneursConnus().length, document.body.classList.contains('sombre'));
    const visibles = (q ? indexe : SECTIONS).filter((s) => (!sectionPrivee(s.id) || sectionsPriveesVisibles()) && correspondRecherche(q, s.titre, s.sous, MOTS[s.id], valeurs[s.id]));
    const groupes = [2, 3, 4, 5, 6].map((g) => {
      const lignes = visibles.filter((s) => s.groupe === g).map((s) =>
        ligne({ pict: s.pict, couleur: s.couleur, titre: s.titre, sousTitre: s.sous,
          chevron: true, destination: s.id,
          choisie: s.id === courante || (!q && s.id === sectionCourante()), onclick: () => aller(s.id) }));
      return lignes.length ? groupe(null, lignes) : null;
    });
    // Interrupteur d'affichage des pages privées : en tête de la liste (il sert tous les jours), pas caché dans « Code et sécurité ».
    if (!q || correspondRecherche(q, 'Pages privées')) groupes.unshift(groupe(null, [ligne({ pict: 'oeil', couleur: 'bleu', titre: 'Pages privées',
      controle: interrupteur(ctx.privees(), (v) => { ctx.setPrivees(v); if (sectionPrivee(courante)) afficher(); else majListe(); racine.querySelector('#ios-groupes input')?.focus(); }) })]));
    return groupes.some(Boolean) ? groupes : [el('p', { classe: 'ios-pied', role: 'status', texte: 'Aucun réglage correspondant.' })];
  }
  const etroit = () => racine.clientWidth <= 720 || innerWidth <= 720;
  function aller(id) {
    if (attenteConteneur || sectionPrivee(id) && !sectionsPriveesVisibles()) return;
    if (courante === 'reseau' && id !== 'reseau') resetReseau();
    if (id === 'texte') retourTexte = courante === 'apparence' ? 'apparence' : PARENTS.texte;
    if (id === 'notifications') { infosSupervision = null; numeroChargementSupervision += 1; chargementSupervision = null; }
    if (id === 'informations') informations = null;
    if (id !== 'activite') appareilActivite = null;
    if (id === 'conteneurs') diagnostic = null;
    if (id === 'conteneurs') etatsDocker = null;
    revenirAppDepuisNotification = null;
    focusNotificationsApp = false;
    courante = id; notificationCourante = notificationParente = null; appCourante = null; conteneurOuvert = null; detailOuvert = true; animerDetail = true; afficher();
    racine.querySelector('.ios-titre-barre, .informations-titre-barre')?.focus({ preventScroll: true });
  }
  function retour() {
    if (attenteConteneur) return;
    if (courante === 'reseau' && reseau.appareil) {
      const id = reseau.appareil;
      reseau.appareil = null;
      afficherSousPage();
      racine.querySelector(`[data-appareil-reseau="${CSS.escape(id)}"]`)?.focus();
      return;
    }
    if (courante === 'notifications' && notificationParente) {
      const id = notificationCourante;
      notificationCourante = notificationParente;
      notificationParente = null; animerDetail = true; afficher();
      racine.querySelector(`[data-destination="notif-${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (courante === 'notifications' && revenirAppDepuisNotification) {
      appCourante = revenirAppDepuisNotification;
      revenirAppDepuisNotification = notificationCourante = null;
      courante = 'apps';
      focusNotificationsApp = true;
      afficherSousPage();
      return;
    }
    if (courante === 'notifications' && notificationCourante) {
      const id = notificationCourante;
      notificationCourante = null; animerDetail = true; afficher();
      racine.querySelector(`[data-destination="notif-${id}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (courante === 'apps' && appCourante) {
      const id = appCourante;
      appCourante = null; afficherSousPage();
      racine.querySelector(`[data-destination="app-${CSS.escape(id)}"]`)?.focus();
      return;
    }
    if (courante === 'conteneurs' && conteneurOuvert) { retourConteneur(); return; }
    if (courante === 'activite' && appareilActivite) { appareilActivite = null; animerDetail = true; afficher(); return; }
    const parent = parentCourant();
    if (parent) {
      const enfant = courante;
      aller(parent);
      racine.querySelector(`.ios-detail-contenu [data-destination="${enfant}"]`)?.focus({ preventScroll: true });
    } else {
      detailOuvert = false; afficher();
      racine.querySelector(`#ios-groupes [data-destination="${courante}"]`)?.focus({ preventScroll: true });
    }
  }
  function afficher() {
    if (!ouverte) return;
    if (sectionPrivee(courante) && !sectionsPriveesVisibles()) {
      resetReseau();
      courante = 'general';
      detailOuvert = false;
    }
    const avant = animerDetail ? 0 : racine.querySelector('.ios-detail-contenu')?.scrollTop ?? 0;
    const champ = el('input', { type: 'search', classe: 'ios-recherche', placeholder: 'Recherche', 'aria-label': 'Recherche', 'aria-keyshortcuts': '/', value: recherche });
    champ.addEventListener('input', () => { recherche = champ.value; majListe(); });
    champ.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown') return;
      e.preventDefault(); racine.querySelector('#ios-groupes button, #ios-groupes input')?.focus();
    });
    const colonneListe = el('nav', { classe: 'ios-liste-col', 'aria-label': 'Catégories des réglages' },
      el('div', { classe: 'ios-navigation-haut' }, el('div', { classe: 'ios-statut' }, el('b', { texte: 'Réglages Iportail' })),
        el('label', { classe: 'ios-recherche-cadre' }, pictogramme('loupe', 'rien'), champ)),
      carteCompte({ connecte: true, nom: ctx.nomAdministrateur, action: e => deconnecter(e.currentTarget) }),
      el('div', { classe: 'ios-liste-groupes', id: 'ios-groupes' }, liste()));
    if (courante === 'mentions' || courante === 'credits') {
      if (informationsLegales?.page !== courante) {
        informationsLegales = { page: courante, panneau: contenuInformations(courante, { retour, parent: TITRES.informations }) };
      }
      const panneau = informationsLegales.panneau;
      const focus = panneau.contains(document.activeElement) ? document.activeElement : null;
      surface.replaceChildren(el('div', { classe: 'ios-fenetre detail' }, colonneListe,
        el('div', { classe: 'ios-detail-col ios-detail-informations' }, panneau)));
      animerOuverture = animerDetail = false;
      focus?.focus({ preventScroll: true });
      return;
    }
    informationsLegales = null;
    const titre = titreCourant();
    const contenu = el('div', { classe: 'ios-detail-contenu' + (animerDetail ? ' pousse' : '') }, ...detailAvecHero(courante));
    if (courante === 'reseau' && !reseau.appareil) contenu.classList.add('ios-detail-reseau');
    const sous = Boolean(courante === 'reseau' && reseau.appareil || PARENTS[courante] || courante === 'notifications' && notificationCourante || courante === 'apps' && appCourante || courante === 'conteneurs' && conteneurOuvert || courante === 'activite' && appareilActivite);
    const parent = notificationParente ? titreNotification(notificationParente, infosSupervision)
      : revenirAppDepuisNotification ? ctx.modele().apps[revenirAppDepuisNotification]?.label || 'Apps'
      : TITRES[parentCourant()] || (sous ? TITRES[courante] : 'Réglages');
    const champDetail = contenu.querySelector('.ios-recherche-detail');
    if (champDetail) contenu.prepend(champDetail);
    const barre = el('header', { classe: 'ios-barre' },
      el('button', { type: 'button', classe: 'ios-retour' + (sous ? ' sous' : ''), 'aria-label': `Retour à ${parent}`, title: `Retour à ${parent}`, onclick: retour }),
      el('h2', { classe: 'ios-titre-barre', tabindex: '-1', texte: titre }));
    const reagir = () => barre.classList.toggle('compacte', contenu.scrollTop > 12);
    contenu.addEventListener('scroll', reagir, { passive: true });
    const entre = animerOuverture; animerOuverture = false; animerDetail = false;
    surface.replaceChildren(el('div', { classe: 'ios-fenetre' + (detailOuvert ? ' detail' : '') + (entre ? ' entre' : '') },
      colonneListe, el('div', { classe: 'ios-detail-col' }, barre, contenu)));
    contenu.scrollTop = avant;
    reagir();
  }
  function majListe() {
    const z = racine.querySelector('#ios-groupes');
    if (z) z.replaceChildren(...liste().filter(Boolean));
  }
  racine.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey ||
        e.target.closest('input, select, textarea, [contenteditable], .ios-feuille-acces')) return;
    e.preventDefault();
    if (etroit() && detailOuvert) { detailOuvert = false; afficher(); }
    racine.querySelector('.ios-navigation-haut input')?.focus();
  });

  async function enregistrerFermeture() {
    if (attenteConteneur && await attenteConteneur) return false;
    if (!ctx.modifie()) return true;
    const rep = await ctx.enregistrer();
    if (rep.ok) return true;
    racine.querySelector('.ios-detail-contenu')?.prepend(el('p', { classe: 'ios-pied rouge', role: 'alert', texte: rep.message }));
    return false;
  }

  let fermetureEnCours = false;                                // double clic sur la croix, Échap répété : une seule fermeture et un seul enregistrement
  async function fermer(enregistrer, options = {}) {
    if (!ouverte || fermetureEnCours) return;
    fermetureEnCours = true;
    try { await fermerInterne(enregistrer, options); } finally { fermetureEnCours = false; }
  }
  async function fermerInterne(enregistrer, { immediat = false, silencieux = false } = {}) {
    if (enregistrer && !(await enregistrerFermeture())) return;
    fondFerme = silencieux;
    if (!immediat) await animerFermeture(racine, document.querySelector('#dock [data-systeme="reglages"]'));
    if (racine.open) racine.close();
  }
  return {
    ouvrir(section, sousPage = null) {
      const depuisReduction = section == null && Boolean(rubriqueReduite);
      section ??= rubriqueReduite ?? 'general';
      const sourceReduite = depuisReduction ? notificationReduite : null;
      rubriqueReduite = notificationReduite = undefined;
      // Conserve l'entrée historique de l'éditeur pour les anciens liens de navigation.
      if (section === 'lisibilite') section = 'accessibilite';
      // Un raccourci peut survivre à la suppression de sa page. Les pages légales ont leur propre rendu.
      if (!Object.hasOwn(detail, section) && section !== 'mentions' && section !== 'credits') section = 'general';
      if (section === 'notifications') { infosSupervision = null; numeroChargementSupervision += 1; chargementSupervision = null; }
      if (!commandes) commandes = equiperFenetre(racine, null, {
        id: 'reglages', titre: 'Réglages', systeme: 'reglages', privee: true, conserver: false,
        ouvrir: false,
        rappel: () => document.querySelector('#dock [data-systeme="reglages"]')?.click(),
        async avantFermer(minimiser) {
          if (!(await enregistrerFermeture())) return false;
          rubriqueReduite = minimiser ? courante : undefined;
          notificationReduite = minimiser ? notificationCourante : undefined;
          return true;
        },
      });
      informations = informationsLegales = null;
      diagnostic = etatsDocker = null;
      revenirAppDepuisNotification = notificationParente = null;
      focusNotificationsApp = false;
      retourTexte = PARENTS.texte;
      courante = section;
      // Les sous-pages dynamiques restent accessibles par la navigation interne ou la reprise d’une fenêtre réduite.
      notificationCourante = sourceReduite ?? (section === 'notifications' && titreNotification(sousPage, null) ? sousPage : null);
      appCourante = null; conteneurOuvert = null; detailOuvert = section !== 'general'; recherche = ''; ouverte = true;
      fondFerme = false; animerOuverture = true; afficher();
      if (!racine.open) commandes.montrer();
      racine.querySelector(etroit() && !detailOuvert ? '.ios-navigation-haut input' : '.ios-titre-barre, .informations-titre-barre')?.focus({ preventScroll: true });
    },
    fermer, rafraichir: afficher, estOuverte: () => ouverte,
    detruire() { resetReseau(); ouverte = false; if (racine.open) racine.close(); racine.remove(); },
  };
}
