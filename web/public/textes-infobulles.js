// Textes d’infobulle des widgets (revue du 8 décembre 2026), sans DOM : testés à part.

// Semaine de l’activité Plex : l’année est toujours écrite, car la grille couvre douze mois glissants et la
// première case (la plus ancienne) tombe le même mois que la semaine en cours.
const JOUR_MOIS = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const JOUR_SEUL = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', timeZone: 'UTC' });
export function texteSemainePlex(debut, fin) {
  const [a, b] = [debut, fin].map((iso) => new Date(iso + 'T12:00:00Z'));
  const memeAnnee = a.getUTCFullYear() === b.getUTCFullYear(), memeMois = memeAnnee && a.getUTCMonth() === b.getUTCMonth();
  const depart = memeMois ? JOUR_SEUL.format(a) : JOUR_MOIS.format(a) + (memeAnnee ? '' : ' ' + a.getUTCFullYear());
  return `Semaine du ${depart} au ${JOUR_MOIS.format(b)} ${b.getUTCFullYear()}`;
}

// RX et TX d’un conteneur sont soit un débit, soit un total selon le réglage du widget : l’infobulle dit lequel.
export const infobulleReseau = (sens, enDebit, texte) => enDebit
  ? `${sens} — débit actuel : ${texte}` : `${sens} — total depuis le démarrage du conteneur : ${texte}`;
