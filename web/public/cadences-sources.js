// Minimum entre deux lectures, en millisecondes. Ce registre est partagé avec le serveur.
export const CADENCES = Object.freeze({
  rapide: 5_000,
  docker: 5_000,
  dockerInspection: 15_000,
  dockerImages: 60_000,
  lecture: 5_000,
  lumieres: 5_000,
  sonde: 15_000,
  pastilles: 60_000,
  serveur: 15_000,
  reseau: 15_000,
  machines: 60_000,
  activite: 30_000,
  freebox: 30_000,
  service: 30_000,
  qbittorrent: 5_000,
  tautulli: 5_000,
  playstation: 120_000,
  xbox: 120_000,
  presenceConsole: 60_000,
  profilConsole: 900_000,
  camera: 15_000,
  medias: 90_000,
  disques: 120_000,
  supervisionCollecte: 300_000,
  sorties: 300_000,
  supervision: 60_000,
  historique: 600_000,
  dsmReseau: 300_000,
  vitrine: 15_000,
  meteo: 600_000,
  vigilance: 300_000,
  actualites: 120_000,
  fluxActualites: 1_800_000,
  energieMaison: 60_000,
  enedis: 900_000,
  collecteEnedis: 86_400_000,
});

export function cadenceService(nom) {
  return ['freebox', 'playstation', 'qbittorrent', 'tautulli', 'xbox'].includes(nom) ? CADENCES[nom] : CADENCES.service;
}

export function minimumSource(chemin) {
  const segments = chemin.split('?')[0].split('/').filter(Boolean);
  if (segments[0] === 'api') {
    const [, famille, nom] = segments;
    if (famille !== 'widget') return CADENCES[famille] ?? CADENCES.rapide;
    return CADENCES[nom === 'classement' ? 'historique' : nom] ?? CADENCES.rapide;
  }
  const [, , , famille, nom] = segments;
  if (famille === 'widget') return CADENCES[nom === 'classement' ? 'historique' : nom] ?? CADENCES.rapide;
  if (famille === 'serveur' && nom === 'synology' && segments[5] === 'baies') return CADENCES.rapide;
  if (famille === 'service') return cadenceService(nom);
  if (famille === 'appareil') return CADENCES.sonde;
  if (famille === 'services-supervises') return CADENCES.supervision;
  if (famille === 'activite-tableaux') return CADENCES.activite;
  if (famille === 'service-riche') return cadenceService(nom);
  if (famille === 'boutique') return cadenceService(segments[5]);
  if (famille === 'maison') return CADENCES.energieMaison;
  if (famille === 'conteneurs' || famille === 'conteneurs-resume') return CADENCES.docker;
  return CADENCES[famille] ?? CADENCES.rapide;
}
