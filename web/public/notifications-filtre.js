// Présente la date locale des cartes du centre de notifications.
const DATE_NOTIFICATION = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris',
});

export function formaterDateNotification(valeur) {
  const date = new Date(valeur);
  if (!Number.isFinite(date.getTime())) return '';
  return DATE_NOTIFICATION.format(date);
}
