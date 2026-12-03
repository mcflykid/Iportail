// Présente la date locale des cartes du centre de notifications.
import { formatDate, fuseauReglages } from './region.js';

export function formaterDateNotification(valeur) {
  const date = new Date(valeur);
  if (!Number.isFinite(date.getTime())) return '';
  return formatDate('fr-FR', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: fuseauReglages(),
  }).format(date);
}
