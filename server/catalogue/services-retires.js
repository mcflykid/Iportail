import { createHash } from 'node:crypto';
import { SERVICES_RETIRES_DU_PORTAIL } from '../../web/public/services-modele.js';

// Écarte les anciennes fiches importées et permet aux widgets enregistrés de signaler le retrait.
export const SERVICES_RETIRES = new Set([
  'adguard', 'audiobookshelf', 'authentik', 'bazarr', 'deluge', 'emby', 'frigate', 'gatus',
  'glances', 'gotify', 'mealie', 'netdata', 'nextcloud', 'nginx-proxy-manager', 'nzbget',
  'octoprint', 'pihole', 'portainer', 'prometheus', 'proxmox', 'sabnzbd', 'syncthing',
  'tailscale', 'traefik', 'uptimekuma',
  ...SERVICES_RETIRES_DU_PORTAIL,
  'homeassistant', 'home-assistant', 'homebridge', 'navidrome', 'readarr', 'speedtest',
]);

// Même nom de variable pour la Boutique et la lecture des anciens coffres.
export const cleCoffreBoutique = (id) => 'BOUTIQUE_' + createHash('sha256').update(id).digest('hex').slice(0, 20).toUpperCase() + '_TOKEN';
