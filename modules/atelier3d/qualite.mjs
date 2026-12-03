export const FRAICHEUR_S = 300;

export function horodater(horodatage, maintenant) {
  const date = typeof horodatage === 'string' ? Date.parse(horodatage) : NaN;
  if (!Number.isFinite(date) || date > maintenant || new Date(date).toISOString() !== horodatage) {
    return { horodatage: null, age_s: null };
  }
  return { horodatage, age_s: Math.floor((maintenant - date) / 1000) };
}

export function decrireReleve(releve, valeurs, maintenant) {
  if (!releve) return { etat: 'rapport_manquant' };
  const date = horodater(releve.horodatage, maintenant);
  const fraicheur = date.age_s === null ? 'inconnue' : date.age_s >= FRAICHEUR_S ? 'ancienne' : 'fraiche';
  const completude = Object.values(valeurs).filter(valeur => valeur !== null).length;
  const etat = completude === 0 ? 'donnees_manquantes'
    : completude === Object.keys(valeurs).length ? 'complet' : 'partiel';
  return { etat, fraicheur, ...date, valeurs };
}
