const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const unites = ['o', 'Ko', 'Mo', 'Go', 'To', 'Po'];

export function octets(valeur) {
  if (!Number.isSafeInteger(valeur) || valeur < 0) return 'Indisponible';
  let i = 0;
  while (valeur >= 1000 && i < unites.length - 1) {
    valeur /= 1000;
    i++;
  }
  return nombres.format(valeur) + ' ' + unites[i];
}

export function duree(depuis, maintenant = Date.now()) {
  if (!Number.isSafeInteger(depuis) || depuis < 1 || depuis * 1000 > maintenant) return 'Indisponible';
  const secondes = Math.floor(maintenant / 1000) - depuis;
  const jours = Math.floor(secondes / 86_400);
  const heures = Math.floor(secondes / 3600) % 24;
  const minutes = Math.floor(secondes / 60) % 60;
  return [jours && jours + ' j', heures && heures + ' h', minutes && minutes + ' min', secondes % 60 + ' s']
    .filter(Boolean).join(' ');
}
