import { el, urlIcone } from './dom.js';

const baseTV = '/assets/icons-v2/divers/tv';
const dossierApps = '/assets/icons-v2/apps/';
const dossierAncien = '/assets/icons/';
export const ICONE_TV = baseTV + '.png';
const FICHIERS_TV = /^\/assets\/icons-v2\/divers\/tv(?:-sombre)?(?:-180)?\.png$/;
const FICHIERS_APPLE_TV = /^\/assets\/(?:icons(?:-v2)?\/appletv\.svg|icons-v2\/apps\/appletv(?:-sombre)?(?:-180)?\.png)$/;

// Apps natives et système dont la tuile est un PNG de la famille Iportail : identifiant → dossier de assets/icons-v2.
// Chacune a ses quatre fichiers (clair/sombre, 1024 et 180). Sans image chargée, le tracé SVG de la tuile reste affiché.
export const ICONES_SYSTEME = Object.freeze({
  reglages: 'systeme', bibliotheque: 'systeme', fichiers: 'systeme', maison: 'systeme', actualites: 'systeme', calendrier: 'systeme',
  freebox: 'apps', synology: 'apps', hp: 'apps', guide: 'apps', appstore: 'apps',
  appletv: 'apps', atelier3d: 'apps', playstation: 'apps', serveur: 'apps', xbox: 'apps', meteo: 'apps', horloge: 'apps',
  notifications: 'apps', airvpn: 'apps', musique: 'apps',
});

export function cheminIconeSysteme(id, sombre, dossier) {
  const icone = id === 'electricite' ? 'maison' : id;   // l’énergie réutilise l’icône Maison
  return urlIcone(`/assets/icons-v2/${dossier ?? ICONES_SYSTEME[icone] ?? 'systeme'}/${icone}${sombre ? '-sombre' : ''}-180.png`);
}

// Le premier fichier d’origine sert aussi de secours à une icône choisie dans l’éditeur.
export const ICONES_APPS = Object.freeze({
  plex: ['Plex', 'plex.png'],
  kavita: ['Kavita', 'kavita.svg'],
  seerr: ['Seerr', 'seerr.svg', 'jellyseerr.svg'],
  qbittorrent: ['qBittorrent', 'qbittorrent.svg'],
  tautulli: ['Tautulli', 'tautulli.svg'],
  prowlarr: ['Prowlarr', 'prowlarr.svg'],
  sonarr: ['Sonarr', 'sonarr.svg'],
  radarr: ['Radarr', 'radarr.svg'],
  profilarr: ['Profilarr', 'profilarr.svg'],
  'profilarr-parser': ['Profilarr Parser'],
  'cross-seed': ['Cross-seed'],
  imagemaid: ['ImageMaid'],
  flaresolverr: ['FlareSolverr'],
  agregarr: ['Agregarr', 'agregarr.svg'],
  posterizarr: ['Posterizarr', 'posterizarr.svg'],
  synology: ['Synology', 'synology.svg'],
  freebox: ['Freebox', 'freebox.svg'],
  hp: ['HP DeskJet', 'hp.svg'],
  netgear: ['NetGear', 'netgear.svg'],
  dockhand: ['Dockhand', 'dockhand.svg'],
  'audiobookshelf': ['Audiobookshelf', 'audiobookshelf.svg'],
  'bazarr': ['Bazarr', 'bazarr.svg'],
  'beszel': ['Beszel', 'beszel.svg'],
  'cloudflared': ['Cloudflare Tunnel', 'cloudflared.svg'],
  'filebrowser': ['File Browser', 'filebrowser.svg'],
  'freshrss': ['FreshRSS', 'freshrss.svg'],
  'frigate': ['Frigate', 'frigate.svg'],
  'gluetun': ['Gluetun', 'gluetun.svg'],
  'gotify': ['Gotify', 'gotify.png'],
  'healthchecks': ['Healthchecks', 'healthchecks.svg'],
  'immich': ['Immich', 'immich.svg'],
  'jellyfin': ['Jellyfin', 'jellyfin.svg'],
  'lidarr': ['Lidarr', 'lidarr.svg'],
  'nginx-proxy-manager': ['NGINX Proxy Manager', 'nginx-proxy-manager.svg'],
  'pihole': ['Pi-hole', 'pihole.svg'],
  'portainer': ['Portainer', 'portainer.svg'],
  'speedtest': ['Speedtest', 'speedtest.png'],
  'syncthing': ['Syncthing', 'syncthing.svg'],
  'traefik': ['Traefik', 'traefik.svg'],
  'uptimekuma': ['Uptime Kuma', 'uptimekuma.svg'],
});

