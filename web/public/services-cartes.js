import { MESURES_WIDGET_DEFAUT, serviceSansDocker } from './services-modele.js';

// Identifiants fermés, communs aux sondes, aux notifications et aux cartes.
export const SERVICES_SUIVIS = Object.freeze({
  plex: 'Plex', kavita: 'Kavita', sonarr: 'Sonarr', radarr: 'Radarr', prowlarr: 'Prowlarr',
  seerr: 'Seerr', tautulli: 'Tautulli', qbittorrent: 'qBittorrent', cloudflare: 'Cloudflare',
  homeassistant: 'Home Assistant', synology: 'Synology', freebox: 'Freebox', imprimante: 'Imprimante',
});

const PAR_TYPE = {
  lecture: 'plex', 'media-recents': 'plex', 'media-classement': 'plex', 'media-historique': 'plex',
  'media-livres': 'kavita', 'prive-lectures': 'plex', 'prive-telechargements': 'qbittorrent',
};

export const estPetitConteneur = ({ w, h }) => w === 2 && h === 2;
export const estMoyenArr = ({ w, h }, service) => w === 4 && h === 2 && ['sonarr', 'radarr'].includes(service);

export function afficheService(carte, emplacement, avecDocker) {
  if (!avecDocker) return true;
  const choix = carte.config.mesures ?? MESURES_WIDGET_DEFAUT;
  return choix === 'service' || choix === 'toutes' && emplacement.w >= 4;
}

export function afficheMesuresService(carte, emplacement, avecDocker) {
  return !(avecDocker && estPetitConteneur(emplacement))
    && (avecDocker && estMoyenArr(emplacement, carte.config.service) || afficheService(carte, emplacement, avecDocker));
}

export function serviceDeCarte(carte, emplacement) {
  const { type, config = {} } = carte ?? {};
  let id = Object.hasOwn(PAR_TYPE, type) ? PAR_TYPE[type] : null;
  if (type === 'prive-appareil') id = config.appareil;
  if (type === 'prive-conteneur' || type === 'prive-catalogue') {
    const avecDocker = Boolean(config.conteneur) && !serviceSansDocker(config.service);
    if (avecDocker && (!emplacement || !afficheMesuresService(carte, emplacement, true))) return null;
    id = config.service === 'cloudflared' ? 'cloudflare' : config.service;
  }
  if (type === 'disques' && config.source === 'synology') id = 'synology';
  return id !== 'homeassistant' && Object.hasOwn(SERVICES_SUIVIS, id) ? id : null;
}

export function cartesDuService(disposition, service) {
  const ids = new Set();
  for (const { elements } of disposition.pages) for (const emplacement of elements) {
    const { type, id } = emplacement;
    const widgets = type === 'widget' ? [id] : type === 'pile' ? (disposition.piles[id]?.widgets ?? []) : [];
    for (const widget of widgets) if (serviceDeCarte(disposition.widgets[widget], emplacement) === service) ids.add(widget);
  }
  return [...ids];
}
