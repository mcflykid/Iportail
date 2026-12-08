import { choixRythmeWidgets } from '/app/rafraichissement.js';
import { LIMITE_ARCHIVE_COFFRE } from '/app/coffre-limites.js';
import { estCompact } from '/app/seuils.js';
import { dateRelative, journalConnexions, ORIGINES } from './journal-connexions.js';
import { PALIERS_ZOOM, appliquerZoomEcran, controleTailleTexte, memoriserAccessibilite, optionAccessibilite, raccourcisTouche, zoomEcran } from '/app/accessibilite.js';
import { peindreApercuFond } from '/app/affichage.js';
import { definirRegion, exemple as exempleRegion, LOCALES_FORMAT } from '/app/region.js';
import { coordonneesMeteo, sombreMaintenant } from '/app/heure-apparence.js';
import { animerFermeture, choisirOuvertureApps, equiperFenetre, lireOuvertureApps, OUVERTURES_APPS } from '/app/fenetres.js';
// Fenêtre « Réglages » façon iPadOS : liste à gauche (titre, recherche, groupes, icônes colorées), détail à droite.
// Sur petit écran (iPhone) : pile de navigation avec bouton retour. Elle pilote le même modèle que l'éditeur.
import { el, GUIDE_LECTURE_DOCKER, svg } from '/app/dom.js';
import { api, lireCsrf, setCsrf } from '/app/connexion.js';
import { moduleDisponible } from '/app/modules-apps.js';
import { cheminIconeSysteme, imageIconeApp } from '/app/icones-apps.js';
import { contenuInformations } from '/app/informations.js';
import { carteCompte } from '/app/reglages-visiteur.js';
import { correspondRecherche, emplacementApp, groupesAlphabetiques, valeursCategories } from './reglages-modele.js';
import { groupe, interrupteur, menuChoix, rangee, segmente } from './composants-ios.js';
import { reglagesEcheances } from './echeances-reglages.js';
import { reglagesNotifications, titreNotification } from './notifications-reglages.js';
import { ouvrirHistoriqueDepuisReglages } from './navigation-notifications.js';
import { serviceSansDocker } from '/app/services-modele.js';
import { creerCatalogue, PREFIXE_FICHE, filtrerCatalogue } from './catalogue-apps.js';

const PARENTS = { motdepasse: 'securite', coffre: 'securite', sessions: 'securite', credits: 'general', mentions: 'general', echeances: 'securite', airvpn: 'securite', pages: 'accueil' };
const TITRES = { general: 'Général', accessibilite: 'Accessibilité', apparence: 'Apparence',
  accueil: 'Écran d’accueil et Dock', multitache: 'Multitâche et fenêtres', recherche: 'Recherche',
  journal: 'Journal', notifications: 'Notifications', activite: 'Activité', securite: 'Compte et sécurité', apps: 'Apps',
  conteneurs: 'Conteneurs', pages: 'Pages',
  langue: 'Langue et région', reinitialisation: 'Réinitialiser',
  verre: 'Verre', programmation: 'Options d’apparence automatique', informations: 'Informations', credits: 'Crédits', mentions: 'Mentions légales', animation: 'Animation',
  texte: 'Affichage et taille du texte', echeances: 'Accès et échéances', airvpn: 'AirVPN', motdepasse: 'Mot de passe', coffre: 'Coffre et transfert', sessions: 'Sessions actives' };
// Les anciennes sous-pages ouvrent leur rubrique depuis les liens directs.
const ANCIENNES_PAGES = { informations: 'general', langue: 'general', reinitialisation: 'general', lisibilite: 'accessibilite', texte: 'accessibilite', animation: 'accessibilite', verre: 'apparence', programmation: 'apparence', dock: 'accueil' };
const navigationPrincipale = (id) => PARENTS[id] ? navigationPrincipale(PARENTS[id]) : id;
const MOTS = { general: 'langue région date fuseau réinitialiser', accueil: 'icônes activités lecture Plex taille survol masquer bibliothèque widgets pastilles',
  accessibilite: 'contraste transparence étiquettes I/O taille texte police gras zoom animation mouvement réduire', informations: 'version conteneurs stockage',
  credits: 'licence polices photos DejaVu', mentions: 'confidentialité conditions cookies', multitache: 'fenêtres plein écran double clic',
  recherche: 'Spotlight suggestions recherches récentes',
  journal: 'connexions tentatives visites refus limitations sessions ip navigateur matériel localisation historique', notifications: 'Discord alerte supervision', apparence: 'clair sombre automatique programme horaires soleil verre flou icônes style teinte',
  echeances: 'renouvellement certificat jeton domaine accès', securite: 'compte mot de passe code connexion double authentification codes secours pages privées administrateur se déconnecter session coffre airvpn vpn',
  motdepasse: 'changer demander code accès', sessions: 'appareils navigateurs connectés révoquer déconnecter autres', coffre: 'export import sauvegarde phrase archive restaurer transfert' };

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
  const fond = classe === 'ios-verre-apercu'
    ? el('div', { classe: 'ios-apercu-refraction' }, couche)
    : couche;
  return el('div', { classe: 'ios-echantillon ' + classe, 'aria-hidden': 'true' }, fond, premierPlan);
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
  liste: ['M9 6h11M9 12h11M9 18h11', 'M4 6h.01M4 12h.01M4 18h.01'],
};
const pictogramme = (nom, couleur) => el('span', { classe: 'ios-pict', style: null, 'data-c': couleur },
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, TRACES[nom].map((d) => svg('path', { d }))));

let rubriqueReduite, notificationReduite;