export const choixIconesGenerees = Object.entries(ICONES_APPS)
  .filter(([id]) => id !== 'gluetun')
  .map(([id, [nom]]) => ({ chemin: dossierApps + id + '.png', nom, groupe: 'Apps' }));
const variantesApps = new Map(Object.keys(ICONES_APPS).flatMap((id) => ['', '-180', '-sombre', '-sombre-180'].map(
  (suffixe) => [dossierApps + id + suffixe + '.png', id],
)));

// Ces chemins historiques gardent leur dessin dédié même pour un raccourci renommé.
const aliasVersId = new Map(Object.entries({ 'jellyseerr.svg': 'seerr', 'plex.png': 'plex' })
  .flatMap(([nom, id]) => [[dossierAncien + nom, id], ['/assets/icons-v2/' + nom, id]]));

// Les anciens raccourcis de Plex, Kavita et Seerr gardent le grand PNG dédié en repli.
const REDESSINEES = new Set(['plex', 'kavita', 'seerr']);
const repli = (id, ancien) => (!ICONES_APPS[id][1] || REDESSINEES.has(id) ? dossierApps + id + '.png' : ancien);

const DOSSIERS = 'bleu|gris|jaune|orange|rose|rouge|vert|violet';
const FAMILLES = 'appareils|automatisation|maison|medias|serveur|utilitaires';
const FICHIER_DOSSIER = new RegExp(`^/assets/icons-v2/dossiers/(${DOSSIERS})(?:-sombre)?(?:-180)?\\.(?:svg|png)$`);
const FICHIER_FAMILLE = new RegExp(`^/assets/icons-v2/familles/(${FAMILLES})(?:-sombre)?(?:-180)?\\.(?:svg|png)$`);
const FICHIER_DIVERS = /^\/assets\/(?:icons|icons-v2)(?:\/divers)?\/(hue|imprimante|prive-camera|portail)(?:-sombre)?(?:-180)?\.(?:svg|png)$/;

// Logos retirés à la demande du propriétaire (#725). Les dispositions enregistrées gardent leurs chemins :
// ils mènent au dessin générique de leur famille, jamais à une image cassée.
export const ICONES_RETIREES = Object.freeze({
  'adguard-home': 'automatisation', homeassistant: 'maison', 'home-assistant': 'maison',
  komga: 'medias', octoprint: 'appareils', prometheus: 'serveur', proxmox: 'serveur',
  emby: 'medias', grafana: 'serveur', nextcloud: 'utilitaires',
});
const FICHIER_RETIRE = new RegExp(`^/assets/(?:icons|icons-v2)(?:/apps)?/(${Object.keys(ICONES_RETIREES).join('|')})(-sombre)?(-180)?\\.(svg|png)$`);

export function iconeRemplacee(chemin) {
  const [, id, sombre = '', petit = '', format] = FICHIER_RETIRE.exec(chemin) ?? [];
  return id ? `/assets/icons-v2/familles/${ICONES_RETIREES[id]}${format === 'png' ? sombre + petit : ''}.${format}` : chemin;
}

function varianteNavigation(demande) {
  const chemin = iconeRemplacee(demande);
  const dossier = FICHIER_DOSSIER.exec(chemin);
  const famille = FICHIER_FAMILLE.exec(chemin);
  const divers = FICHIER_DIVERS.exec(chemin);
  if (dossier || famille) {
    const base = `/assets/icons-v2/${dossier ? 'dossiers' : 'familles'}/${(dossier || famille)[1]}`;
    return { base, secours: base + '.svg' };
  }
  if (divers) {
    const id = divers[1];
    return { base: '/assets/icons-v2/divers/' + id, secours: '/assets/icons-v2/' + id + (id === 'portail' ? '.png' : '.svg') };
  }
  return null;
}

function varianteApp(chemin, id, catalogue = false) {
  // Les quatre fichiers de TV sont la même icône : un ancien chemin vers un format ou un thème suit le thème courant.
  if (typeof chemin === 'string' && FICHIERS_TV.test(chemin)) return { base: baseTV, secours: ICONE_TV };
  if (typeof chemin === 'string' && FICHIERS_APPLE_TV.test(chemin)) {
    return { base: dossierApps + 'appletv', secours: dossierAncien + 'appletv.svg' };
  }
  const navigation = typeof chemin === 'string' && varianteNavigation(chemin);
  if (navigation) return { ...navigation, secoursDirect: true };
  const alias = aliasVersId.get(chemin);
  if (alias) return { base: dossierApps + alias, secours: repli(alias, dossierAncien + ICONES_APPS[alias][1]) };
  const choisie = variantesApps.get(chemin);
  if (choisie) return { base: dossierApps + choisie, secours: repli(choisie, dossierAncien + ICONES_APPS[choisie][1]) };
  if (!Object.hasOwn(ICONES_APPS, id)) return null;
  const [, ...anciens] = ICONES_APPS[id];
  // La substitution est réservée aux icônes d’origine. Une autre icône choisie reste prioritaire.
  const origine = anciens.some((nom) => chemin === dossierAncien + nom || chemin === '/assets/icons-v2/' + nom);
  if (catalogue || origine) {
    return { base: dossierApps + id, secours: repli(id, chemin || dossierAncien + anciens[0]) };
  }
  return null;
}

