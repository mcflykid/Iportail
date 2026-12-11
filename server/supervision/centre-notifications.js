import { VARIANTES_FREEBOX } from './freebox.js';
import { SERVICES_SUIVIS, SOURCES_SAUVEGARDES } from './services-types.js';
import { ACCES_SUIVIS, VARIANTES_ECHEANCE } from './echeances-types.js';

export const SOURCE_ANYCUBIC = 'impressions-3d';

// Les textes et intitulés sont définis ici. Seul le réseau fournit un nom d’appareil validé.
export const SOURCES_NOTIFICATIONS = Object.freeze({
  serveur: { nom: 'Serveur', couleur: 'bleu', types: ['raid', 'temperature', 'espace', 'memoire', 'systemd', 'montages'] },
  conteneurs: { nom: 'Conteneurs', couleur: 'cyan', types: ['conteneurs', 'misesajour'] },
  'nouveaux-appareils': { nom: 'Nouveaux appareils', couleur: 'violet', types: ['nouvel-appareil'] },
  reseau: { nom: 'Réseau', couleur: 'violet', types: ['vpn'] },
  stockage: { nom: 'Stockage', couleur: 'orange', types: ['synology'] },
  maintenance: { nom: 'Maintenance', couleur: 'gris', types: ['maintenance'] },
  appareils: { nom: 'Appareils', couleur: 'vert', types: ['freebox', 'imprimante', 'camera'] },
  [SOURCE_ANYCUBIC]: { nom: 'Anycubic', couleur: 'vert', types: ['anycubic-terminee', 'anycubic-arretee', 'anycubic-echec', 'anycubic-pause', 'anycubic-info'] },
  bilans: { nom: 'Bilans', couleur: 'bleu', types: ['bilan08', 'bilan21'] },
  meteo: { nom: 'Météo', couleur: 'orange', types: ['vigilance'] },
  echeances: { nom: 'Accès et échéances', couleur: 'rouge', types: [...Object.keys(ACCES_SUIVIS).map((id) => 'echeance-' + id), 'aidot-mot-de-passe', 'aidot-mode-local'] },
  services: { nom: 'Disponibilité des services', couleur: 'cyan', types: Object.keys(SERVICES_SUIVIS).map((id) => 'service-' + id) },
  sauvegardes: { nom: 'Fraîcheur des sauvegardes', couleur: 'orange', types: Object.keys(SOURCES_SAUVEGARDES).map((id) => 'sauvegarde-' + id) },
  securite: { nom: 'Sécurité', couleur: 'rouge', types: ['connexion', 'refus', 'blocage', 'connexion-nouvel-appareil', 'echecs-rapproches', 'alertes-reduites'] },
});

// Alertes immédiates de sécurité : listes fermées partagées avec server/prive/alertes-securite.js.
const APPAREILS_CONNEXION = Object.freeze(['iPhone', 'iPad', 'Téléphone Android', 'Appareil Android', 'Chromebook',
  'Ordinateur Windows', 'Mac', 'Ordinateur Linux', 'Mac ou iPad', 'Inconnu']);
const METHODES_CONNEXION = Object.freeze({ 'mot-de-passe': 'mot de passe', double: 'double authentification', local: 'accès local sans mot de passe', '': '' });
export const REDUCTIONS_ALERTES = Object.freeze(['autoriser', 'centre', 'bannieres', 'discord', 'silence', 'securite', 'securite-centre',
  'securite-discord', 'securite-gravite', 'connexion-discord', 'echecs-discord', 'app-reglages']);
const LIBELLES_REDUCTIONS = Object.freeze({
  autoriser: 'notifications coupées', centre: 'Centre coupé', bannieres: 'bannières coupées', discord: 'Discord coupé',
  silence: 'mode silencieux activé', securite: 'thème Sécurité désactivé', 'securite-centre': 'alertes de sécurité réduites dans le Centre',
  'securite-gravite': 'seuil de gravité des alertes de sécurité relevé',
  'securite-discord': 'Discord des alertes de sécurité coupé', 'connexion-discord': 'alertes Discord des connexions coupées',
  'echecs-discord': 'alertes Discord des échecs coupées', 'app-reglages': 'notifications de Réglages coupées',
});
// Un lieu n’est fait que de lettres (jamais de chiffres : ni adresse IP, ni courriel), suivi d’un code pays facultatif.
const LIEU_CONNEXION = /^(?:[\p{L}\p{M} .’'()-]{1,70}(?:, [\p{L}\p{M} .’'()-]{1,70})?(?:, [A-Z]{2})?|[A-Z]{2})$/u;
const PAYS_CONNEXION = new Intl.DisplayNames(['fr'], { type: 'region' });
function connexionValide(valeur) {
  const parties = valeur.split('|');
  if (parties.length !== 4) return false;
  const [appareil, navigateur, lieu, methode] = parties;
  return APPAREILS_CONNEXION.includes(appareil) && /^(?:(?:Edge|Firefox|Opera|Chrome|Safari) \d{1,3}|Inconnu)$/.test(navigateur) &&
    LIEU_CONNEXION.test(lieu) && Object.hasOwn(METHODES_CONNEXION, methode);
}
function texteConnexion(detail) {
  const [appareil, navigateur, lieu, methode] = detail.split('|');
  const nomLieu = lieu.replace(/(^|, )([A-Z]{2})$/, (_, avant, code) => avant + (PAYS_CONNEXION.of(code) ?? code));
  return [[appareil, navigateur === 'Inconnu' ? '' : navigateur].filter(Boolean).join(', '), nomLieu, METHODES_CONNEXION[methode]]
    .filter(Boolean).join(' · ');
}
// « Centre coupé, Discord coupé » : libellés des réductions, dans l’ordre fermé.
export const texteReductions = (codes) => codes.map((code) => LIBELLES_REDUCTIONS[code]).filter(Boolean).join(', ')
  .replace(/^./, (c) => c.toUpperCase());
// Texte « appareil, navigateur · lieu · méthode » d’un détail de connexion validé, ou '' : sert aussi aux messages
// envoyés hors du portail (Discord), qui ne portent jamais d’adresse IP ni de nom de compte.
export const texteDetailConnexion = (detail) => typeof detail === 'string' && connexionValide(detail) ? texteConnexion(detail) : '';
const reductionsValides = (valeur) => {
  const codes = valeur.split(',');
  return codes.length <= REDUCTIONS_ALERTES.length && codes.every((code, i) => REDUCTIONS_ALERTES.includes(code) &&
    (i === 0 || REDUCTIONS_ALERTES.indexOf(codes[i - 1]) < REDUCTIONS_ALERTES.indexOf(code)));
};

const services = SOURCES_NOTIFICATIONS.services.types;
const echeances = SOURCES_NOTIFICATIONS.echeances.types;
const accesNas = ['echeance-dsm-certificat', 'echeance-synology'];
const accesMaison = ['echeance-aidot', 'echeance-hue', 'echeance-camera', 'aidot-mot-de-passe', 'aidot-mode-local'];

