import { FORMATS_APPAREILS_SIGNEES } from './widgets-variantes.js';

// Registre unique des « natures » et des « familles » (importé par le serveur ET par le navigateur : aucune dépendance au DOM).
//
// NATURE = ce qu'il faut pour brancher la chose (et donc ce que la Boutique demande dans « Obtenir ») :
//   service  : une adresse et une clé d'accès (Plex, Sonarr, qBittorrent…)
//   conteneur: seulement le nom du conteneur Docker (Cloudflare, Dockhand, le portail…)
//   materiel : un appareil du réseau ou un compte, jamais de nom Docker (Freebox, imprimante, Xbox, PlayStation, Apple TV…)
// FAMILLE = où la chose se range à l'écran (galerie « Ajouter », Boutique, bibliothèque d'apps). Une seule liste pour tout le portail.
// Pour ajouter un nouveau service ou appareil : le déclarer ici (nature et famille), le reste du code lit ce registre.
export const NATURES = Object.freeze({
  service: { libelle: 'Service', demande: ['adresse', 'cle'] },
  conteneur: { libelle: 'Conteneur', demande: ['conteneur'] },
  materiel: { libelle: 'Matériel', demande: ['appareil'] },
});
export const FAMILLES = Object.freeze(['Médias', 'Automatisation', 'Maison', 'Appareils', 'Serveur Nexus', 'Utilitaires']);

export const FORMATS_MACHINES = [[4, 2], [4, 4], [4, 6]];
const FORMATS_APPAREIL = [[2, 2], [4, 2]];
const FORMATS_APPAREIL_GRAND = [...FORMATS_APPAREIL, [4, 4]];
export const APPAREILS_MULTIMEDIAS = Object.freeze(['playstation', 'xbox', 'appletv']);
export const formatsAppareil = (id) => Object.hasOwn(FORMATS_APPAREILS_SIGNEES, id) ? FORMATS_APPAREILS_SIGNEES[id]
  : id === 'appletv' ? FORMATS_APPAREIL_GRAND : FORMATS_APPAREIL;
// Sonarr et Radarr : plus d'Énorme (4 × 6) depuis le 25 novembre 2026 ; les anciens 4 × 6 sont ramenés à 4 × 4 (server/disposition.js).
const FORMATS_ARR = [[2, 2], [4, 2], [4, 4]];
export const FORMATS_SERVICES = Object.freeze({
  sonarr: FORMATS_ARR, radarr: FORMATS_ARR, prowlarr: [[2, 2], [4, 2]],
  seerr: [[2, 2], [4, 2], [4, 4]], qbittorrent: [[4, 2], [4, 4], [4, 6]],
  gluetun: [[2, 2], [4, 2]], cloudflared: [[4, 2]],   // Gluetun : Petit ajouté le 25 novembre 2026
});
// Services sans format propre qui existent aussi en Petit depuis le 25 novembre 2026 (demande du propriétaire), comme les autres
// widgets de conteneur : en petit, le widget montre les mesures du conteneur (processeur, mémoire, réseau).
export const SERVICES_PETIT_ET_MOYEN = Object.freeze(['dockhand', 'kavita', 'posterizarr', 'tautulli']);
export const SERVICES_RICHES = Object.freeze(['sonarr', 'radarr', 'prowlarr', 'seerr']);
// Ces intégrations ne proposent plus d’accès ni d’icône dans le portail.
export const SERVICES_RETIRES_DU_PORTAIL = Object.freeze([
  'transmission', 'beszelagent', 'scrutiny', 'lidarr', 'immich', 'jellyfin', 'komga', 'grafana', 'freshrss',
]);
export const SERVICES_DOCKER_SEUL = Object.freeze(['beszel', 'crossseed', 'filebrowser', 'homeassistant']);
export const MESURES_WIDGET = Object.freeze({
  toutes: 'Service et conteneur',
  service: 'Service seulement',
  conteneur: 'Conteneur seulement',
});
export const MESURES_WIDGET_DEFAUT = 'toutes';