// Image demandée si le petit format échoue (ou chemin d’origine hors famille).
export function cheminSecoursApp(chemin, id, catalogue = false) {
  return urlIcone(varianteApp(chemin, id, catalogue)?.secours ?? chemin);
}

const petitFormat = (variante, sombre) => urlIcone(variante.base + (sombre ? '-sombre' : '') + '-180.png');

export function cheminIconeApp(chemin, sombre, id) {
  const variante = varianteApp(chemin, id);
  return variante ? petitFormat(variante, sombre) : urlIcone(chemin);
}

const modeSombre = () => document.body.dataset.icones === 'sombre' ||
  (document.body.dataset.icones !== 'clair' && document.body.classList.contains('sombre'));
let observateurIconesSysteme;

export function imageIconeSysteme(id, attributs = {}, dossier) {
  const image = el('img', {
    'data-icone-systeme': id, 'data-dossier-icone': dossier, alt: '', width: 180, height: 180, draggable: 'false', decoding: 'async', ...attributs,
  });
  const sombre = modeSombre();
  image.src = cheminIconeSysteme(id, sombre, dossier);
  if (!observateurIconesSysteme) {
    // Le thème peut changer sans reconstruire les lanceurs ni les fenêtres ouvertes.
    let dernierTheme = sombre;
    observateurIconesSysteme = new MutationObserver(() => {
      const sombre = modeSombre();
      if (sombre === dernierTheme) return;
      dernierTheme = sombre;
      for (const img of document.querySelectorAll('img[data-icone-systeme]')) {
        img.src = cheminIconeSysteme(img.dataset.iconeSysteme, sombre, img.dataset.dossierIcone);
      }
    });
    observateurIconesSysteme.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-icones'] });
  }
  return image;
}

const rendus = new WeakMap();
let observateur;

// Icône d’une app pour l’en-tête d’un widget (choix du propriétaire, 1er décembre 2026) : les petits formats du catalogue,
// versionnés par empreinte, en clair et en sombre. Apps natives (ICONES_SYSTEME) d’abord, puis apps tierces (ICONES_APPS).
export function cheminsIconeApp(id) {
  if (id === 'electricite' || Object.hasOwn(ICONES_SYSTEME, id)) return { clair: cheminIconeSysteme(id, false), sombre: cheminIconeSysteme(id, true) };
  if (Object.hasOwn(ICONES_APPS, id)) {
    const variante = varianteApp(null, id, true);
    return variante && { clair: petitFormat(variante, false), sombre: petitFormat(variante, true) };
  }
  return null;
}

export function imageIconeApp(chemin, attributs = {}, { id, catalogue, surVariante } = {}) {
  const variante = varianteApp(chemin, id, catalogue);
  const image = el('img', { alt: '', draggable: 'false', decoding: 'async', ...attributs });
  if (!variante) {
    if (chemin) image.src = urlIcone(chemin);
    return image;
  }

  let demandee;
  let replis = [];
  image.addEventListener('error', () => {
    const secours = replis.shift();
    if (!secours) return;
    surVariante?.(secours.startsWith(variante.base) || variante.base === baseTV, image);
    image.src = secours;
  });
  const afficher = (sombre) => {
    const src = petitFormat(variante, sombre);
    if (src === demandee) return;
    demandee = src;
    const grand = variante.base + (sombre ? '-sombre' : '') + '.png';
    const chemins = variante.secoursDirect ? [variante.secours] : [grand, variante.secours, dossierAncien + 'portail.png'];
    replis = [...new Set(chemins.map(urlIcone))];
    surVariante?.(true, image);
    image.src = src;
  };
  image.setAttribute('data-icone-app', variante.base + '.png');
  rendus.set(image, afficher);
  afficher(modeSombre());
  if (!observateur) {
    // Le thème peut changer sans reconstruire l’accueil, le dock ou la bibliothèque.
    observateur = new MutationObserver(() => {
      const sombre = modeSombre();
      for (const img of document.querySelectorAll('img[data-icone-app]')) rendus.get(img)?.(sombre);
    });
    observateur.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-icones'] });
  }
  return image;
}