export function creerFenetre(ctx) {
  let ouverte = false, courante = 'accueil', recherche = '', detailOuvert = false;
  let notificationCourante = null, notificationParente = null;
  const sectionPrivee = id => id === 'journal' || id === 'airvpn';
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
    racine.querySelector('.ios-feuille-actions[open]')?.close();
    surface.replaceChildren();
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
    ['notifications', 'cloche', 'rouge', 3],
    // Compte et sécurité s’ouvre par la carte Administrateur (comme le compte en tête de Réglages Système) :
    // groupe 1, montré seulement dans les résultats de recherche.
    ['securite', 'cadenas', 'rouge', 1], ['journal', 'liste', 'bleu', 4], ['apps', 'grille', 'violet', 5], ['conteneurs', 'dock', 'bleu', 5],
  ].map(([id, pict, couleur, groupe]) => ({ id, titre: TITRES[id], pict, couleur, groupe }));
  let appCourante = null;                       // sous-page « Apps » : null (liste), l'identifiant d'une app ou « module:<id> » (fiche du catalogue)
  let retourCatalogue = null;
  let retourFiche = null;                       // fiche du catalogue d'où l'on a ouvert les raccourcis d'une app

  // ---------- briques de l'interface ----------
  function ligne({ pict, couleur, image, ...options }) {
    const icone = options.icone ?? (image ? el('img', { classe: 'ios-pict photo', src: image, alt: '' }) : pict ? pictogramme(pict, couleur) : null);
    return rangee({ ...options, icone });
  }
  const champLigne = (libelle, entree) => el('label', { classe: 'ios-ligne champ' }, el('span', { classe: 'ios-titre', texte: libelle }), entree);
  // Catalogue d'apps : l'état vient du serveur ; après chaque opération, la liste des modules actifs est rediffusée au portail.
  const catalogue = creerCatalogue({ ligne, groupe, modele: () => ctx.modele(),
    rafraichir: () => {
      const depuisFiche = racine.querySelector('.cat-hero');
      const focus = depuisFiche && (racine.contains(document.activeElement) || document.activeElement === document.body);
      afficher();
      if (focus) (racine.querySelector('.cat-hero .cat-bouton') ?? racine.querySelector('.cat-statut'))?.focus({ preventScroll: true });
    },
    ouvrirPlacement: (id) => { retourFiche = id; appCourante = id; afficherSousPage(); },
    fermerReglages: () => fermer(false),
    changerModules: (liste) => ctx.modulesActifs?.(liste) });


  // Grande carte d'en-tête en haut de chaque page principale (icône, titre, description), comme dans Réglages d'iPadOS.
  const DESCRIPTIONS = {
    general: 'Portail, langue et région, réinitialisation.',
    accessibilite: 'Taille et graisse du texte, contraste, transparence, zoom et mouvement.',
    activite: 'Durées d’activité et derniers changements de vos appareils.',
    apparence: 'Clair, sombre ou automatique, verre et style des icônes.',
    accueil: 'Pages, nouvelles apps, widgets, pastilles et Dock.',
    multitache: 'Ouverture des apps et comportement des fenêtres.',
    recherche: 'Suggestions et sources de la recherche du portail.',
    securite: 'Mot de passe, double authentification, session et coffre.',
  };
  // Panneaux faits de listes groupées : les groupes se répartissent en colonnes quand la place le permet (voir le CSS).
  const EN_COLONNES = new Set(['general', 'accessibilite', 'apparence', 'accueil', 'multitache', 'recherche', 'securite',
    'motdepasse']);
  // Pastilles d’origine d’un réglage : enregistré dans ce navigateur, ou imposé par le serveur (raison en infobulle).
  // Une seule source pour la raison : un texte masqué à l’écran, lu avec la pastille. Pas de title natif (ni clavier, ni toucher,
  // illisible aux bords) ; la raison visible est dans la note du groupe concerné.
  const pastille = (texte, type, raison) => el('span', { classe: 'ios-pastille ' + type },
    texte, el('span', { classe: 'ios-visuellement-cache', texte: ' : ' + raison }));
  const pastilleAppareil = () => pastille('Cet appareil', 'appareil', 'Enregistré dans ce navigateur seulement');
  const pastilleGeree = (raison) => pastille('Géré par le serveur', 'geree', raison);
  function avecPastille(bloc, p) {
    bloc.querySelector('.ios-titre-groupe')?.append(' ', p);
    return bloc;
  }
  function detailAvecHero(id) {
    const section = SECTIONS.find((s) => s.id === id);
    const sousPage = PARENTS[id] || (id === 'notifications' && notificationCourante) || (id === 'apps' && appCourante) || (id === 'conteneurs' && conteneurOuvert) || (id === 'activite' && appareilActivite);
    const hero = section && DESCRIPTIONS[id] && !sousPage
      ? [el('section', { classe: 'ios-hero' }, pictogramme(section.pict, section.couleur), el('h3', { texte: section.titre }), el('p', { texte: DESCRIPTIONS[id] }))] : [];
    return [...hero, ...detail[id]()];
  }
  // Contenu d’un panneau. Pour les panneaux en colonnes, les groupes vont dans une enveloppe de hauteur automatique :
  // le contenu qui défile reste vertical (un conteneur multicolonne de hauteur fixe créerait des colonnes de
  // débordement vers la droite). L’en-tête reste au-dessus.
  function blocsDetail(id) {
    const blocs = detailAvecHero(id);
    if (!EN_COLONNES.has(id)) return blocs;
    const hero = blocs[0]?.classList?.contains('ios-hero') ? [blocs.shift()] : [];
    return [...hero, el('div', { classe: 'ios-colonnes' }, ...blocs)];
  }
  // Groupes de Général. Portail, inventaire et stockage arrivent après coup (lireInformations redessine Général).
  function groupesInformations() {
    const groupes = groupesPortail();
    groupes.forEach((g) => { g.dataset.groupe = 'informations'; });
    return groupes;
  }
  function groupesPortail() {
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
    if (!d) return [groupe('Portail', [ligne({ titre: rep.erreur ? 'Informations indisponibles' : 'Chargement…' })]), mentions];
    const nombre = (n) => n ?? '?';
    // L’inventaire tient en une ligne : nombres et libellés lisibles d’un coup d’œil.
    const inventaireDocker = d.etatConteneurs === 'non_configure' ? 'Docker non raccordé'
      : d.etatConteneurs === 'indisponible' ? 'Inventaire Docker indisponible'
        : d.conteneurs === 0 ? 'aucun conteneur détecté'
          : `${d.conteneurs} conteneur${d.conteneurs > 1 ? 's' : ''} détecté${d.conteneurs > 1 ? 's' : ''}`;
    const inventaire = `${nombre(d.pages)} pages, dont ${ctx.modele().pages.filter((p) => p.prive).length} privées ; ${nombre(d.apps)} apps ; `
      + `${nombre(d.widgets)} widgets ; ${inventaireDocker}`;
    return [
      // Valeurs liées réunies sur une ligne (révision sous la date, disponible sous l’utilisé) : Général tient sans défiler.
      groupe('Portail', [champ('Nom', d.nom), champ('Version', `${d.version ?? 'Indisponible'} · ${d.canalVersion ?? 'Version de construction inconnue'}`),
        ligne({ titre: 'Dernier enregistrement', sousTitre: `Révision de la disposition : ${ctx.modele().rev ?? '?'}`, valeur: date }),
        ligne({ titre: 'Inventaire', sousTitre: inventaire }),
        ligne({ titre: 'Utilisé par le dossier', sousTitre: `Disponible sur le volume : ${octets(d.stockage?.disponible) ?? 'Indisponible'}`,
          valeur: octets(d.stockage?.utilise) ?? 'Indisponible' })]),
      mentions,
    ];
  }
  // Comme « Langue et région » d’iPadOS : format de l’heure, premier jour de la semaine, unités, et un exemple qui suit les choix.
  function groupeLangue() {
    const r = ctx.modele().reglages;
    const g = r.region ??= { heures: '24', semaine: 'lundi', unites: 'metrique' };
    const change = (cle, valeur) => { g[cle] = valeur; definirRegion(r); modifier(); afficher(); };
    const ex = exempleRegion(g);
    const semaine = menuChoix('Premier jour de la semaine', [['lundi', 'Lundi'], ['samedi', 'Samedi'], ['dimanche', 'Dimanche']]
      .map(([id, nom]) => ({ id, nom })), g.semaine, (v) => change('semaine', v));
    const unites = menuChoix('Température', [{ id: 'metrique', nom: 'Celsius (°C)' }, { id: 'imperial', nom: 'Fahrenheit (°F)' }],
      g.unites, (v) => change('unites', v));
    const langue = menuChoix('Langue des formats', Object.entries({ auto: 'Automatique', ...LOCALES_FORMAT }).map(([id, nom]) => ({ id, nom })),
      g.locale ?? 'fr-FR', (v) => change('locale', v));
    const fuseaux = [...new Set(['UTC', 'Europe/Paris', ...Intl.supportedValuesOf('timeZone')])];
    const fuseau = menuChoix('Fuseau horaire', [{ id: 'auto', nom: 'Automatique (appareil)' },
      ...fuseaux.map((id) => ({ id, nom: id.replaceAll('_', ' ') }))],
      g.fuseau ?? 'Europe/Paris', (v) => change('fuseau', v), { recherche: 'Rechercher un fuseau horaire' });
    return groupe('Langue et région', [ligne({ titre: 'Langue des formats', controle: langue.bouton }), ligne({ titre: 'Fuseau horaire', controle: fuseau.bouton }),
      champLigne('Format 24 h', interrupteur(g.heures !== '12', (v) => change('heures', v ? '24' : '12'))),
      ligne({ titre: 'Premier jour de la semaine', controle: semaine.bouton }), ligne({ titre: 'Température', controle: unites.bouton })],
    `Exemple : ${ex.heure}, ${ex.date}, ${ex.nombre}, ${ex.temperature}. Le calendrier et la météo suivent ces choix.`);
  }
  function groupeReinitialiser() {
    const alerte = el('p', { role: 'status', classe: 'ios-pied' });
    const reinitialiser = () => {
      if (!confirm('Réinitialiser les pages publiques ? Les dossiers et piles en seront retirés. Les pages privées et la sécurité sont conservées.')) return;
      alerte.textContent = ctx.reinitialiser() || 'Pages publiques réorganisées. Enregistrez pour confirmer les changements.';
    };
    return groupe('Réinitialiser', [ligne({ titre: 'Réinitialiser la disposition publique', rouge: true, onclick: reinitialiser })], alerte);
  }
  const lienPage = (titre, id, valeur, pict, couleur) =>
    ligne({ titre, valeur, pict, couleur, chevron: true, destination: id, onclick: () => aller(id) });
  function afficherSousPage() {
    animerDetail = true;
    afficher();
    racine.querySelector('.ios-titre-barre')?.focus({ preventScroll: true });
  }

  function confirmerAction({ titre, description, libelle, action, rouge = false, source = document.activeElement }) {
    if (racine.querySelector('dialog[open]')) return;
    const cle = rouge ? 'ios-retrait' : 'ios-ajout';
    const valeur = rouge ? 'retirer' : 'confirmer';
    const entete = el('h1', { id: cle + '-titre', texte: titre });
    const feuille = el('dialog', { classe: 'ios-feuille-actions', 'aria-labelledby': entete.id, 'aria-describedby': cle + '-description' }, entete,
      el('p', { id: cle + '-description', texte: description }),
      el('form', { method: 'dialog' },
        el('button', { type: 'submit', value: valeur, classe: rouge ? 'rouge' : null, texte: libelle }),
        el('button', { type: 'submit', value: 'annuler', autofocus: true, texte: 'Annuler' })));
    racine.append(feuille);
    source?.focus({ preventScroll: true });
    feuille.addEventListener('close', () => {
      const confirme = feuille.returnValue === valeur;
      feuille.remove();
      if (source?.isConnected && racine.open) source.focus({ preventScroll: true });
      if (confirme && racine.open) action();
    }, { once: true });
    feuille.showModal();
  }

  function confirmerRetrait(nom, description, retirer) {
    confirmerAction({ titre: `Retirer « ${nom} » de l’écran ?`, description, libelle: 'Retirer de l’écran', action: retirer, rouge: true });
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
        ...(champ.id === 'certificat' ? { pattern: '(?:[A-Fa-f0-9]{64}|(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2})', name: champ.id } : {}),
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
    const aide = champ.aide ? el('p', { classe: 'ios-pied', id: titre.id + '-aide', texte: champ.aide }) : null;
    if (aide) saisie.setAttribute('aria-describedby', aide.id);
    const commandes = el('fieldset', { classe: 'ios-acces-commandes' }, aide, saisie, blocCles, mdpAdmin, erreur,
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
      const appareilSuivi = champ => service === 'airvpn' && champ.id === 'appareil';
      const visibles = champs.filter(champ => !appareilSuivi(champ) &&
        (champ.secret ? champ.revelable !== false && champ.etat !== 'absent' : champ.valeur));
      const texte = (champ) => {
        if (appareilSuivi(champ)) return champ.valeur;
        if (champ.secret) return champ.etat !== 'absent' ? (reveler ? cles[champ.id] ?? '(fichier secret du serveur)' : '••••••••') : null;
        return champ.valeur ? (reveler ? champ.choix?.find(([id]) => id === champ.valeur)?.[1] ?? champ.valeur : '••••••••') : null;
      };
      const boutons = champs.map((champ) => ligne({
        titre: champ.libelle, valeur: appareilSuivi(champ) && champ.etat === 'absent' ? 'Par défaut' : ETATS_ACCES[champ.etat], sousTitre: texte(champ),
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
      const test = champs.length && service !== 'airvpn' && service !== 'cloudflared'
        ? groupe(null, [ligne({ titre: 'Tester la connexion', onclick: () => void tester() })], resultatTest) : null;
      zone.replaceChildren(...(champs.length ? [groupe('Accès à l’API', boutons, 'Ces accès sont enregistrés dans le coffre du serveur. Modifier ou effacer une clé demande le mot de passe administrateur.'), ...(test ? [test] : [])] : []), droits);
      if (test && focus && !champs.find(c => c.id === focus)?.cablage) void tester();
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
      } else if (w.type === 'prive-appareil' || w.type === 'prive-conteneur') {
        const source = c.appareil || c.machine || c.service;
        const suivi = w.type === 'prive-appareil' && c.variante && ['synology', 'freebox'].includes(source) ? 'serveur-' + source : source === 'netgear' ? 'appareil-netgear' : 'service-' + source;
        appareils.push({ id, w, nom: w.label, source, suivi });
      } else if (w.type === 'prive-catalogue') {
        services.push({ id, w, nom: w.label, source: c.service, suivi: 'service-' + c.service, suiviDocker: c.conteneur });
      }
    }
    const tries = (entrees) => entrees.toSorted((a, b) => a.w.label.localeCompare(b.w.label, 'fr', { numeric: true }));
    // Un appareil n'apparaît qu'une fois (signalé le 26/11/2026 : « 2 fois la Freebox », un widget Débits et un widget Freebox) :
    // on garde de préférence un widget posé sur une page, puis le premier rencontré. Ses accès sont les mêmes.
    const places = new Set(m.pages.flatMap((p) => p.elements.filter((e) => e.type === 'widget').map((e) => e.id)));
    const parSource = new Map();
    for (const a of appareils) {
      const deja = parSource.get(a.source);
      if (!deja || (!places.has(deja.id) && places.has(a.id))) parSource.set(a.source, a);
    }
    return [['Conteneurs Docker', tries([...docker.values()])], ['Appareils et hôtes', tries([...parSource.values()])], ['Services du catalogue', tries(services)]];
  }

  function iconeService({ w, source, nom }) {
    const apps = ctx.modele().apps;
    const ressources = ctx.ressources().icones ?? [];
    const alias = { homeassistant: 'home-assistant', portail: 'portail', playstation: 'playstation', imprimante: 'hp' };
    const ids = [source, nom].filter(Boolean);
    const image = ids.map((id) => Object.hasOwn(apps, id) ? apps[id].icone : null).find(Boolean);
    const fichier = ids.map((id) => ressources.find((f) => f.slice(0, f.lastIndexOf('.')) === (alias[id] || id))).find(Boolean);
    const chemin = w.config.icone || image || (fichier ? '/assets/icons/' + fichier : null);
    return chemin ? imageIconeApp(chemin, { classe: 'ios-pict photo' }, { id: w.config.icone ? undefined : source || nom }) : null;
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

  function groupeDock(modele, r) {
    const dock = r.dock;
    const miniatures = modele.dock.map((id) => {
      if (id === 'appstore') return el('img', { src: cheminIconeSysteme(id, document.body.classList.contains('sombre')), alt: '' });
      const app = modele.apps[id];
      return app ? el('img', { src: app.icone, alt: '' }) : el('i', { texte: '⚙' });
    });
    const apercu = apercuFond(r, 'ios-apercu-dock', el('span', { classe: 'ios-echantillon-dock' }, miniatures));
    const tailles = [['petit', 'Petit'], ['moyen', 'Moyen'], ['grand', 'Grand']];
    const index = tailles.findIndex(([id]) => id === dock.taille);
    apercu.dataset.taille = dock.taille || 'moyen';
    const controle = curseur('Taille du Dock', 0, 2, index < 0 ? 1 : index, [dessinDock(5, 4), dessinDock(3, 11)], (v) => {
      apercu.dataset.taille = dock.taille = tailles[v][0];
      modifier();
    }, (v) => tailles[v][1]);
    return groupe('Dock', [
      el('div', { classe: 'ios-taille-dock' }, apercu, controle),
      bascule('Agrandir au survol', dock, 'agrandir', { defaut: true }),
      bascule('Masquer automatiquement', dock, 'masquer'),
      bascule('Afficher la bibliothèque dans le Dock', dock, 'bibliotheque', { defaut: true }),
      bascule('Afficher les apps récentes dans le Dock', dock, 'recentes'),
    ], 'Déplacez les icônes du Dock en mode modification. Réglages reste à droite.');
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
      ...(r.icones.style === 'teinte' ? [champLigne('Couleur de teinte', couleur), champLigne('Saturation', saturation)] : [])]);
  }
  function lireInformations() {
    if (!informations) {
      const attente = {};
      informations = attente;
      api('prive/informations').then((rep) => {
        if (informations !== attente) return;
        informations = rep.ok ? { donnees: rep.donnees } : { erreur: true };
        if (ouverte && courante === 'general') {
          // Seuls les groupes du portail sont remplacés : Langue et région et Réinitialiser restent intacts
          // (un menu ouvert ou un interrupteur en cours d’usage garde son focus, le message de réinitialisation reste).
          const anciens = [...racine.querySelectorAll('.ios-detail-contenu [data-groupe="informations"]')];
          if (!anciens.length) return;
          const active = document.activeElement;
          const destination = anciens.some((g) => g.contains(active)) && active.dataset.destination;
          anciens[0].replaceWith(...groupesInformations());
          anciens.slice(1).forEach((g) => g.remove());
          if (destination === 'mentions' || destination === 'credits') {
            racine.querySelector(`.ios-detail-contenu [data-destination="${destination}"]`)?.focus({ preventScroll: true });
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

  const detail = {
    journal: () => sectionsPriveesVisibles() ? [journalConnexions()] : [],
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
      const placement = segmente('Placement des nouvelles apps', [
        [false, 'Sur l’écran d’accueil'], [true, 'Bibliothèque seulement'],
      ], Boolean(accueil.bibliothequeSeulement), (v) => {
        if (v === Boolean(accueil.bibliothequeSeulement)) return;
        accueil.bibliothequeSeulement = v; modifier();
      }, { classe: 'ios-segments ios-placement-accueil', classeBouton: 'ios-segment', radios: true });
      const rythme = choixRythmeWidgets();
      const appareil = pastilleAppareil();
      appareil.id = 'ios-rythme-widgets-appareil';
      rythme.setAttribute('aria-describedby', appareil.id);
      return [
        groupe('Pages', [
          lienPage('Pages', 'pages', String(m.pages.length), 'pages', 'orange'),
          ligne({ pict: 'grille', couleur: 'bleu', titre: 'Modifier l’écran d’accueil',
            sousTitre: 'Déplacer, redimensionner, ajouter', chevron: true, onclick: ctx.modifierAccueil }),
          bascule('Afficher les noms des apps', r, 'etiquettes', { defaut: true }),
          bascule('Grandes icônes sans noms', r.icones, 'grandes'),
        ]),
        groupe('Nouvelles apps', [placement],
          'Les nouvelles apps apparaissent dans la bibliothèque. Choisissez si elles sont aussi placées sur la page d’accueil actuelle.'),
        groupe('Widgets et pastilles', [
          el('label', { classe: 'ios-ligne' },
            el('span', { classe: 'ios-titre' }, 'Rythme d’actualisation ', appareil), rythme),
          bascule('Pastilles sur les icônes', r.icones, 'pastilles', { defaut: true }),
          bascule('Pastilles dans la bibliothèque d’apps', r.icones, 'pastillesBibliotheque', { defaut: true }),
        ], 'Le rythme s’applique à ce navigateur. Les pastilles indiquent si les appareils du réseau répondent.'),
        groupeDock(m, r),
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
      return [avecPastille(groupe('Ouverture des apps', [choix], 'Ce choix est mémorisé dans ce navigateur.'), pastilleAppareil()),
        groupe('Fenêtres', [bascule('Double clic sur la barre de titre pour agrandir', m, 'doubleClic')])];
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
    // Général (refonte, étape 3b) : les anciennes pages Informations, Langue et région et Réinitialiser, sur un seul panneau.
    general() {
      return [...groupesInformations(), groupeLangue(), groupeReinitialiser()];
    },
    accessibilite() {
      const a = ctx.modele().reglages.accessibilite;
      // Vision (anciennement « Affichage et taille du texte ») : aperçu, taille et graisse du texte.
      const exemple = el('div', { classe: 'ios-apercu-texte' }, el('strong', { texte: 'Page d’accueil' }), el('p', { texte: 'Les titres et les libellés suivent la taille de texte choisie.' }));
      const maj = () => { exemple.style.setProperty('--texte-apercu', (a.tailleTexte ?? 100) / 100); exemple.classList.toggle('gras', a.gras); };
      maj();
      // Mouvement (anciennement « Animation ») : un aperçu montre l’effet du réglage.
      const point = el('span', { classe: 'ios-mouvement-pastille', 'aria-hidden': 'true' });
      const apercu = el('div', { classe: 'ios-mouvement-apercu' }, point,
        el('button', { type: 'button', texte: 'Jouer l’aperçu', onclick: () => {
          point.getAnimations().forEach((animation) => animation.cancel());
          if (optionAccessibilite(a, 'animations')) {
            point.animate([{ opacity: .15 }, { opacity: 1 }], { duration: 260 });
            return;
          }
          point.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(88px)' }, { transform: 'translateX(0)' }], { duration: 540 });
        } }));
      return [
        groupe('Vision', [exemple, controleTailleTexte(a.tailleTexte, (v) => { a.tailleTexte = v; maj(); modifier(); }),
          champLigne('Texte en gras', interrupteur(a.gras, (v) => { a.gras = v; maj(); modifier(); })),
          basculeAccessibilite('Réduire la transparence', a, 'transparenceReduite'),
          basculeAccessibilite('Contraste renforcé', a, 'contraste'),
          basculeAccessibilite('Étiquettes I/O', a, 'etiquettesIO')]),
        // Zoom de l’écran : réglage local à cet appareil (stocké dans le navigateur, jamais dans la disposition).
        groupe('Zoom de l’écran', PALIERS_ZOOM.map(([id, nom]) => ligne({ titre: nom, coche: zoomEcran() === id,
          onclick: () => { memoriserAccessibilite('zoomEcran', id); appliquerZoomEcran(); afficher(); } })),
        'Agrandit ou réduit tout le portail, sur cet appareil seulement.'),
        groupe('Mouvement', [apercu, basculeAccessibilite('Réduire les animations', a, 'animations')],
          'Réduit les transitions et le mouvement des icônes.'),
        // Raccourcis à une touche (WCAG 2.1.4) : réglage de cet appareil, clé commune avec l'app Notifications.
        avecPastille(groupe('Clavier', [champLigne('Raccourcis à une touche', interrupteur(raccourcisTouche(), (v) => {
          memoriserAccessibilite('raccourcisTouche', v); afficher();
        }))], 'N : notifications. C : Centre de contrôle. V : verrouiller.'),
        pastilleAppareil()),
      ];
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
      // Programme de l’apparence automatique (anciennement une sous-page) : en retrait sous « Automatique », comme Réglages Système.
      const programme = [['systeme', 'Système'], ['soleil', 'Sombre jusqu’au lever du soleil'], ['horaires', 'Programme personnalisé']]
        .map(([v, nom]) => ligne({ titre: nom, coche: horaire.mode === v, classe: 'retrait', destination: 'programme-' + v, onclick: () => {
          horaire.mode = v; modifier(); afficher();
          racine.querySelector(`[data-destination="programme-${v}"]`)?.focus({ preventScroll: true });
        } }));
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
        const ligneHeure = champLigne(label, input);
        ligneHeure.classList.add('retrait');
        return ligneHeure;
      };
      // Verre (anciennement une sous-page) : aperçu et curseur sur place.
      const verre = apercuFond(r, 'ios-verre-apercu', el('span', { texte: 'Serveur' }));
      const montrerVerre = (v) => verre.style.setProperty('--verre-apercu', v / 100);
      montrerVerre(r.intensiteVerre ?? 15);
      return [
        groupe('Apparence', [choix, champLigne('Automatique', auto),
          ...(automatique ? [...programme, ...(horaire.mode === 'horaires' ? [heure('debut', 'Sombre à'), heure('fin', 'Claire à')] : [])] : [])],
        'Le mode Automatique peut suivre l’appareil, le lever et le coucher du soleil ou vos horaires.',
        { nomChoix: 'Programme de l’apparence automatique' }),   // les options du programme forment leur propre radiogroup (#563)
        groupe('Verre', [verre, curseur('Intensité du verre', 0, 100, r.intensiteVerre ?? 15, ['◇', '◆'], (v) => {
          r.intensiteVerre = v; montrerVerre(v); modifier();
        })]),
        // Style des icônes : déplacé depuis Écran d’accueil, comme dans Réglages Système (décision du propriétaire).
        reglagesIcones(r),
      ];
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
      if (appCourante?.startsWith(PREFIXE_FICHE)) {
        const id = appCourante.slice(PREFIXE_FICHE.length);
        if (!catalogue.trouver(id) && catalogue.etat() === 'attente') void catalogue.charger().then(() => { if (appCourante === PREFIXE_FICHE + id) afficher(); });
        return catalogue.fiche(id, { racine, placee: Object.hasOwn(m.apps, id) });
      }
      if (appCourante && Object.hasOwn(m.apps, appCourante)) {
        const statut = el('p', { classe: 'ios-pied', role: 'status' });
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

      const zone = el('div', { classe: 'ios-apps-resultats' });
      const resultats = el('p', { classe: 'ios-visuellement-cache', role: 'status' });
      const ouvrirFiche = (cle, destination) => { retourCatalogue = destination; appCourante = cle; afficherSousPage(); };
      const champ = rechercheDetail('Rechercher dans les apps', rechercheApps, (valeur) => {
        rechercheApps = valeur;
        dessiner();
      }, zone);
      champ.querySelector('input').dataset.destination = 'recherche-catalogue';
      function dessiner() {
        const apps = catalogue.apps();
        const idsModules = new Set(apps.map((a) => a.id));
        const etat = catalogue.etat();
        const entrees = etat === 'ok'
          ? filtrerCatalogue(apps, { vue: 'installees', recherche: rechercheApps }).toSorted((a, b) => a.nom.localeCompare(b.nom, 'fr')) : [];
        const raccourcis = Object.entries(m.apps).filter(([id, a]) =>
          !idsModules.has(id) && !idsModules.has(a.systeme)
          && correspondRecherche(rechercheApps, a.label, emplacementApp(m, id, ctx.pageActuelle()).libelle));
        const total = entrees.length + raccourcis.length;
        const rechercheActive = Boolean(rechercheApps.trim());
        resultats.textContent = rechercheActive && etat === 'ok' ? `${total} résultat${total === 1 ? '' : 's'}` : '';
        const focusAvant = zone.contains(document.activeElement) ? document.activeElement.dataset.destination : null;
        const contenu = etat === 'ok'
          ? entrees.map((a) => catalogue.ligneApp(a, ouvrirFiche))
          : etat === 'erreur'
            ? [ligne({ titre: 'Catalogue indisponible', sousTitre: 'Réessayer', destination: 'actualiser-apps', onclick: charger })]
            : [el('p', { classe: 'ios-pied', role: 'status', texte: etat === 'session'
              ? 'Une session administrateur est nécessaire pour gérer les apps.'
              : 'Chargement des apps installées…' })];
        const groupes = [
          groupe('Apps installées', contenu.length ? contenu : [el('p', { classe: 'ios-pied',
            texte: rechercheActive && !total ? 'Aucun résultat.' : 'Aucune app installée correspondante.' })]),
          raccourcis.length ? groupe('Services et raccourcis',
            raccourcis.toSorted(([, a], [, b]) => a.label.localeCompare(b.label, 'fr')).map(([id, a]) =>
              ligne({ icone: a.icone ? imageIconeApp(a.icone, { classe: 'ios-pict photo' }, { id }) : null,
                pict: 'grille', couleur: 'gris', titre: a.label, sousTitre: emplacementApp(m, id, ctx.pageActuelle()).libelle,
                destination: 'app-' + id, chevron: true, onclick: () => ouvrirFiche(id, 'app-' + id) }))) : null];
        zone.replaceChildren(...groupes.filter(Boolean));
        if (focusAvant) (zone.querySelector(`[data-destination="${CSS.escape(focusAvant)}"]`)
          ?? champ.querySelector('input')).focus({ preventScroll: true });
      }
      async function charger() {
        const attente = catalogue.charger();
        dessiner();
        await attente;
        if (zone.isConnected) dessiner();
      }
      dessiner();
      if (catalogue.etat() === 'attente') void charger();
      const versAppStore = moduleDisponible('appstore') ? groupe(null, [ligne({ icone: catalogue.icone({ id: 'appstore', categorie: 'Utilitaires' }),
        titre: 'Ouvrir l’App Store', chevron: true, destination: 'ouvrir-appstore',
        onclick: async () => { await fermer(false); dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'appstore' } })); } })]) : null;
      return [el('div', { classe: 'ios-gestion-apps' },
        el('div', { classe: 'ios-apps-outils' }, champ, versAppStore, resultats), zone)];

    },
    conteneurs() {
      const m = ctx.modele();
      const statut = el('p', { classe: 'ios-pied', role: 'status' });
      const entree = conteneurOuvert && entreesConteneurs(m).flatMap(([, entrees]) => entrees).find(({ id }) => id === conteneurOuvert);
      if (entree) {
        const { nom, w, source, docker } = entree;
        const icone = iconeService(entree);
        const etat = indicateur(entree);
        chargerEtatsConteneurs([etat]);
        const entete = el('section', { classe: 'ios-hero ios-hero-conteneur', 'aria-label': 'État du service' },
          icone ?? pictogramme('dock', 'bleu'),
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
      let annonces = [], suggestionsDocker = [], erreurSuggestions = false, decouverte = [], ignores = 0;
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
      // Sans lecture de Docker (le serveur répond alors par la démonstration), dire l’étape manquante avec un lien vers le guide.
      const docker = el('div');
      (etatsDocker ??= api('prive/conteneurs')).then((r) => {
        if (!r.ok || r.donnees?.demo !== true || !docker.isConnected) return;
        docker.replaceChildren(groupe('Docker', [el('a', { classe: 'ios-ligne avec-icone lien-guide-docker', href: GUIDE_LECTURE_DOCKER, target: '_blank',
          rel: 'noopener noreferrer', 'aria-label': 'Lecture de Docker non configurée. Voir le guide (nouvel onglet)' },
        pictogramme('dock', 'gris'), el('span', { classe: 'ios-texte' },
          el('span', { classe: 'ios-titre', texte: 'Lecture de Docker non configurée' })),
        el('span', { classe: 'ios-valeur', texte: 'Voir le guide' }))],
        'La lecture passe par un conteneur séparé : Iportail ne reçoit jamais l’accès complet à Docker.'));
      });
      if (sectionsPriveesVisibles()) api('prive/appareils-detectes').then(r => {
        if (!r.ok || !materiels.isConnected) return;
        annonces = r.donnees.appareils || []; dessinerMateriels(rechercheConteneur);
      });
      async function chargerSuggestions(source) {
        const r = await api('prive/suggestions-docker');
        if (!zone.isConnected || !sectionsPriveesVisibles()) return;
        suggestionsDocker = r.ok && Array.isArray(r.donnees?.suggestions) ? r.donnees.suggestions : [];
        erreurSuggestions = !r.ok && r.statut !== 404 && r.statut !== 401;
        const actif = zone.contains(document.activeElement) ? document.activeElement.dataset.destination : null;
        dessiner(rechercheConteneur);
        if (actif) (zone.querySelector(`[data-destination="${CSS.escape(actif)}"]`)
          ?? (source && zone.querySelector('[data-destination^="suggestion-docker-"]')) ?? champ.querySelector('input')).focus();
      }

      // Découverte : conteneurs en marche sans widget, proposés par le serveur (qui exclut déjà ceux ignorés).
      async function chargerDecouverte(apres) {
        const r = await api('prive/decouverte-conteneurs');
        if (!zone.isConnected || !sectionsPriveesVisibles()) return;
        decouverte = r.ok && Array.isArray(r.donnees?.propositions) ? r.donnees.propositions : [];
        ignores = r.ok && Number.isSafeInteger(r.donnees?.refuses) ? r.donnees.refuses : 0;
        dessiner(rechercheConteneur);
        apres?.();
      }
      const actionDecouverte = (action, corps) => api('prive/decouverte-conteneurs/' + action, { method: 'POST', corps });
      async function ignorerConteneur(nom) {
        const rang = decouverte.findIndex((p) => p.nom === nom);
        const r = await actionDecouverte('refuser', { nom });
        statut.textContent = r.ok ? '« ' + nom + ' » ignoré. Il ne sera plus proposé.' : 'Impossible d’ignorer « ' + nom + ' ».';
        statut.classList.toggle('rouge', !r.ok);
        if (!r.ok) return;
        decouverte = decouverte.filter((p) => p.nom !== nom);
        ignores += 1;
        dessiner(rechercheConteneur);
        // Le bouton disparaît avec la ligne : le focus passe à la proposition suivante, ou au champ de recherche.
        const boutons = [...zone.querySelectorAll('[data-decouverte-ajouter]')];
        (boutons[Math.min(rang, boutons.length - 1)] ?? champ.querySelector('input')).focus({ preventScroll: true });
      }
      async function ajouterDecouvert(proposition, source) {
        const r = await actionDecouverte('accepter', { nom: proposition.nom });
        if (r.ok) return confirmerDocker({ id: proposition.nom, nom: proposition.nom }, source);
        statut.textContent = '« ' + proposition.nom + ' » n’est plus disponible.';
        statut.classList.add('rouge');
        void chargerDecouverte(() => champ.querySelector('input').focus({ preventScroll: true }));
      }

      function confirmerDocker(suggestion, source) {
        const { id, groupe, nom } = suggestion;
        confirmerAction({
          titre: `Ajouter « ${nom} » ?`, description: [groupe, groupe && id, 'Widget sur une page privée.'].filter(Boolean).join(' · '),
          libelle: 'Ajouter le widget', source, action() {
            if (!zone.isConnected || groupe && !sectionsPriveesVisibles()) return;
            const erreur = groupe ? ctx.ajouterConteneurSuggere(suggestion) : ctx.ajouterConteneurDetecte(id);
            statut.textContent = erreur || '« ' + nom + ' » ajouté sur une page privée.';
            statut.classList.toggle('rouge', Boolean(erreur));
            if (erreur) return;
            dessiner(rechercheConteneur);
            const widget = ctx.widgetDuConteneur(id)?.[0];
            const prochaine = widget && zone.querySelector(`[data-destination="conteneur-${CSS.escape(widget)}"]`);
            (prochaine || champ.querySelector('input')).focus({ preventScroll: true });
          },
        });
      }

      const dessiner = (valeur) => {
        rechercheConteneur = valeur;
        const pastilles = [];
        const groupes = entreesConteneurs(ctx.modele());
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
          return ligne({ icone: iconeService(item), pict: 'dock', couleur: 'bleu', titre: w.label, sousTitre: detail,
            controle: etat, chevron: true, destination: 'conteneur-' + id,
            onclick: () => { conteneurOuvert = id; afficherSousPage(); } });
        };
        const liste = vues.length ? listeAlphabetique(vues, (item) => item.w.label, rendreLigne) : null;
        resultats.textContent = `${pastilles.length} résultat${pastilles.length === 1 ? '' : 's'}`;
        // Détection (26/11/2026, premier morceau) : conteneurs qui tournent sur le serveur sans widget, proposés à l'ajout comme
        // les « Nouveaux appareils » d'iOS. Home Assistant reste exclu (pas de widget, décision du 25/11/2026).
        const suivis = new Set(Object.values(ctx.modele().widgets).filter((w) =>
          w.type === 'prive-conteneur' || w.type === 'prive-catalogue').map((w) => w.config?.conteneur));
        const prive = sectionsPriveesVisibles();
        const etiquetes = new Set(prive ? suggestionsDocker.map(({ id }) => id) : []);
        const suggestions = prive ? suggestionsDocker.filter(({ id, groupe, nom }) =>
          !suivis.has(id) && correspondRecherche(valeur, id, groupe, nom)) : [];
        const groupeSuggestions = suggestions.length ? groupe('Services suggérés', suggestions.map((suggestion) => ligne({
          titre: suggestion.nom, sousTitre: suggestion.groupe + ' · ' + suggestion.id, pict: 'dock', couleur: 'bleu',
          valeur: 'Examiner', chevron: true, destination: 'suggestion-docker-' + suggestion.id,
          onclick: ({ currentTarget }) => confirmerDocker(suggestion, currentTarget),
        }))) : prive && erreurSuggestions ? groupe('Services suggérés', [ligne({
          titre: 'Suggestions Docker indisponibles', valeur: 'Réessayer', destination: 'suggestion-docker-reessayer',
          onclick: ({ currentTarget }) => void chargerSuggestions(currentTarget),
        })]) : null;
        const detectes = prive ? decouverte.filter(({ nom }) => !etiquetes.has(nom) && !suivis.has(nom) && correspondRecherche(valeur, nom)) : [];
        const reafficher = prive && ignores ? [ligne({ pict: 'dock', couleur: 'gris', titre: 'Réafficher les conteneurs ignorés',
          valeur: String(ignores), destination: 'docker-reafficher', onclick: async () => {
            const r = await actionDecouverte('reinitialiser', {});
            statut.textContent = r.ok ? 'Les conteneurs ignorés sont de nouveau proposés.' : 'Impossible de réafficher les conteneurs ignorés.';
            statut.classList.toggle('rouge', !r.ok);
            if (r.ok) void chargerDecouverte(() => champ.querySelector('input').focus({ preventScroll: true }));
          } })] : [];
        // Noms et icônes viennent du serveur : texte brut seulement (nœuds texte), jamais de HTML.
        const groupeDetectes = detectes.length || reafficher.length ? groupe('Nouveaux conteneurs', [...detectes.map(({ nom, service }) => {
          const actions = el('span', { classe: 'ios-actions-ligne' },
            el('button', { type: 'button', classe: 'ios-action-ligne', 'data-decouverte-ajouter': nom, 'aria-label': 'Ajouter ' + nom + ' à l’accueil',
              texte: 'Ajouter', onclick: ({ currentTarget }) => void ajouterDecouvert({ nom }, currentTarget) }),
            el('button', { type: 'button', classe: 'ios-action-ligne discret', 'aria-label': 'Ignorer ' + nom,
              texte: 'Ignorer', onclick: () => void ignorerConteneur(nom) }));
          return ligne({ icone: iconeService({ w: { config: {} }, source: service, nom }), pict: 'dock', couleur: 'gris', titre: nom,
            sousTitre: 'Conteneur sans widget', controle: actions, destination: 'docker-detecte-' + nom });
        }), ...reafficher], detectes.length ? 'Ces conteneurs tournent sur le serveur mais n’ont pas encore de widget. Rien n’est ajouté sans votre accord.' : undefined) : null;
        zone.replaceChildren(...[
          liste || (!groupeSuggestions && !groupeDetectes ? el('p', { classe: 'ios-pied', texte: 'Aucun élément ne correspond.' }) : null),
          groupeSuggestions, groupeDetectes,
        ].filter(Boolean));
        dessinerMateriels(valeur);
        chargerEtatsConteneurs(pastilles);
      };
      const champ = rechercheDetail('Rechercher un conteneur', rechercheConteneur, dessiner, zone);
      dessiner(rechercheConteneur);
      if (sectionsPriveesVisibles()) { void chargerSuggestions(); void chargerDecouverte(); }
      return [docker, champ, resultats, materiels, zone, statut];
    },
    pages() { return [el('div', { classe: 'ios-bloc libre' }, ctx.contenuPages(() => afficher()))]; },
    echeances() { return [reglagesEcheances()]; },
    airvpn() { return sectionsPriveesVisibles() && moduleDisponible('airvpn') ? [accesDuService('airvpn')] : []; },
    // Compte et sécurité (retour du propriétaire, 0.2.34) : une page courte qui tient sur un écran ;
    // le mot de passe et le coffre ont leur sous-page, comme Compte Apple › Connexion et sécurité.
    securite() {
      const secours = el('span', { classe: 'ios-valeur', texte: '…' });
      api('journal-acces').then((r) => { secours.textContent = r.ok ? String(r.donnees.secoursRestants) : 'Indisponible'; });
      // Toujours visible (et donc focalisable au retour) : sans session protégée, la sous-page explique pourquoi le coffre est indisponible.
      const lienCoffre = lienPage(TITRES.coffre, 'coffre', null, 'cadenas', 'orange');
      function dureeSession() {
        const ligneDuree = ligne({ titre: 'Durée de la session', valeur: '7 jours' });
        ligneDuree.querySelector('.ios-valeur').before(pastilleGeree('Le serveur applique cette durée fixe.'));
        return ligneDuree;
      }
      return [
        groupe('Connexion', [lienPage(TITRES.motdepasse, 'motdepasse', null, 'cadenas', 'rouge'),
          ligne({ titre: 'Codes de secours restants', controle: secours })],
        'Double authentification : chaque code de secours ne sert qu’une fois, si vous perdez votre téléphone.'),
        groupe('Coffre et accès', [lienCoffre, lienPage(TITRES.echeances, 'echeances'),
          ...(sectionsPriveesVisibles() && moduleDisponible('airvpn') ? [lienPage(TITRES.airvpn, 'airvpn')] : [])]),
        groupe('Session', [lienPage(TITRES.sessions, 'sessions', null, 'ordinateur', 'bleu'), dureeSession(), el('button', { type: 'button', classe: 'ios-ligne compte-deconnexion rouge',
          texte: 'Se déconnecter', onclick: (e) => deconnecter(e.currentTarget) })], 'Le serveur applique cette durée fixe.'),
      ];
    },
    // Sessions actives (#594) : « Cet appareil » d’abord, puis les autres, avec révocation confirmée.
    // Le serveur ne fournit qu’une adresse abrégée et des libellés courts ; la session courante se ferme par « Se déconnecter ».
    sessions() {
      const zone = el('div', { classe: 'ios-bloc libre sessions-actives', 'aria-busy': 'true' },
        el('p', { classe: 'ios-pied', texte: 'Chargement des sessions…' }));
      const statut = el('p', { classe: 'ios-pied', role: 'status' });
      const signaler = (texte, erreur = false) => { statut.textContent = texte; statut.classList.toggle('rouge', erreur); };
      const pictSession = (s) => /iPhone|Téléphone/.test(s.appareil) ? 'telephone' : /iPad/.test(s.appareil) && !/Mac/.test(s.appareil) ? 'tablette' : 'ordinateur';
      const details = (s) => [s.navigateur, ORIGINES[s.origine], s.ip, s.verrouillee ? 'Verrouillée' : ''].filter((t) => t && t !== 'Inconnu').join(' · ');
      const nomSession = (s) => s.appareil && s.appareil !== 'Inconnu' ? s.appareil : 'Appareil inconnu';
      async function revoquer(chemin, options, reussite) {
        const r = await api(chemin, options);
        if (!zone.isConnected) return;
        if (!r.ok) { signaler(r.statut === 404 ? 'Cette session était déjà fermée.' : 'Révocation impossible. Réessayez.', r.statut !== 404); await charger(); return; }
        signaler(reussite(r.donnees.revoquees));
        await charger();
        (zone.querySelector('.sessions-revoquer') ?? racine.querySelector('.ios-titre-barre'))?.focus({ preventScroll: true });
      }
      async function charger() {
        const r = await api('prive/securite/sessions');
        if (!zone.isConnected) return;
        zone.removeAttribute('aria-busy');
        if (!r.ok) {
          zone.replaceChildren(groupe('Sessions', [ligne({ titre: 'Liste des sessions indisponible', valeur: 'Réessayer', accent: true,
            onclick: () => { zone.setAttribute('aria-busy', 'true'); void charger(); } })]));
          return;
        }
        const maintenant = Date.now();
        const sessions = r.donnees.sessions;
        const courante = sessions.find((s) => s.courante);
        const autres = sessions.filter((s) => !s.courante);
        const ligneSession = (s) => {
          const nom = nomSession(s);
          const bouton = s.courante ? null : el('button', { type: 'button', classe: 'sessions-revoquer rouge', texte: 'Révoquer',
            'aria-label': `Révoquer la session ${nom}`, onclick: ({ currentTarget }) => confirmerAction({
              titre: `Révoquer la session « ${nom} » ?`, source: currentTarget, rouge: true, libelle: 'Révoquer',
              description: 'Cet appareil devra se reconnecter avec le mot de passe et le code. Cette session-ci reste ouverte.',
              action: () => revoquer('prive/securite/sessions/' + encodeURIComponent(s.id), { method: 'DELETE' }, () => `Session « ${nom} » révoquée.`),
            }) });
          // La dernière activité ouvre le sous-titre, qui peut passer à la ligne : rien n’est tronqué sur téléphone.
          const activite = s.courante ? 'Active maintenant' : 'Active ' + dateRelative(s.dernier, maintenant).replace(/^À/, 'à');
          return ligne({ pict: pictSession(s), couleur: s.courante ? 'vert' : 'bleu', titre: nom,
            sousTitre: [activite, details(s)].filter(Boolean).join(' · '), controle: bouton });
        };
        zone.replaceChildren(...[
          courante ? groupe('Cet appareil', [ligneSession(courante)]) : null,
          groupe('Autres sessions', autres.length ? [
            ...autres.map(ligneSession),
            ligne({ titre: 'Révoquer toutes les autres sessions', rouge: true, onclick: ({ currentTarget }) => confirmerAction({
              titre: `Révoquer ${autres.length === 1 ? 'l’autre session' : 'les ' + autres.length + ' autres sessions'} ?`, source: currentTarget,
              rouge: true, libelle: 'Tout révoquer',
              description: 'Les autres appareils devront se reconnecter avec le mot de passe et le code. Cette session-ci reste ouverte.',
              action: () => revoquer('prive/securite/sessions/revoquer-autres', { method: 'POST' },
                (n) => n === 1 ? '1 session révoquée.' : `${n} sessions révoquées.`),
            }) }),
          ] : [ligne({ titre: 'Aucune autre session ouverte' })],
          'Dernière activité, navigateur et provenance. Les adresses sont abrégées. Une session verrouillée reste ouverte jusqu’à sa révocation.'),
        ].filter(Boolean));
      }
      void charger();
      return [zone, statut];
    },
    motdepasse() {
      const actuel = el('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Mot de passe actuel', placeholder: 'Requis' });
      const nouveau = el('input', { type: 'password', autocomplete: 'new-password', 'aria-label': 'Nouveau mot de passe', placeholder: '12 caractères minimum' });
      const retour = el('p', { classe: 'ios-pied', role: 'status' });
      // Interrupteur « Demander le mot de passe » : essai sur le poste local.
      const interrupteurMdp = interrupteur(true, async (v) => {
        const r = await api('securite/mot-de-passe-requis', { method: 'POST', corps: { requis: v, motDePasse: actuel.value } });
        actuel.value = '';
        if (!r.ok) { interrupteurMdp.checked = !v; retour.textContent = r.donnees?.erreur || 'Échec.'; retour.classList.add('rouge'); return; }
        if (r.donnees.reconnexion) { window.location.reload(); return; }
        retour.classList.remove('rouge');
        retour.textContent = v ? 'Mot de passe réactivé.' : 'Mot de passe désactivé sur le poste local.';
      });
      interrupteurMdp.disabled = true; // raison-78: politique-mot-de-passe
      api('etat').then((r) => {
        if (!r.ok) return;
        interrupteurMdp.checked = r.donnees.sansAuth !== true;
        interrupteurMdp.disabled = r.donnees.modifiable !== true; // raison-78: politique-mot-de-passe
        // Le serveur n’autorise ce choix qu’en essai sur le poste local : ailleurs, on dit pourquoi l’interrupteur est figé.
        if (interrupteurMdp.disabled && interrupteurMdp.isConnected && !interrupteurMdp.closest('label')?.querySelector('.ios-pastille')) {
          interrupteurMdp.before(pastilleGeree('Modifiable seulement en essai sur le poste local.'));
        }
        if (r.donnees.sansAuth) retour.textContent = 'L’administration est ouverte sans mot de passe sur le poste local.';
      });
      return [
        groupe('Mot de passe', [champLigne('Demander le mot de passe', interrupteurMdp), champLigne('Mot de passe actuel', actuel), champLigne('Nouveau mot de passe', nouveau),
          ligne({ titre: 'Changer le mot de passe', accent: true, onclick: async () => {
            const r = await api('mot-de-passe', { method: 'POST', corps: { actuel: actuel.value, nouveau: nouveau.value } });
            actuel.value = ''; nouveau.value = '';
            if (r.ok) { setCsrf(r.donnees.csrf); retour.textContent = 'Mot de passe changé. Les autres sessions sont fermées.'; retour.classList.remove('rouge'); }
            else { retour.textContent = r.donnees?.erreur || 'Échec.'; retour.classList.add('rouge'); }
          } })], 'Pour désactiver le mot de passe en essai local, saisissez le mot de passe actuel puis basculez l’interrupteur. Après réactivation, connectez-vous si votre session a expiré.'), retour,
      ];
    },
    coffre() {
      // Le coffre a son propre champ « Mot de passe actuel » : il est demandé avant chaque opération (mêmes appels serveur qu’avant).
      const actuel = el('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Mot de passe actuel', placeholder: 'Requis' });
      const phrase = el('input', { type: 'password', autocomplete: 'off', placeholder: '12 caractères minimum' });
      const fichier = el('input', { type: 'file', accept: '.ipcoffre' });
      const nomFichier = el('p', { classe: 'ios-pied coffre-nom-fichier', id: 'coffre-nom-fichier', hidden: true });
      fichier.setAttribute('aria-describedby', nomFichier.id);
      const bilan = el('p', { classe: 'ios-pied coffre-bilan', role: 'status', tabindex: '-1' });
      let selection;
      let enCours = false;
      const exporter = ligne({ titre: 'Exporter le coffre', accent: true, onclick: () => agir('exporter') });
      const apercu = ligne({ titre: 'Vérifier le fichier', accent: true, onclick: () => agir('apercu') });
      const importer = ligne({ titre: 'Restaurer le coffre', accent: true, onclick: () => agir('importer') });
      const confirmation = el('input', { type: 'checkbox' });
      const origines = el('div', { classe: 'ios-pied', hidden: true });
      const reinitialiserApercu = () => {
        selection = undefined;
        confirmation.checked = false;
        origines.hidden = true;
        origines.replaceChildren();
      };
      const nombreValeurs = nombre => nombre + (nombre > 1 ? ' valeurs' : ' valeur');
      const actualiser = () => {
        exporter.disabled = enCours; // raison-78: coffre-en-cours
        apercu.disabled = enCours || !fichier.files.length; // raison-78: coffre-fichier-requis
        const attendApprobation = Boolean(selection?.originesAApprouver?.length) && !confirmation.checked;
        importer.disabled = enCours || !selection || attendApprobation; // raison-78: coffre-apercu-requis
      };
      confirmation.addEventListener('change', actualiser);
      fichier.addEventListener('change', () => {
        reinitialiserApercu();
        nomFichier.textContent = fichier.files[0]?.name ?? '';
        nomFichier.hidden = !nomFichier.textContent;
        bilan.textContent = '';
        actualiser();
      });
      async function agir(action) {
        if (enCours || (action === 'importer' && importer.disabled)) return;
        const motDePasse = actuel.value;
        const saisie = phrase.value;
        if (!motDePasse || [...saisie].length < 12) {
          bilan.textContent = !motDePasse ? 'Saisissez le mot de passe actuel.' : 'Saisissez une phrase de 12 caractères ou plus.';
          (!motDePasse ? actuel : phrase).focus();
          return;
        }
        const choisi = fichier.files[0];
        if (action !== 'exporter' && (!choisi || choisi.size > LIMITE_ARCHIVE_COFFRE)) {
          const taille = new Intl.NumberFormat('fr', { maximumFractionDigits: 1 }).format(LIMITE_ARCHIVE_COFFRE / 1e6);
          bilan.textContent = `Choisissez un fichier de coffre de moins de ${taille} Mo.`;
          fichier.focus();
          return;
        }
        const focusAvant = document.activeElement;
        enCours = true;
        actualiser();
        fichier.disabled = true; // raison-78: coffre-en-cours
        actuel.value = ''; phrase.value = '';
        bilan.textContent = 'Traitement en cours…';
        try {
          const corps = { motDePasse, phrase: saisie };
          if (action !== 'exporter') corps.archive = await choisi.text();
          if (action === 'importer') {
            corps.empreinte = selection.empreinte;
            corps.originesApprouvees = confirmation.checked;
          }
          reinitialiserApercu();
          const r = await api('prive/coffre/' + action, { method: 'POST', corps });
          if (!r.ok) {
            bilan.textContent = r.donnees?.erreur || (r.statut === 429 ? 'Trop de tentatives. Réessayez plus tard.' : 'Opération impossible.');
            return;
          }
          if (action === 'exporter') {
            const adresse = URL.createObjectURL(new Blob([r.donnees.archive], { type: 'application/json' }));
            const lien = el('a', { href: adresse, download: 'iportail-coffre-' + new Date().toISOString().slice(0, 10) + '.ipcoffre' });
            document.body.append(lien); lien.click(); lien.remove();
            setTimeout(() => URL.revokeObjectURL(adresse), 10_000);
            const omissions = r.donnees.omissionsConnecteurs;
            const livres = nombreValeurs(r.donnees.nombre) + ' dans le fichier. Conservez la phrase de passe séparément.';
            bilan.textContent = omissions ? livres + ` Connecteurs laissés sur cette installation : ${omissions.definitions} définition(s), ${omissions.acces} accès.` : livres;
          } else if (action === 'apercu') {
            const { ajouts, identiques, conflits, conserves, originesAApprouver } = r.donnees;
            if (!conflits.length) {
              selection = r.donnees;
              origines.hidden = !originesAApprouver?.length;
              if (!origines.hidden) origines.replaceChildren(
                el('p', { texte: 'Origines à approuver pour la restauration' }),
                el('ul', {}, ...originesAApprouver.map(({ variable, origine }) => el('li', { texte: variable + ' · ' + origine }))),
                el('label', { classe: 'ios-ligne' }, confirmation, ' J’autorise Iportail à utiliser ces origines.'),
              );
            }
            bilan.textContent = [
              ajouts.length + ' à restaurer' + (ajouts.length ? ' (' + ajouts.join(', ') + ')' : ''),
              identiques.length + ' déjà présentes',
              conserves?.length ? 'Le compte administrateur de cette installation est conservé' : '',
              conflits.length ? 'Import bloqué. Conflits (' + conflits.join(', ') + ')' : '',
            ].filter(Boolean).join('. ') + '.';
          } else {
            const { ajouts } = r.donnees;
            const resultat = ajouts === 0 ? 'Toutes les valeurs étaient déjà présentes.' :
              nombreValeurs(ajouts) + ' importée' + (ajouts > 1 ? 's' : '') + '.';
            bilan.textContent = 'Restauration terminée. ' + resultat + ' Vous pouvez vérifier le fichier à nouveau. Redémarrez Iportail si une intégration le demande.';
          }
        } catch { bilan.textContent = 'Opération impossible.'; }
        finally {
          enCours = false;
          fichier.disabled = false;
          actualiser();
          if (bilan.isConnected && (document.activeElement === focusAvant || !racine.contains(document.activeElement))) {
            bilan.focus();
          }
        }
      }
      actualiser();
      const commandesCoffre = [
        champLigne('Phrase de passe de l’archive', phrase), exporter,
        champLigne('Archive à restaurer', fichier), nomFichier, apercu, origines, importer,
      ];
      const aide = el('p', { classe: 'ios-pied', texte: 'Saisissez le mot de passe actuel et la phrase de passe avant chaque opération.' });
      const sauvegarde = groupe('Coffre', [aide, champLigne('Mot de passe actuel', actuel), ...commandesCoffre], bilan);
      sauvegarde.classList.add('coffre-transfert');
      const indisponible = el('p', { classe: 'ios-pied', role: 'status', hidden: true,
        texte: 'Le coffre demande une session protégée par un mot de passe.' });
      sauvegarde.hidden = true;
      api('etat').then((r) => {
        if (!r.ok) return;
        sauvegarde.hidden = r.donnees.sansAuth || !r.donnees.connecte;
        indisponible.hidden = !sauvegarde.hidden;
      });
      return [sauvegarde, indisponible];
    },
  };
  const parentCourant = () => PARENTS[courante];
  const sectionCourante = () => navigationPrincipale(parentCourant() || courante);
  const titreCourant = () => courante === 'notifications' && notificationCourante ? titreNotification(notificationCourante, infosSupervision) || TITRES.notifications
    : courante === 'activite' && appareilActivite ? detailActivite.get(appareilActivite + ':' + periodeActivite)?.donnees?.nom || 'Appareil'
    : courante === 'apps' && appCourante ? (appCourante.startsWith(PREFIXE_FICHE) ? catalogue.trouver(appCourante.slice(PREFIXE_FICHE.length))?.nom : ctx.modele().apps[appCourante]?.label) || TITRES.apps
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
  // Carte Administrateur en tête, comme le compte de Réglages Système : elle ouvre Compte et sécurité
  // (où se trouve « Se déconnecter »). L’interrupteur des pages privées la suit : il sert tous les jours.
  function carteAdministrateur() {
    const pagesPrivees = interrupteur(ctx.privees(), (v) => {
      ctx.setPrivees(v);
      if (sectionPrivee(courante) || courante === 'conteneurs') afficher(); else majListe();
      racine.querySelector('.compte-bloc [role="switch"]')?.focus();
    });
    return el('div', { classe: 'compte-bloc' },
      carteCompte({ connecte: true, nom: ctx.nomAdministrateur, ouvrir: () => aller('securite'), choisie: !recherche.trim() && sectionCourante() === 'securite' }),
      groupe(null, [ligne({ pict: 'oeil', couleur: 'bleu', titre: 'Pages privées', controle: pagesPrivees })]));
  }
  function liste() {
    const q = recherche.trim();
    const valeurs = valeursCategories(ctx.modele(), ctx.conteneursConnus().length, document.body.classList.contains('sombre'));
    const visibles = (q ? indexe : SECTIONS).filter((s) => (s.id !== 'airvpn' || moduleDisponible('airvpn')) && (!sectionPrivee(s.id) || sectionsPriveesVisibles()) && correspondRecherche(q, s.titre, s.sous, MOTS[s.id], valeurs[s.id]));
    const groupes = (q ? [1, 2, 3, 4, 5, 6] : [2, 3, 4, 5, 6]).map((g) => {
      const lignes = visibles.filter((s) => s.groupe === g).map((s) =>
        ligne({ pict: s.pict, couleur: s.couleur, titre: s.titre, sousTitre: s.sous,
          chevron: true, destination: s.id,
          choisie: s.id === courante || (!q && s.id === sectionCourante()), onclick: () => aller(s.id) }));
      return lignes.length ? groupe(null, lignes) : null;
    });
    // La rubrique Réseau n’est plus dans Réglages : la recherche mène à la carte du réseau de l’app Freebox.
    if (q && sectionsPriveesVisibles() && moduleDisponible('freebox') && correspondRecherche(q, 'Réseau', 'Freebox', 'appareils Wi-Fi Ethernet topologie carte branches')) {
      groupes.push(groupe(null, [ligne({ pict: 'reseau', couleur: 'violet', titre: 'Réseau', sousTitre: 'Dans Freebox', chevron: true, destination: 'freebox-reseau',
        onclick: () => { racine.addEventListener('close', () => setTimeout(() => dispatchEvent(new CustomEvent('ouvrir-freebox-reseau')), 0), { once: true }); racine.close(); } })]));
    }
    return groupes.some(Boolean) ? groupes : [el('p', { classe: 'ios-pied', role: 'status', texte: 'Aucun réglage correspondant.' })];
  }
  const etroit = () => estCompact(racine.clientWidth) || estCompact(innerWidth);
  function aller(id) {
    if (attenteConteneur || sectionPrivee(id) && !sectionsPriveesVisibles()) return;
    id = ANCIENNES_PAGES[id] ?? id;
    if (id === 'notifications') { infosSupervision = null; numeroChargementSupervision += 1; chargementSupervision = null; }
    if (id === 'general') informations = null;
    if (id !== 'activite') appareilActivite = null;
    if (id === 'conteneurs') diagnostic = null;
    if (id === 'conteneurs') etatsDocker = null;
    revenirAppDepuisNotification = null;
    focusNotificationsApp = false;
    courante = id; notificationCourante = notificationParente = null; appCourante = retourFiche = null; conteneurOuvert = null; detailOuvert = true; animerDetail = true; afficher();
    racine.querySelector('.ios-titre-barre, .informations-titre-barre')?.focus({ preventScroll: true });
  }
  function retour() {
    if (attenteConteneur) return;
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
      const id = appCourante, versFiche = retourFiche === id;
      // Depuis les raccourcis d'une app du catalogue, Retour revient à sa fiche.
      appCourante = versFiche ? PREFIXE_FICHE + id : null; retourFiche = null; afficherSousPage();
      const destination = versFiche ? 'placement' : retourCatalogue ?? 'app-' + id.replace(PREFIXE_FICHE, '');
      (racine.querySelector(`[data-destination="${CSS.escape(destination)}"]`)
        ?? racine.querySelector('[data-destination="recherche-catalogue"]'))?.focus({ preventScroll: true });
      if (!versFiche) retourCatalogue = null;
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
      // Toute la barre latérale : Compte et sécurité s’ouvre par la carte Administrateur, hors de #ios-groupes.
      racine.querySelector(`.ios-liste-col [data-destination="${courante}"]`)?.focus({ preventScroll: true });
    }
  }
  function afficher() {
    if (!ouverte) return;
    if (sectionPrivee(courante) && !sectionsPriveesVisibles()) {
      courante = 'general';
      detailOuvert = false;
    }
    const avant = animerDetail ? 0 : racine.querySelector('.ios-detail-contenu')?.scrollTop ?? 0;
    const champ = el('input', { type: 'search', classe: 'ios-recherche', placeholder: 'Recherche', 'aria-label': 'Recherche', 'aria-keyshortcuts': '/', value: recherche });
    champ.addEventListener('input', () => { recherche = champ.value; majListe(); });
    champ.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown') return;
      e.preventDefault(); racine.querySelector('.ios-liste-col button.compte-portail, #ios-groupes button')?.focus();
    });
    const colonneListe = el('nav', { classe: 'ios-liste-col', 'aria-label': 'Catégories des réglages' },
      el('div', { classe: 'ios-navigation-haut' }, el('div', { classe: 'ios-statut' }, el('b', { texte: 'Réglages Iportail' })),
        el('label', { classe: 'ios-recherche-cadre' }, pictogramme('loupe', 'rien'), champ)),
      carteAdministrateur(),
      el('div', { classe: 'ios-liste-groupes', id: 'ios-groupes' }, liste()));
    // Flèches haut et bas d’une rubrique à l’autre, comme la liste de Réglages Système ; Tab reste disponible.
    colonneListe.addEventListener('keydown', (e) => {
      // Un événement déjà traité (flèche bas depuis la recherche, qui a placé le focus sur la carte) ne doit pas avancer encore.
      if (e.defaultPrevented || e.key !== 'ArrowDown' && e.key !== 'ArrowUp' || e.altKey || e.ctrlKey || e.metaKey) return;
      const lignes = [...colonneListe.querySelectorAll('button.compte-portail, #ios-groupes [data-destination]')];
      const i = lignes.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      lignes[(i + (e.key === 'ArrowDown' ? 1 : -1) + lignes.length) % lignes.length].focus();
    });
    if (courante === 'mentions' || courante === 'credits') {
      if (informationsLegales?.page !== courante) {
        informationsLegales = { page: courante, panneau: contenuInformations(courante, { retour, parent: TITRES.general }) };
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
    const contenu = el('div', { classe: 'ios-detail-contenu' + (EN_COLONNES.has(courante) ? ' colonnes' : '')
      + (courante === 'accueil' ? ' ios-accueil' : '') + (courante === 'coffre' ? ' ios-coffre' : '')
      + (courante === 'accessibilite' ? ' ios-accessibilite' : '')
      + (animerDetail ? ' pousse' : '') },
      ...blocsDetail(courante));
    const sous = Boolean(PARENTS[courante] || courante === 'notifications' && notificationCourante || courante === 'apps' && appCourante || courante === 'conteneurs' && conteneurOuvert || courante === 'activite' && appareilActivite);
    const parent = notificationParente ? titreNotification(notificationParente, infosSupervision)
      : revenirAppDepuisNotification ? ctx.modele().apps[revenirAppDepuisNotification]?.label || 'Apps'
      : TITRES[parentCourant()] || (sous ? TITRES[courante] : 'Réglages');
    const champDetail = contenu.querySelector(':scope > .ios-recherche-detail');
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
      // Une ancienne sous-page demandée (par exemple « langue ») ouvre le détail de sa rubrique, même Général, sur téléphone aussi.
      const pageDemandee = Object.hasOwn(ANCIENNES_PAGES, section);
      section = ANCIENNES_PAGES[section] ?? section;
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
      courante = section;
      // Les sous-pages dynamiques restent accessibles par la navigation interne ou la reprise d’une fenêtre réduite.
      notificationCourante = sourceReduite ?? (section === 'notifications' && titreNotification(sousPage, null) ? sousPage : null);
      appCourante = null;
      conteneurOuvert = null;
      if (section === 'conteneurs' && sousPage) {
        const m = ctx.modele(), config = Object.hasOwn(m.widgets, sousPage) ? m.widgets[sousPage].config : null;
        const entrees = entreesConteneurs(m).flatMap(([, liste]) => liste);
        const source = config?.appareil || config?.service || config?.machine;
        conteneurOuvert = (entrees.find(({ id }) => id === sousPage) ||
          (source && entrees.find(entree => entree.source === source)))?.id ?? null;
      }
      detailOuvert = section !== 'general' || pageDemandee; recherche = ''; ouverte = true;
      fondFerme = false; animerOuverture = true; afficher();
      if (!racine.open) commandes.montrer();
      racine.querySelector(etroit() && !detailOuvert ? '.ios-navigation-haut input' : '.ios-titre-barre, .informations-titre-barre')?.focus({ preventScroll: true });
    },
    fermer, rafraichir: afficher, estOuverte: () => ouverte,
    detruire() { ouverte = false; if (racine.open) racine.close(); racine.remove(); },
  };
}