export const THEMES_NOTIFICATIONS = Object.freeze({
  serveur: { nom: 'Serveur', types: ['memoire', 'temperature'], groupe: 'nexus' },
  stockage: { nom: 'Synology', types: ['synology', 'montages', 'service-synology', ...accesNas], groupe: 'synology' },
  disques: { nom: 'Disques et espace', types: ['raid', 'espace'], groupe: 'nexus' },
  sauvegardes: { nom: 'Sauvegardes', types: SOURCES_NOTIFICATIONS.sauvegardes.types, groupe: 'nexus' },
  services: { nom: 'Services en panne', types: ['conteneurs', 'systemd', ...services.filter((id) => id !== 'service-synology')], groupe: 'nexus' },
  securite: { nom: 'Connexions et sécurité', types: [...SOURCES_NOTIFICATIONS.securite.types,
    ...echeances.filter((id) => !accesNas.includes(id) && !accesMaison.includes(id))], groupe: 'nexus' },
  misesajour: { nom: 'Mises à jour', types: ['misesajour', 'maintenance'], groupe: 'nexus' },
  maison: { nom: 'Maison et appareils', types: ['camera', 'imprimante', ...accesMaison], groupe: 'nexus' },
  reseau: { nom: 'Réseau et nouveaux appareils', types: ['vpn', 'freebox', 'nouvel-appareil'], groupe: 'nexus' },
  [SOURCE_ANYCUBIC]: { nom: 'Anycubic', types: SOURCES_NOTIFICATIONS[SOURCE_ANYCUBIC].types, discordDisponible: false },
  bilans: { nom: 'Bilans du matin et du soir', types: ['bilan08', 'bilan21'], groupe: 'nexus' },
  meteo: { nom: 'Vigilance météo', types: ['vigilance'], groupe: 'nexus' },
});
const THEME_PAR_TYPE = Object.fromEntries(Object.entries(THEMES_NOTIFICATIONS)
  .flatMap(([id, theme]) => theme.types.map((type) => [type, id])));

function salonParDefaut(type, gravite) {
  const groupe = type === 'sauvegarde-synology' ? 'synology' : THEMES_NOTIFICATIONS[THEME_PAR_TYPE[type]]?.groupe;
  if (!groupe) return null;
  if (gravite === 'info') return groupe + '-logs';
  return groupe;
}

export function decrireThemesNotifications() {
  return Object.entries(THEMES_NOTIFICATIONS).map(([id, { nom, groupe, types, discordDisponible }]) => ({
    id, nom, groupe, types, ...(discordDisponible === false && { discordDisponible }),
    sources: [...new Set(types.map((type) => SOURCE_PAR_TYPE[type]))],
    salons: discordDisponible === false ? [] : [...new Set(types.flatMap((type) => {
      if (type.startsWith('bilan')) return ['nexus-logs', 'synology-logs'];
      if (['misesajour', 'maintenance', 'nouvel-appareil', 'connexion', 'aidot-mode-local'].includes(type)) {
        return [salonParDefaut(type, 'info')];
      }
      return [salonParDefaut(type, 'critique'), salonParDefaut(type, 'info')];
    }))],
  }));
}

// Titre, incident, rétablissement, gravité de l’incident, app et information facultative.
const TYPES_ANYCUBIC = {
  'anycubic-terminee': ['Impression terminée', 'Anycubic signale une impression terminée.', '', 'info'],
  'anycubic-arretee': ['Impression arrêtée', 'Anycubic signale une impression arrêtée.', '', 'avertissement'],
  'anycubic-echec': ['Échec d’impression', 'Anycubic signale un échec d’impression.', '', 'avertissement'],
  'anycubic-pause': ['Impression en pause', 'Anycubic signale une impression en pause.', '', 'info'],
  'anycubic-info': ['Notification Anycubic', 'Un message est disponible dans la boîte de l’Atelier 3D.', '', 'info'],
};
const TYPES = {
  ...TYPES_ANYCUBIC,
  ...Object.fromEntries(Object.entries(SERVICES_SUIVIS).map(([id, nom]) =>
    ['service-' + id, [nom, nom + ' est indisponible.', nom + ' répond de nouveau.', 'avertissement']])),
  ...Object.fromEntries(Object.entries(SOURCES_SAUVEGARDES).map(([id, nom]) =>
    ['sauvegarde-' + id, ['Sauvegardes · ' + nom, 'Une sauvegarde connue dépasse le délai prévu.',
      'Les sauvegardes connues sont à jour.', 'avertissement']])),
  'aidot-mot-de-passe': ['Mot de passe AiDot refusé', 'Corriger le mot de passe AiDot dans les accès du portail.', '', 'critique', 'reglages'],
  'aidot-mode-local': ['Cloud indisponible : mode local', 'Les lampes AiDot qui répondent sur le réseau local restent accessibles.', '', 'info', null],
  ...Object.fromEntries(Object.entries(ACCES_SUIVIS).map(([id, { nom, action }]) =>
    ['echeance-' + id, [nom, action ? 'Accès indisponible. ' + action : 'Accès refusé.', '', 'critique', 'reglages']])),
  raid: ['RAID', 'Le RAID du serveur est dégradé.', 'Le RAID du serveur est rétabli.', 'critique', 'nexus', 'Conversion RAID terminée.'],
  temperature: ['Températures', 'Une température dépasse le seuil.', 'La température est revenue sous le seuil.', 'avertissement', 'nexus'],
  espace: ['Espace disque', 'Un volume approche de la saturation.', 'De l’espace est de nouveau disponible.', 'avertissement', 'nexus'],
  memoire: ['Mémoire', 'La mémoire du serveur dépasse 80 %.', 'La mémoire est revenue sous 78 %.', 'avertissement', 'nexus'],
  systemd: ['Services système', 'Un service système est en échec.', 'Les services système sont rétablis.', 'avertissement', 'nexus'],
  montages: ['Partages Synology', 'Un partage est inaccessible depuis Serveur.', 'Un partage est de nouveau accessible.', 'avertissement', 'synology'],
  conteneurs: ['Santé des conteneurs', 'Un conteneur surveillé est arrêté ou en mauvaise santé.', 'Un conteneur surveillé est rétabli.', 'avertissement', 'dockhand'],
  misesajour: ['Mises à jour Dockhand', 'Le nombre de mises à jour a changé.', '', 'info', 'dockhand'],
  'nouvel-appareil': ['Nouvel appareil', 'Un appareil a rejoint le réseau.', '', 'info', 'reglages'],
  vpn: ['VPN Gluetun', 'Le VPN est non sécurisé ou indéterminé.', 'Le VPN est de nouveau sécurisé.', 'critique', 'gluetun'],
  synology: ['Synology', 'La supervision a détecté une anomalie sur le Synology.', 'Un indicateur du Synology est rétabli.', 'avertissement', 'synology', 'Le nettoyage du stockage a commencé.'],
  maintenance: ['Maintenance', 'Un changement de maintenance a été détecté sur le serveur.', '', 'info', 'nexus'],
  freebox: ['Freebox', 'La Freebox est indisponible.', 'La Freebox répond de nouveau.', 'avertissement', 'freebox'],
  imprimante: ['Imprimante', 'L’imprimante signale un arrêt ou ne répond pas.', 'L’imprimante répond de nouveau.', 'avertissement', 'hp'],
  camera: ['Caméra', 'Une caméra est indisponible.', 'Une caméra répond de nouveau.', 'avertissement', 'maison'],
  bilan08: ['Bilan du matin', 'Le bilan du matin est prêt.', '', 'info'],
  bilan21: ['Bilan du soir', 'Le bilan du soir est prêt.', '', 'info'],
  vigilance: ['Vigilance Météo-France', 'Vigilance orange dans le département suivi.', '', 'avertissement'],
  connexion: ['Connexion', 'Une session administrateur a été ouverte.', '', 'info', 'reglages'],
  refus: ['Connexion refusée', 'Une tentative de connexion a été refusée.', '', 'avertissement', 'reglages'],
  blocage: ['Accès bloqué', 'Un accès a été bloqué après plusieurs tentatives.', '', 'critique', 'reglages'],
  'connexion-nouvel-appareil': ['Connexion depuis un nouvel appareil', 'Une session administrateur a été ouverte depuis un nouvel appareil.', '', 'avertissement', 'reglages'],
  'echecs-rapproches': ['Échecs de connexion répétés', 'Plusieurs connexions ont échoué en peu de temps.', '', 'critique', 'reglages'],
  'alertes-reduites': ['Alertes de sécurité réduites', 'Les alertes de sécurité ont été réduites dans les réglages.', '', 'critique', 'reglages'],
};

