// Prévisions horaires : la première colonne reprend le temps actuel, les suivantes suivent le lever et le coucher du soleil.
const minutes = (texte) => {
  const [, h, m] = /^(\d{1,2}):(\d{2})/.exec(texte ?? '') ?? [];
  return h === undefined ? null : Number(h) * 60 + Number(m);
};

export function faitJour(heure, lever, coucher) {
  const debut = minutes(lever) ?? 7 * 60, fin = minutes(coucher) ?? 20 * 60;
  return heure * 60 >= debut && heure * 60 < fin;
}

export function cielHoraire(meteo, h, i) {
  if (i === 0 && Number.isInteger(meteo.code)) return [meteo.code, meteo.jour !== false];
  return [h.code, faitJour(h.h, meteo.details?.lever, meteo.details?.coucher)];
}
