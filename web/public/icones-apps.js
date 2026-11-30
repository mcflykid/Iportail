import { el } from './dom.js';

const baseTV = '/assets/icons-v2/divers/tv';
const dossierApps = '/assets/icons-v2/apps/';
const dossierAncien = '/assets/icons/';
export const ICONE_TV = baseTV + '.png';
const FICHIERS_TV = /^\/assets\/icons-v2\/divers\/tv(?:-sombre)?(?:-180)?\.png$/;

// Le premier fichier d’origine sert aussi de secours à une icône choisie dans l’éditeur.
export const ICONES_APPS = Object.freeze({
  plex: ['Plex', 'plex.png'],
  kavita: ['Kavita', 'kavita.svg'],
  seerr: ['Seerr', 'seerr.svg', 'jellyseerr.svg'],
  qbittorrent: ['qBittorrent', 'qbittorrent.svg'],
  homeassistant: ['Home Assistant', 'home-assistant.svg', 'homeassistant.svg'],
  tautulli: ['Tautulli', 'tautulli.svg'],
  prowlarr: ['Prowlarr', 'prowlarr.svg'],
  sonarr: ['Sonarr', 'sonarr.svg'],
  radarr: ['Radarr', 'radarr.svg'],
  profilarr: ['Profilarr', 'profilarr.svg'],
  agregarr: ['Agregarr', 'agregarr.svg'],
  posterizarr: ['Posterizarr', 'posterizarr.svg'],
  synology: ['Synology', 'synology.svg'],
  freebox: ['Freebox', 'freebox.svg'],
  hp: ['HP DeskJet', 'hp.svg'],
  netgear: ['NetGear', 'netgear.svg'],
  dockhand: ['Dockhand', 'dockhand.svg'],
});

export const choixIconesGenerees = Object.entries(ICONES_APPS)
  .map(([id, [nom]]) => ({ chemin: dossierApps + id + '.png', nom, groupe: 'Apps' }));
const choixParChemin = new Map(Object.keys(ICONES_APPS).map((id) => [dossierApps + id + '.png', id]));

// Les noms d’alias (Jellyseerr, homeassistant.svg…) n’ont pas toujours de fichier dans assets/icons :
// une disposition qui les cite sous un autre identifiant afficherait une image cassée. Aucun choix valide
// de l’utilisateur ne porte sur un fichier absent, donc l’alias est résolu par son chemin, quel que soit l’identifiant.
const aliasVersId = new Map(Object.entries(ICONES_APPS).flatMap(([id, [, , ...alias]]) =>
  alias.flatMap((nom) => [[dossierAncien + nom, id], ['/assets/icons-v2/' + nom, id]])));

function varianteApp(chemin, id, catalogue = false) {
  // Les quatre fichiers de TV sont la même icône : un ancien chemin vers un format ou un thème suit le thème courant.
  if (typeof chemin === 'string' && FICHIERS_TV.test(chemin)) return { base: baseTV, secours: ICONE_TV };
  const alias = aliasVersId.get(chemin);
  if (alias) return { base: dossierApps + alias, secours: dossierAncien + ICONES_APPS[alias][1] };
  const choisie = choixParChemin.get(chemin);
  if (choisie) return { base: dossierApps + choisie, secours: dossierAncien + ICONES_APPS[choisie][1] };
  if (!Object.hasOwn(ICONES_APPS, id)) return null;
  const [, ...anciens] = ICONES_APPS[id];
  // La substitution est réservée aux icônes d’origine. Une autre icône choisie reste prioritaire.
  const origine = anciens.some((nom) => chemin === dossierAncien + nom || chemin === '/assets/icons-v2/' + nom);
  if (catalogue || origine) {
    return { base: dossierApps + id, secours: chemin || dossierAncien + anciens[0] };
  }
  return null;
}

const petitFormat = (base, sombre) => base + (sombre ? '-sombre' : '') + '-180.png';

export function cheminIconeApp(chemin, sombre, id) {
  const variante = varianteApp(chemin, id);
  return variante ? petitFormat(variante.base, sombre) : chemin;
}

const modeSombre = () => document.body.dataset.icones === 'sombre' ||
  (document.body.dataset.icones !== 'clair' && document.body.classList.contains('sombre'));
const rendus = new WeakMap();
let observateur;

export function imageIconeApp(chemin, attributs = {}, { id, catalogue, surVariante } = {}) {
  const variante = varianteApp(chemin, id, catalogue);
  const image = el('img', { alt: '', draggable: 'false', decoding: 'async', ...attributs });
  if (!variante) {
    if (chemin) image.src = chemin;
    return image;
  }

  let demandee;
  image.addEventListener('error', () => {
    if (image.getAttribute('src') !== demandee) return;
    surVariante?.(variante.base === baseTV, image);
    image.src = variante.secours;
  });
  const afficher = (sombre) => {
    const src = petitFormat(variante.base, sombre);
    if (src === demandee) return;
    demandee = src;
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