const APPLICATIONS = {
  actualites: ['Actualités', 'actualites'], appletv: ['Apple TV'], calendrier: ['Calendrier', 'calendrier'],
  dockhand: ['Dockhand'], fichiers: ['Fichiers', 'fichiers'],
  freebox: ['Freebox', 'freebox'], gluetun: ['Gluetun'], hp: ['Imprimante'],
  maison: ['Maison', 'maison'], meteo: ['Météo'], nexus: ['Serveur'], playstation: ['PlayStation'],
  reglages: ['Réglages'], synology: ['Synology', 'synology'], xbox: ['Xbox'],
};
// Sources, thèmes et apps de l’atelier 3D retiré : encore acceptés à la lecture des anciens réglages, puis écartés.
const SOURCES_RETIRES = ['kobra', 'atelier3d', 'anycubic'];
const THEMES_RETIRES = SOURCES_RETIRES;
const APPLICATIONS_RETIRES = SOURCES_RETIRES;
const applicationNotification = (type) => TYPES[type]?.[4] ?? (type === 'vigilance' ? 'meteo'
  : type.startsWith('bilan') ? 'nexus' : type.startsWith('sauvegarde-') ? 'fichiers' : null);
const REGLES_APP = ['autoriser', 'centre', 'banniere', 'pastille'];

export function decrireApplicationsNotifications(typesDisponibles) {
  const applications = new Set([...typesDisponibles].map(applicationNotification));
  return Object.entries(APPLICATIONS).map(([id, [nom, module]]) => ({ id, nom, module, source: applications.has(id) }));
}

const SOURCE_PAR_TYPE = Object.fromEntries(Object.entries(SOURCES_NOTIFICATIONS)
  .flatMap(([id, source]) => source.types.map((type) => [type, id])));
export const GRAVITES = ['info', 'avertissement', 'critique'];
const REGROUPEMENTS = ['auto', 'type', 'aucun'];
const VARIANTES = ['incident', 'retabli', 'information', 'test'];
// Notifications précises : « quoi et où ». Une seule table pour le Centre et pour Discord.
// Le détail enregistré (colonne nom_appareil) n’est jamais un texte libre venu d’un service :
// seulement une valeur reconnue par une expression stricte ou par une liste fermée.
const NOM_CONTENEUR = '[A-Za-z0-9][A-Za-z0-9_.-]{0,63}';    // même règle que journal.js
const DETAILS = Object.freeze({
  // Trois noms au plus, puis le nombre des autres (« +2 »).
  conteneurs: new RegExp(`^${NOM_CONTENEUR}(?:,${NOM_CONTENEUR}){0,2}(?:,\\+[1-9]\\d{0,2})?$`),
  baie: /^(?:[1-9]|[12]\d|3[0-2])$/,
  partage: /^[1-8]$/,
  nombre: /^(?:0|[1-9]\d{0,5})$/,
  disque: /^(?:sd[a-z]{1,24}|nvme[0-9]{1,24}n1)$/,       // nom de périphérique, jamais un chemin
  volume: ['principal', 'systeme', 'data', 'home'],
  connexion: connexionValide,
  reductions: reductionsValides,
  maintenanceImage: /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}\|(?:inconnue|v?(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})(?:[-+][A-Za-z0-9.-]{1,24})?|[A-Za-z0-9_][A-Za-z0-9._-]{0,59})\|(?:inconnue|v?(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})(?:[-+][A-Za-z0-9.-]{1,24})?|[A-Za-z0-9_][A-Za-z0-9._-]{0,59})$/,
});
export function detailValide(sorte, valeur) {
  const regle = DETAILS[sorte];
  if (typeof valeur !== 'string' || !regle) return false;
  // Un nom Docker peut s’écrire comme une adresse IP (chiffres et points) : il est refusé.
  if (sorte === 'conteneurs' && /(?:^|[^0-9])\d{1,3}(?:\.\d{1,3}){3}(?![0-9])/.test(valeur)) return false;
  return Array.isArray(regle) ? regle.includes(valeur) : typeof regle === 'function' ? regle(valeur) : regle.test(valeur);
}
// Prépare le détail « conteneurs » : noms validés un par un, trois au plus, puis le nombre restant.
export function detailConteneurs(noms) {
  const valides = (Array.isArray(noms) ? noms : []).filter((nom) => detailValide('conteneurs', nom));
  if (!valides.length) return null;
  const reste = valides.length - 3;
  return valides.slice(0, 3).join(',') + (reste > 0 ? ',+' + Math.min(reste, 999) : '');
}
const listeConteneurs = (detail) => {
  const noms = detail.split(',');
  const reste = noms.at(-1).startsWith('+') ? Number(noms.pop().slice(1)) : 0;
  const texte = noms.join(', ');
  return reste ? texte + ' et ' + reste + (reste > 1 ? ' autres' : ' autre') : texte;
};
const VOLUMES = { principal: 'principal', systeme: 'système', data: 'des données', home: 'des dossiers personnels' };
const SEUIL_VOLUME = (d) => d === 'principal' ? [90, 88] : [80, 78];

