// Durée lisible à partir de secondes (« En service ») : la même pour les apps Serveur et Synology.
export function duree(s) {
  if (typeof s !== 'number' || !Number.isFinite(s) || s < 0) return null;
  const j = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), min = Math.floor(s % 3600 / 60);
  if (j) return j + ' j ' + h + ' h';
  if (h) return h + ' h ' + min + ' min';
  return Math.max(1, min) + ' min';
}
