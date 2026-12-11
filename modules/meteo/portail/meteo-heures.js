// Les anciennes réponses sans indicateur horaire gardent le repère du lever et du coucher.
export const minutes = (texte) => {
  const [, h, m] = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(texte ?? '') ?? [];
  return h === undefined ? null : Number(h) * 60 + Number(m);
};

export function faitJour(heure, lever, coucher) {
  const debut = minutes(lever) ?? 7 * 60, fin = minutes(coucher) ?? 20 * 60;
  return heure * 60 >= debut && heure * 60 < fin;
}

const estMaintenant = (h, i) => h.actuelle ?? i === 0;
export function libelleHeure(h, i) {
  const heure = String(h.h).padStart(2, '0');
  return estMaintenant(h, i) ? 'Maint.' : h.minute ? `${heure}:${String(h.minute).padStart(2, '0')}` : heure + ' h';
}

export function cielHoraire(meteo, h, i) {
  if (estMaintenant(h, i) && Number.isInteger(meteo.code)) return [meteo.code, meteo.jour !== false];
  return [h.code, h.jour ?? faitJour(h.h, meteo.details?.lever, meteo.details?.coucher)];
}