// Clés : texte (chaîne ou fonction du détail), detail (sorte attendue), aFaire, info (gravité « info »),
// lieu (affiché dans le titre du Centre quand le texte doit rester tel quel).
const VARIANTES_PRECISES = {
  'connexion-nouvel-appareil': {
    incident: { detail: 'connexion', aFaire: 'si ce n’est pas vous, changez votre mot de passe et consultez le Journal.',
      texte: (d) => d ? 'Connexion depuis un nouvel appareil : ' + texteConnexion(d) + '.' : 'Connexion depuis un nouvel appareil.' },
  },
  'echecs-rapproches': {
    incident: { detail: 'nombre', aFaire: 'consulter le Journal.',
      texte: (d) => d ? `${d} échecs de connexion en moins de 10 minutes.` : 'Plusieurs échecs de connexion en moins de 10 minutes.' },
  },
  'alertes-reduites': {
    incident: { detail: 'reductions', aFaire: 'si ce n’est pas vous, rétablissez-les et changez votre mot de passe.',
      texte: (d) => d ? 'Alertes de sécurité réduites : ' + texteReductions(d.split(',')) + '.' : 'Alertes de sécurité réduites.' },
  },
  'sauvegarde-synology': {
    'echec-sauvegarde': { texte: 'La dernière tentative d’une tâche de sauvegarde Synology a échoué.' },
  },
  conteneurs: {
    'conteneur-arrete': { detail: 'conteneurs', aFaire: 'le redémarrer dans Dockhand.',
      texte: (d) => !d ? 'Un conteneur attendu est arrêté ou en mauvaise santé.'
        : (d.includes(',') ? 'Conteneurs arrêtés ou en mauvaise santé : ' : 'Conteneur arrêté ou en mauvaise santé : ') + listeConteneurs(d) + '.' },
    'conteneurs-sains': { info: true, texte: 'Les conteneurs attendus sont de nouveau sains.' },
  },
  espace: {
    'volume-plein': { detail: 'volume', aFaire: 'libérer de la place.',
      texte: (d) => d ? `Le volume ${VOLUMES[d]} du serveur dépasse ${SEUIL_VOLUME(d)[0]} %.` : 'Un volume du serveur approche de la saturation.' },
    'volume-libere': { detail: 'volume', info: true,
      texte: (d) => d ? `Le volume ${VOLUMES[d]} du serveur est revenu sous ${SEUIL_VOLUME(d)[1]} %.` : 'De l’espace est de nouveau disponible sur le serveur.' },
  },
  temperature: {
    // Texte du serveur inchangé : Discord l’envoie déjà ainsi.
    'serveur-chaud': { texte: 'Température élevée sur le serveur.' },
    'serveur-refroidi': { info: true, texte: 'Température du serveur revenue sous le seuil.' },
    'disque-chaud': { detail: 'disque', aFaire: 'vérifier la ventilation du serveur.',
      texte: (d) => d ? `Température élevée sur le disque ${d} du serveur.` : 'Température élevée sur un disque du serveur.' },
    'disque-refroidi': { detail: 'disque', info: true,
      texte: (d) => d ? `Température du disque ${d} du serveur revenue sous le seuil.` : 'Température de disque Serveur revenue sous le seuil.' },
  },
  systemd: {
    'service-echec': { aFaire: 'consulter les services système du serveur.', texte: 'Un service système du serveur est en échec.' },
    'services-sains': { info: true, texte: 'Les services système du serveur sont de nouveau sains.' },
  },
  montages: {
    'partage-absent': { detail: 'partage', aFaire: 'vérifier que le Synology est allumé et joignable.',
      texte: (d) => d ? `Le partage Synology n° ${d} est absent du serveur.` : 'Un partage Synology est absent du serveur.' },
    'partage-remonte': { detail: 'partage', info: true,
      texte: (d) => d ? `Le partage Synology n° ${d} est de nouveau monté.` : 'Un partage Synology est de nouveau monté.' },
  },
  synology: {
    // Textes déjà affichés tels quels (le détail de la baie passe dans le titre du Centre).
    'dsm-disponible': { info: true, texte: 'Une mise à jour DSM est disponible.' },
    'dsm-a-jour': { info: true, texte: 'Aucune mise à jour DSM disponible.' },
    'stockage-degrade': { texte: 'Un volume ou groupe de stockage Synology est dégradé.' },
    'stockage-retabli': { info: true, texte: 'Le stockage Synology est rétabli.' },
    'disque-defaut': { detail: 'baie', lieu: (d) => 'baie ' + d, texte: 'Un disque du Synology est en défaut.' },
    'disque-retabli': { detail: 'baie', info: true,
      texte: (d) => d ? `Le disque de la baie ${d} du Synology est rétabli.` : 'Un disque du Synology est rétabli.' },
    'baie-chaude': { detail: 'baie', aFaire: 'vérifier la ventilation du Synology.',
      texte: (d) => d ? `Température élevée dans la baie ${d} du Synology (plus de 55 °C).` : 'Température élevée dans une baie du Synology.' },
    'baie-refroidie': { detail: 'baie', info: true,
      texte: (d) => d ? `Température de la baie ${d} du Synology revenue sous le seuil.` : 'Température d’une baie du Synology revenue sous le seuil.' },
    'disques-manquants': { detail: 'nombre', aFaire: 'vérifier les baies dans DSM.',
      texte: (d) => !d ? 'Des disques attendus manquent dans le Synology.' : d === '0' ? 'Aucun disque n’est visible dans le Synology.'
        : d === '1' ? 'Un seul disque est visible dans le Synology.' : `Seulement ${d} disques sont visibles dans le Synology.` },
    'disques-revenus': { info: true, texte: 'Les disques attendus sont de nouveau visibles dans le Synology.' },
    'volume-nas-plein': { aFaire: 'libérer de la place sur le Synology.', texte: 'Le volume du Synology dépasse 90 %.' },
    'volume-nas-libere': { info: true, texte: 'Le volume du Synology est revenu sous 88 %.' },
    'smb-muet': { aFaire: 'vérifier le service de fichiers dans DSM.', texte: 'Le service de fichiers (SMB) du Synology ne répond plus.' },
    'smb-retabli': { info: true, texte: 'Le service de fichiers (SMB) du Synology répond de nouveau.' },
    'mesures-absentes': { aFaire: 'vérifier que le Synology est allumé.', texte: 'Les mesures du Synology sont indisponibles.' },
    'mesures-revenues': { info: true, texte: 'Les mesures du Synology sont de nouveau disponibles.' },
    'nettoyage-en-cours': { info: true, texte: 'Nettoyage du stockage Synology en cours.' },
    'nettoyage-termine': { info: true, texte: 'Nettoyage du stockage Synology terminé.' },
  },
  misesajour: {
    'en-attente': { detail: 'nombre', info: true,
      texte: (d) => d ? `Mises à jour Dockhand en attente : ${d}.` : 'Des mises à jour Dockhand sont en attente.' },
    terminees: { info: true, texte: 'Mises à jour Dockhand terminées.' },
  },
};
const precise = (type, variante) => Object.hasOwn(VARIANTES_PRECISES, type) && Object.hasOwn(VARIANTES_PRECISES[type], variante)
  ? VARIANTES_PRECISES[type][variante] : null;