const MATERIEL = new Set(['synology', 'freebox', 'imprimante', 'playstation', 'xbox', 'appletv', 'netgear', 'hue', 'imprimante3d', 'ace', 'enedis']);
export const natureDe = (id) => (id === 'prive-machines' || MATERIEL.has(id) ? 'materiel' : id === 'conteneur' ? 'conteneur' : 'service');
export const serviceSansDocker = (service) => natureDe(service) === 'materiel';   // ancien nom, conservé pour le code existant

// Famille d'un service ou d'un widget : d'abord par identifiant, sinon d'après l'ancienne catégorie du catalogue.
const PAR_ID = Object.freeze({
  plex: 'Médias', kavita: 'Médias', tautulli: 'Médias', seerr: 'Médias', agregarr: 'Médias', posterizarr: 'Médias',
  lecture: 'Médias', sorties: 'Médias', 'media-recents': 'Médias', 'media-livres': 'Médias', 'media-classement': 'Médias', 'media-historique': 'Médias',
  sonarr: 'Automatisation', radarr: 'Automatisation', prowlarr: 'Automatisation', profilarr: 'Automatisation', qbittorrent: 'Automatisation', gluetun: 'Automatisation',
  homeassistant: 'Maison', hue: 'Maison', enedis: 'Maison', 'prive-lumieres': 'Maison', 'prive-camera': 'Maison', 'prive-consommation': 'Maison',
  freebox: 'Appareils', synology: 'Appareils', imprimante: 'Appareils', playstation: 'Appareils', xbox: 'Appareils', appletv: 'Appareils', netgear: 'Appareils',
  'prive-actualites': 'Médias', 'prive-activite': 'Maison', 'prive-reseau': 'Appareils', 'prive-imprimante3d': 'Appareils', 'prive-ace': 'Appareils',
  conteneur: 'Serveur Nexus', 'prive-conteneurs': 'Serveur Nexus', 'prive-serveur': 'Serveur Nexus', 'prive-machines': 'Serveur Nexus', disques: 'Serveur Nexus',
  horloge: 'Utilitaires', meteo: 'Utilitaires',
  crossseed: 'Automatisation', 'prive-telechargements': 'Automatisation',
  'prive-lectures': 'Médias',
  imprimante3d: 'Appareils', ace: 'Appareils', 'prive-appareil': 'Appareils',
  beszel: 'Serveur Nexus', cloudflared: 'Serveur Nexus', dockhand: 'Serveur Nexus', filebrowser: 'Serveur Nexus',
  'prive-conteneur': 'Serveur Nexus', 'prive-catalogue': 'Serveur Nexus', 'prive-service': 'Serveur Nexus',
});
const PAR_CATEGORIE = Object.freeze({
  Médias: 'Médias', Automatisation: 'Automatisation', Téléchargements: 'Automatisation', Domotique: 'Maison', Appareils: 'Appareils',
  Réseau: 'Appareils', Atelier: 'Appareils', Infrastructure: 'Serveur Nexus', Supervision: 'Serveur Nexus', Utilitaires: 'Utilitaires',
});
export function familleDe(id, categorie = '') {
  if (Object.hasOwn(PAR_ID, id)) return PAR_ID[id];
  if (String(id).startsWith('prive-stats-')) return id.endsWith('freebox') || id.includes('buse') || id.includes('plateau') || id.includes('ace') || id.endsWith('equipements') ? 'Appareils' : 'Serveur Nexus';
  return Object.hasOwn(PAR_CATEGORIE, categorie) ? PAR_CATEGORIE[categorie] : 'Serveur Nexus';
}

// Une app dont l'adresse est sur le réseau local (box, NAS, imprimante, routeur NetGear, Dockhand…) ne peut jamais figurer en public :
// ni sur une page publique, ni dans le dock, ni dans un dossier public, et elle n'est jamais publiée (décision du propriétaire, 24 novembre 2026).
export function adresseLocale(href) {
  try {
    const h = new URL(href).hostname.toLowerCase();
    return /^(10\.|192\.168\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === 'localhost' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa') || !h.includes('.');
  } catch { return false; }
}
