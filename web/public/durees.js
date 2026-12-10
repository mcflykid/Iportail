// Durée lisible à partir de secondes (« En service ») : la même pour les apps Serveur et Synology.
export function duree(s) {
  if (typeof s !== 'number' || !Number.isFinite(s) || s < 0) return null;
  const j = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), min = Math.floor(s % 3600 / 60);
  if (j) return j + ' j ' + h + ' h';
  if (h) return h + ' h ' + min + ' min';
  return Math.max(1, min) + ' min';
}

// Âge d’un évènement, en toutes lettres courtes (« il y a 5 min ») ; chaîne vide pour une date illisible.
export function ageEvenement(iso, maintenant = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (maintenant - t) / 1000);
  if (s < 90) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return `il y a ${Math.round(s / 86400)} j`;
}