// Le détail n’est gardé que s’il correspond exactement à la sorte prévue par la variante.
export function detailNotification(type, variante, detail) {
  const entree = precise(type, variante);
  const sorte = entree?.detail ?? (type === 'maintenance' ? VARIANTES_MAINTENANCE[variante]?.detail : null);
  return sorte && detailValide(sorte, detail) ? detail : null;
}
// Texte complet d’une variante précise (ou null), avec son « À faire ». `pourDiscord` ajoute le lieu
// entre parenthèses, que le Centre affiche dans son titre.
export function messageNotification(type, variante, detail = null, pourDiscord = false) {
  const entree = precise(type, variante);
  if (!entree) return null;
  const d = detailNotification(type, variante, detail);
  let texte = typeof entree.texte === 'function' ? entree.texte(d) : entree.texte;
  if (pourDiscord && entree.lieu && d) texte = texte.replace(/\.$/, ' (' + entree.lieu(d) + ').');
  return entree.aFaire ? texte + ' À faire : ' + entree.aFaire : texte;
}
function titreNotification(type, variante, detail) {
  const entree = precise(type, variante);
  const d = detailNotification(type, variante, detail);
  return TYPES[type][0] + (entree?.lieu && d ? ' · ' + entree.lieu(d) : '');
}
const VARIANTES_MAINTENANCE = {
  apt: { texte: 'Mise à jour de paquets du serveur (APT).' },
  kernel: { texte: 'Le noyau Linux du serveur a été mis à jour. Un redémarrage du serveur peut être nécessaire.' },
  docker: { texte: 'Une image Docker a changé ; les anciens relevés ne permettent pas d’identifier l’application ni les versions.' },
  conteneurs: { texte: 'La liste des applications en service a changé ; les anciens relevés ne détaillent pas les ajouts ou retraits.' },
  'docker-historique': { texte: 'Un changement Docker a été détecté, mais l’historique antérieur ne permet pas d’identifier les applications ou leurs versions.' },
  'docker-autre': { texte: 'Une image Docker a changé hors des images associées aux conteneurs inventoriés ; aucune version d’application n’est identifiable.' },
  'docker-image': { detail: 'maintenanceImage', texte: (detail) => {
    if (!detail) return 'Une image Docker a changé ; les versions ne sont pas identifiables.';
    const [nom, avant, apres] = detail.split('|');
    const semver = (valeur) => /^v?(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})(?:[-+][A-Za-z0-9.-]{1,24})?$/.test(valeur);
    return semver(avant) && semver(apres)
      ? `L’application ${nom} utilise une nouvelle version : ${avant} → ${apres}.`
      : `L’image de ${nom} a changé (${avant} → ${apres}) ; ses versions ne sont pas identifiables.`;
  } },
  'conteneurs-ajoutes': { detail: 'conteneurs', texte: (detail) => 'Applications ajoutées : ' + (detail ? listeConteneurs(detail) : 'détail indisponible') + '.' },
  'conteneurs-retires': { detail: 'conteneurs', texte: (detail) => 'Applications retirées : ' + (detail ? listeConteneurs(detail) : 'détail indisponible') + '.' },
  'conteneurs-etat': { detail: 'conteneurs', texte: (detail) => 'État modifié pour : ' + (detail ? listeConteneurs(detail) : 'application non identifiée') + '.' },
  'conteneurs-modifies': { detail: 'conteneurs', texte: (detail) => 'Application recréée : ' + (detail ? listeConteneurs(detail) : 'application non identifiée') + '.' },
  'conteneurs-historique': { texte: 'La liste des conteneurs diffère, mais les relevés disponibles ne permettent pas d’identifier les ajouts ou retraits.' },
};
const varianteValide = (type, variante) => VARIANTES.includes(variante) ||
  (type === 'freebox' && Object.hasOwn(VARIANTES_FREEBOX, variante)) ||
  Boolean(precise(type, variante)) ||
  (type === 'maintenance' && Object.hasOwn(VARIANTES_MAINTENANCE, variante)) ||
  type.startsWith('echeance-') && Object.hasOwn(VARIANTES_ECHEANCE, variante);
const ALIAS = /^[a-z0-9-]{1,36}$/;
const HEURE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const HEURE_BILAN = /^(?:[01]\d|2[0-3]):[0-5][05]$/;       // pas de 5 minutes
const BILANS_DEFAUT = Object.freeze({ matin: '08:00', soir: '21:00' });
const minutes = (heure) => Number(heure.slice(0, 2)) * 60 + Number(heure.slice(3));

// Heures des bilans : deux au plus, au pas de 5 minutes, au moins une heure d’écart (sur le cercle de 24 h).
export function ecartBilansValide(matin, soir) {
  const ecart = Math.abs(minutes(matin) - minutes(soir));
  return Math.min(ecart, 1440 - ecart) >= 60;
}
const PARIS = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// Historique de 7 jours exactement (décision du propriétaire, 1er décembre 2026) ; plafond disque contre un incident bavard.
export const RETENTION_CENTRE = 7 * 86_400_000;
export const PLAFOND_CENTRE = 10_000;
const RETENTION = RETENTION_CENTRE;
const TYPES_SECURITE = JSON.stringify(SOURCES_NOTIFICATIONS.securite.types);
// Sort Discord d’une entrée : nom de salon (même forme que ALIAS_SUPERVISION) ou raison du non-envoi. Jamais une adresse.
const SORT_DISCORD = /^[a-z][a-z0-9-]{0,31}$/;
const sortDiscordValide = (sort) => typeof sort === 'string' && SORT_DISCORD.test(sort) ? sort : null;

