// Filtre local du journal : la recherche ne part jamais au serveur.
const DATE_NOTIFICATION = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris',
});

export function formaterDateNotification(valeur) {
  const date = new Date(valeur);
  if (!Number.isFinite(date.getTime())) return '';
  return DATE_NOTIFICATION.format(date);
}

export function filtrerEntreesNotifications(entrees, categorie = '', recherche = '') {
  const terme = String(recherche).trim().toLocaleLowerCase('fr');
  return entrees.filter((entree) => {
    if (categorie && entree.source !== categorie) return false;
    if (!terme) return true;
    return [entree.nomSource, entree.titre, entree.texte, entree.gravite]
      .filter((valeur) => typeof valeur === 'string')
      .join(' ')
      .toLocaleLowerCase('fr')
      .includes(terme);
  });
}