// Pause des envois Discord d’une source pendant une maintenance (la collecte et l’historique continuent).
const DUREES_PAUSE = Object.freeze({ '30min': 1_800_000, '1h': 3_600_000, '4h': 14_400_000, '8h': null });
const PAUSE_MAX = 86_400_000;
const PARIS_COMPLET = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
// Instant UTC de l’heure civile de Paris (année, mois, jour, heure) : décalage relu à cet instant, changement d’heure compris.
function instantParis(annee, mois, jour, heure) {
  const naif = Date.UTC(annee, mois - 1, jour, heure);
  const decalage = (date) => {
    const p = Object.fromEntries(PARIS_COMPLET.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - date;
  };
  return naif - decalage(naif - decalage(naif));
}
export function echeancePause(duree, date) {
  if (typeof duree !== 'string' || !Object.hasOwn(DUREES_PAUSE, duree) || !Number.isSafeInteger(date)) return null;
  if (DUREES_PAUSE[duree] !== null) return date + DUREES_PAUSE[duree];
  const p = Object.fromEntries(PARIS_COMPLET.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  let huit = instantParis(p.year, p.month, p.day, 8);
  if (huit <= date) huit = instantParis(p.year, p.month, p.day + 1, 8);
  return Math.min(huit, date + PAUSE_MAX);
}
export const sourceNotification = (type) => SOURCE_PAR_TYPE[type] ?? null;
// Sort Discord à enregistrer : le salon choisi, sinon la raison de l’absence d’envoi.
export const sortDiscord = (choix) => choix?.alias ?? (choix?.pause ? 'pause' : choix?.silence ? 'silence' : 'aucun');
const reglageDefaut = { autoriser: true, banniere: true, pastille: true, discord: null, alias: null, regroupement: 'auto', gravite: 'info' };

export function decrireSourcesNotifications(typesDisponibles) {
  return Object.entries(SOURCES_NOTIFICATIONS).flatMap(([id, source]) => {
    const types = source.types.filter((type) => typesDisponibles.has(type));
    if (!types.length) return [];
    return [{ id, nom: source.nom, couleur: source.couleur, pastille: types.some((type) => Boolean(TYPES[type][4])),
      types: types.map((type) => ({ id: type, nom: TYPES[type][0], app: TYPES[type][4] ?? null })) }];
  });
}

export function validerAlertesPortail(brut, erreur, aliasAutorises) {
  const objet = (v, cles) => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k) => cles.includes(k));
  const booleen = (v) => v === undefined || typeof v === 'boolean';
  const v = brut ?? {};
  const silence = v.silence ?? {};
  const sources = v.sources ?? {};
  const verifier = (ok) => { if (!ok) erreur('Réglages des notifications invalides.'); };
  verifier((brut === undefined || objet(brut, ['autoriser', 'centre', 'bannieres', 'discord', 'silence', 'sources', 'themes', 'bilans', 'journal', 'applications'])) &&
    ['autoriser', 'centre', 'bannieres', 'discord'].every((cle) => booleen(v[cle])));
  verifier((v.silence === undefined || objet(v.silence, ['actif', 'debut', 'fin'])) && booleen(silence.actif) &&
    ['debut', 'fin'].every((cle) => silence[cle] === undefined || typeof silence[cle] === 'string' && HEURE.test(silence[cle])) &&
    (silence.debut ?? '22:00') !== (silence.fin ?? '07:00'));
  // Les échéances suivent l’interrupteur général du Centre. Aucun réglage de source à migrer.
  const sourcesReglables = Object.keys(SOURCES_NOTIFICATIONS).filter((id) => id !== 'echeances');
  verifier(v.sources === undefined || objet(v.sources, [...sourcesReglables, ...SOURCES_RETIRES]));
  for (const id of SOURCES_RETIRES) {
    const choix = sources[id];
    if (choix === undefined) continue;
    verifier(objet(choix, Object.keys(reglageDefaut)) &&
      ['autoriser', 'banniere', 'pastille'].every((cle) => choix[cle] === undefined || booleen(choix[cle])) &&
      (choix.discord === undefined || choix.discord === null || booleen(choix.discord)) &&
      (choix.alias === undefined || choix.alias === null || typeof choix.alias === 'string' && ALIAS.test(choix.alias)) &&
      (choix.regroupement === undefined || REGROUPEMENTS.includes(choix.regroupement)) &&
      (choix.gravite === undefined || GRAVITES.includes(choix.gravite)));
  }
  const bilansBruts = v.bilans ?? {};
  verifier((v.bilans === undefined || objet(v.bilans, ['matin', 'soir', 'respecterSilence'])) && booleen(bilansBruts.respecterSilence));
  for (const moment of ['matin', 'soir']) {
    const b = bilansBruts[moment];
    verifier(b === undefined || objet(b, ['actif', 'heure']) && booleen(b.actif) &&
      (b.heure === undefined || typeof b.heure === 'string' && HEURE_BILAN.test(b.heure)));
  }
  const bilans = {
    matin: { actif: bilansBruts.matin?.actif !== false, heure: bilansBruts.matin?.heure ?? BILANS_DEFAUT.matin },
    soir: { actif: bilansBruts.soir?.actif !== false, heure: bilansBruts.soir?.heure ?? BILANS_DEFAUT.soir },
    respecterSilence: bilansBruts.respecterSilence === true,
  };
  verifier(ecartBilansValide(bilans.matin.heure, bilans.soir.heure));
  verifier(v.journal === undefined || objet(v.journal, ['actif']) && booleen(v.journal.actif));
  const regles = Object.fromEntries(sourcesReglables.map((id) => {
    const choix = sources[id] ?? {};
    const alias = choix.alias ?? null;
    verifier((sources[id] === undefined || objet(sources[id], Object.keys(reglageDefaut))) &&
      ['autoriser', 'banniere', 'pastille'].every((cle) => booleen(choix[cle])) &&
      (choix.discord === null || booleen(choix.discord)) &&
      (choix.regroupement === undefined || REGROUPEMENTS.includes(choix.regroupement)) &&
      (choix.gravite === undefined || GRAVITES.includes(choix.gravite)) &&
      (alias === null || typeof alias === 'string' && ALIAS.test(alias) && (!aliasAutorises || aliasAutorises.includes(alias))) &&
      (!['securite', 'nouveaux-appareils', SOURCE_ANYCUBIC].includes(id) || alias === null && choix.discord == null) &&
      (choix.discord !== true || alias !== null));
    return [id, {
      autoriser: choix.autoriser !== false, banniere: choix.banniere !== false, pastille: choix.pastille !== false,
      discord: choix.discord ?? null, alias, regroupement: choix.regroupement ?? 'auto', gravite: choix.gravite ?? 'info',
    }];
  }));
  const themes = v.themes ?? {};
  verifier(v.themes === undefined || objet(v.themes, [...Object.keys(THEMES_NOTIFICATIONS), ...THEMES_RETIRES]));
  for (const [id, choix] of Object.entries(themes)) {
    verifier(objet(choix, ['autoriser', 'discord', 'gravite', 'alias']) &&
      booleen(choix.autoriser) && booleen(choix.discord) &&
      (choix.gravite === undefined || GRAVITES.includes(choix.gravite)) &&
      (THEMES_NOTIFICATIONS[id]?.discordDisponible !== false || choix.discord === undefined && choix.alias == null) &&
      (choix.alias === undefined || choix.alias === null || typeof choix.alias === 'string' && ALIAS.test(choix.alias)));
  }
  const applications = v.applications ?? {};
  verifier(v.applications === undefined || objet(v.applications, [...Object.keys(APPLICATIONS), ...APPLICATIONS_RETIRES]));
  for (const [id, choix] of Object.entries(applications)) {
    const obsolete = APPLICATIONS_RETIRES.includes(id);
    verifier(objet(choix, REGLES_APP) && REGLES_APP.every((cle) => choix[cle] === undefined || booleen(choix[cle])) &&
      (obsolete || REGLES_APP.every((cle) => booleen(choix[cle]))));
  }
  const themesActifs = Object.fromEntries(Object.entries(themes).filter(([id]) => !THEMES_RETIRES.includes(id)));
  const applicationsActives = Object.fromEntries(Object.entries(applications).filter(([id]) => !APPLICATIONS_RETIRES.includes(id)));
  return { autoriser: v.autoriser !== false, centre: v.centre !== false, bannieres: v.bannieres !== false,
    discord: v.discord !== false, themes: themesActifs, applications: applicationsActives, bilans, journal: { actif: v.journal?.actif !== false },
    silence: { actif: silence.actif === true, debut: silence.debut ?? '22:00', fin: silence.fin ?? '07:00' }, sources: regles };
}

export function enSilence(reglages, date, gravite = 'info') {
  const silence = reglages?.alertesPortail?.silence;
  if (!silence?.actif || gravite === 'critique') return false;
  const parties = PARIS.formatToParts(date);
  const heure = ['hour', 'minute'].map((type) => parties.find((partie) => partie.type === type).value).join(':');
  return silence.debut < silence.fin ? heure >= silence.debut && heure < silence.fin
    : heure >= silence.debut || heure < silence.fin;
}

export function graviteNotification(type, variante, insisteCritique = false) {
  if (variante === 'retabli' || variante === 'information' || variante === 'test' || (type === 'synology' && variante.startsWith('dsm-'))
    || (type === 'maintenance' && Object.hasOwn(VARIANTES_MAINTENANCE, variante)) || precise(type, variante)?.info) return 'info';
  if (type === 'freebox' && Object.hasOwn(VARIANTES_FREEBOX, variante) && variante !== 'fibre-coupee') return 'info';
  return insisteCritique ? 'critique' : TYPES[type]?.[3] ?? 'info';
}

// Une notification entre au Centre dès qu’elle doit y figurer, s’afficher en bannière ou marquer une app d’une pastille.
export const entreeAuCentre = (choix) => Boolean(choix?.centre || choix?.banniere || choix?.pastille);

export function choixNotification(reglages, type, destinations, { gravite = 'info', test = false, date = Date.now(), ignorerSilence = false, groupeBilan } = {}) {
  if (!Object.hasOwn(SOURCE_PAR_TYPE, type)) return { active: false, centre: false, banniere: false, pastille: false, alias: null };
  const pref = reglages.alertesPortail;
  const choix = pref?.sources?.[SOURCE_PAR_TYPE[type]] ?? reglageDefaut;
  const idTheme = THEME_PAR_TYPE[type];
  const theme = pref?.themes?.[idTheme];
  const active = pref?.autoriser !== false && (theme?.autoriser ?? choix.autoriser) &&
    (test || GRAVITES.indexOf(gravite) >= GRAVITES.indexOf(theme?.gravite ?? choix.gravite));
  const silence = !ignorerSilence && enSilence(reglages, date, gravite);
  const ancien = groupeBilan ? undefined : reglages.supervision?.[type];
  const sec = reglages.notifications;
  const permisAvant = ['connexion', 'refus', 'blocage'].includes(type) ? sec?.[type === 'connexion' ? 'connexion' : 'echecs'] : undefined;
  const permis = theme?.discord ?? choix.discord ?? (ancien?.alias ? ancien.active : permisAvant ?? true);
  const automatique = groupeBilan ? groupeBilan + '-logs' : salonParDefaut(type, gravite);
  const herite = choix.discord === true ? choix.alias : ancien?.active ? ancien.alias : null;
  const groupeNexus = automatique?.startsWith('nexus');
  const adaptables = groupeNexus ? ['nexus', 'dockhand'] : ['synology', 'journaux-synology'];
  const personnalise = herite && !adaptables.includes(herite);
  const alias = Object.hasOwn(theme ?? {}, 'alias') ? theme.alias ?? automatique
    : personnalise ? herite : Object.hasOwn(destinations, automatique) ? automatique : herite ?? automatique;
  const application = applicationNotification(type);
  const app = pref?.applications?.[application];
  const autoriseApp = active && app?.autoriser !== false;
  return { active: Boolean(active), centre: Boolean(autoriseApp && app?.centre !== false && pref?.centre !== false),
    banniere: Boolean(autoriseApp && app?.banniere !== false && choix.banniere && pref?.bannieres !== false && !silence),
    pastille: Boolean(autoriseApp && application && (app?.pastille ?? (choix.pastille && pref?.centre !== false))),
    alias: active && THEMES_NOTIFICATIONS[idTheme]?.discordDisponible !== false && permis && pref?.discord !== false &&
      !silence && Object.hasOwn(destinations, alias) ? alias : null, silence };
}

export function presenterNotifications(entrees, reglages, date = Date.now()) {
  return entrees.flatMap((entree) => {
    const pref = reglages.alertesPortail;
    const source = SOURCE_PAR_TYPE[entree.type];
    const choix = pref?.sources?.[source] ?? reglageDefaut;
    const application = applicationNotification(entree.type);
    const app = pref?.applications?.[application];
    const actif = app?.autoriser !== false && pref?.autoriser !== false &&
      (pref?.themes?.[THEME_PAR_TYPE[entree.type]]?.autoriser ?? choix.autoriser);
    const centre = app?.autoriser !== false && app?.centre !== false && pref?.centre !== false;
    const banniere = Boolean(actif && app?.banniere !== false && pref?.bannieres !== false && choix.banniere && entree.banniere && !enSilence(reglages, date, entree.gravite));
    const pastille = actif && (app?.pastille ?? (choix.pastille && pref?.centre !== false)) ? application : null;
    return centre || banniere || pastille ? [{ ...entree, centre, source, nomSource: SOURCES_NOTIFICATIONS[source].nom,
      regroupement: choix.regroupement, banniere, app: pastille }] : [];
  });
}

export function texteNotification(type, variante, gravite, nomAppareil) {
  const [, incident, retabli, , , information] = TYPES[type];
  if (type === 'freebox' && Object.hasOwn(VARIANTES_FREEBOX, variante)) return VARIANTES_FREEBOX[variante];
  const message = messageNotification(type, variante, nomAppareil);
  if (message) return message;
  if (type === 'maintenance' && Object.hasOwn(VARIANTES_MAINTENANCE, variante)) {
    const entree = VARIANTES_MAINTENANCE[variante];
    const detail = detailNotification(type, variante, nomAppareil);
    return typeof entree.texte === 'function' ? entree.texte(detail) : entree.texte;
  }
  if (type === 'nouvel-appareil' && nomAppareil) return 'Nouvel appareil : ' + nomAppareil;
  if (Object.hasOwn(VARIANTES_ECHEANCE, variante)) return VARIANTES_ECHEANCE[variante];
  if (variante === 'test') return 'Notification de test.';
  if (variante === 'retabli') return retabli;
  if (variante === 'information') return information ?? incident;
  return type === 'vigilance' && gravite === 'critique' ? 'Vigilance rouge dans le département suivi.' : incident;
}

export function creerCentreNotifications(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS centre_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, variante TEXT NOT NULL,
    gravite TEXT NOT NULL, date INTEGER NOT NULL, banniere INTEGER NOT NULL, lu INTEGER NOT NULL DEFAULT 0, nom_appareil TEXT
  ) STRICT`);
  const colonnes = new Set(db.prepare('PRAGMA table_info(centre_notifications)').all().map(({ name }) => name));
  if (!colonnes.has('nom_appareil')) {
    db.exec('ALTER TABLE centre_notifications ADD COLUMN nom_appareil TEXT');
  }
  if (!colonnes.has('incident')) db.exec('ALTER TABLE centre_notifications ADD COLUMN incident INTEGER');
  // Entrée coupée dans Réglages : gardée dans l’historique, absente du volet, des bannières et des pastilles.
  if (!colonnes.has('masquee')) db.exec('ALTER TABLE centre_notifications ADD COLUMN masquee INTEGER NOT NULL DEFAULT 0');
  if (!colonnes.has('discord')) db.exec('ALTER TABLE centre_notifications ADD COLUMN discord TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS centre_notifications_date ON centre_notifications (date, id)');
  // L’ancien déclencheur coupait à 200 lignes : il est remplacé par le plafond disque.
  const declencheur = db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='centre_notifications_borner'").get()?.sql ?? '';
  if (!declencheur.includes('OFFSET ' + PLAFOND_CENTRE)) {
    db.exec(`DROP TRIGGER IF EXISTS centre_notifications_borner;
    CREATE TRIGGER centre_notifications_borner AFTER INSERT ON centre_notifications
    BEGIN
      DELETE FROM centre_notifications WHERE id IN (
        SELECT id FROM centre_notifications ORDER BY date DESC, id DESC LIMIT -1 OFFSET ${PLAFOND_CENTRE}
      );
    END`);
  }
  const incidentValide = (type, id) => type.startsWith('service-') && Number.isSafeInteger(id) && id > 0;
  db.exec(`CREATE TABLE IF NOT EXISTS centre_anycubic_vus (cle TEXT PRIMARY KEY, date INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS centre_anycubic_vus_date ON centre_anycubic_vus (date)`);
  // Garder la trace jusqu’à expiration même après un effacement manuel dans le Centre.
  const oublierAnycubic = db.prepare('DELETE FROM centre_anycubic_vus WHERE date <= ?');
  const noterAnycubic = db.prepare('INSERT OR IGNORE INTO centre_anycubic_vus (cle, date) VALUES (?, ?)');
  const vif = db.prepare('DELETE FROM centre_notifications WHERE date <= ?');
  const ajouter = db.prepare('INSERT INTO centre_notifications (type, variante, gravite, date, banniere, nom_appareil, incident, masquee, discord) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const recente = db.prepare('SELECT id FROM centre_notifications WHERE type=? AND variante=? AND nom_appareil IS ? AND date>=? ORDER BY date DESC, id DESC LIMIT 1');
  const tout = db.prepare('SELECT * FROM centre_notifications ORDER BY date DESC, id DESC LIMIT ?');
  const sortDiscord = db.prepare('UPDATE centre_notifications SET discord=? WHERE type=? AND date=? AND discord IS NULL');
  const marquerPlusieurs = db.prepare('UPDATE centre_notifications SET lu=1 WHERE id IN (SELECT value FROM json_each(?))');
  const liste = db.prepare('SELECT * FROM centre_notifications WHERE masquee=0 ORDER BY date DESC, id DESC LIMIT 200');
  const marquer = db.prepare('UPDATE centre_notifications SET lu=1 WHERE id=?');
  // Les alertes de sécurité ne partent qu’avec la purge des 7 jours, jamais par un effacement manuel.
  const effacer = db.prepare('DELETE FROM centre_notifications WHERE id<=? AND type NOT IN (SELECT value FROM json_each(?))');
  const effacerSelection = db.prepare('DELETE FROM centre_notifications WHERE id IN (SELECT value FROM json_each(?)) AND type NOT IN (SELECT value FROM json_each(?))');
  const purger = (date) => {
    oublierAnycubic.run(date - RETENTION);
    return vif.run(date - RETENTION);
  };
  // Le détail relu est validé de nouveau : une base modifiée à la main n’affiche rien d’inattendu.
  function convertir({ id, type, variante, gravite, date, banniere, lu, nom_appareil: nomAppareil, incident }) {
    if (!Object.hasOwn(TYPES, type) || !varianteValide(type, variante) || !GRAVITES.includes(gravite)) return null;
    const titre = titreNotification(type, variante, nomAppareil);
    const texte = texteNotification(type, variante, gravite, nomAppareil);
    return { id, type, titre, texte, date, gravite, banniere: Boolean(banniere), lu: Boolean(lu),
      ...(incidentValide(type, incident) && { incident }) };
  }
  return {
    purger,
    ajouter({ type, variante, gravite, date, banniere, nomAppareil = null, detail = null, incident, masquee = false, discord = null }) {
      if (!Object.hasOwn(TYPES, type) || !varianteValide(type, variante) || !GRAVITES.includes(gravite) ||
        !Number.isSafeInteger(date) || date < 0) return null;
      purger(date);
      // nom_appareil : nom réseau d’un nouvel appareil, ou détail validé d’une notification précise (conteneur, baie, nombre…).
      const precision = type === 'nouvel-appareil' ? nomAppareil : detailNotification(type, variante, detail);
      const { lastInsertRowid } = ajouter.run(type, variante, gravite, date, Number(banniere === true), precision,
        incidentValide(type, incident) ? incident : null, Number(masquee === true), sortDiscordValide(discord));
      return Number(lastInsertRowid);
    },
    dejaRecente({ type, variante, detail = null, date, fenetre = 5 * 60_000 }) {
      if (!Object.hasOwn(TYPES, type) || !varianteValide(type, variante) || !Number.isSafeInteger(date) || date < 0
        || !Number.isSafeInteger(fenetre) || fenetre < 0) return false;
      const precision = type === 'nouvel-appareil' ? null : detailNotification(type, variante, detail);
      return Boolean(recente.get(type, variante, precision, Math.max(0, date - fenetre)));
    },
    importerAnycubic(evenements, maintenant, reglages) {
      if (!Array.isArray(evenements) || !evenements.length || evenements.length > 20) return;
      db.exec('SAVEPOINT import_anycubic');
      try {
        purger(maintenant);
        for (const evenement of evenements) {
          if (typeof evenement?.cle !== 'string' || !/^[a-f0-9]{64}$/.test(evenement.cle) ||
              typeof evenement.resultat !== 'string' || typeof evenement.date !== 'string') continue;
          const type = 'anycubic-' + evenement.resultat;
          const date = Date.parse(evenement.date);
          if (!Object.hasOwn(TYPES_ANYCUBIC, type) || !Number.isSafeInteger(date) ||
              date <= maintenant - RETENTION || date > maintenant) continue;
          if (!noterAnycubic.run(evenement.cle, date).changes) continue;
          const gravite = TYPES_ANYCUBIC[type][3];
          const choix = choixNotification(reglages, type, {}, { gravite, date: maintenant });
          ajouter.run(type, 'incident', gravite, date, Number(choix.banniere), null, null,
            Number(!entreeAuCentre(choix)), null);
        }
      } catch (erreur) {
        db.exec('ROLLBACK TO import_anycubic');
        throw erreur;
      } finally {
        db.exec('RELEASE import_anycubic');
      }
    },
    lire(date) {
      purger(date);
      return liste.all().flatMap((ligne) => {
        const entree = convertir(ligne);
        return entree ? [entree] : [];
      });
    },
    // Historique de l’app : toutes les entrées des 7 jours, masquées comprises, avec leur source et leur sort Discord.
    historique(date) {
      purger(date);
      return tout.all(PLAFOND_CENTRE).flatMap((ligne) => {
        const entree = convertir(ligne);
        if (!entree) return [];
        const source = SOURCE_PAR_TYPE[ligne.type];
        return [{ ...entree, source, nomSource: SOURCES_NOTIFICATIONS[source].nom, securite: source === 'securite', masquee: ligne.masquee === 1,
          discord: sortDiscordValide(ligne.discord), ...(source === SOURCE_ANYCUBIC && { discordDisponible: false }) }];
      });
    },
    noterDiscord: (type, date, sort) => {
      const valeur = sortDiscordValide(sort);
      if (valeur && Number.isSafeInteger(date)) sortDiscord.run(valeur, type, date);
    },
    marquerSelection: (ids) => marquerPlusieurs.run(JSON.stringify(ids)),
    marquer: (id) => marquer.run(id),
    effacer: (id) => effacer.run(id, TYPES_SECURITE),
    effacerSelection: (ids) => effacerSelection.run(JSON.stringify(ids), TYPES_SECURITE),
  };
}
