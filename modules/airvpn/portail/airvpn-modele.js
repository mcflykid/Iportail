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

export function debit(valeur) {
  return Number.isSafeInteger(valeur) && valeur >= 0 ? octets(valeur) + '/s' : 'Indisponible';
}

export function drapeau(code) {
  return typeof code === 'string' && /^[a-z]{2}$/i.test(code)
    ? String.fromCodePoint(...[...code.toUpperCase()].map(lettre => 0x1f1e6 + lettre.charCodeAt(0) - 65))
    : '';
}

// Une heure de créneaux de 30 s, conservée seulement pendant l’ouverture de la fenêtre.
export const INTERVALLE_RELEVES = 30_000;
export const RELEVES_MAX = 120;
const ECART_COMBLE = 6;
const debitConnu = valeur => Number.isSafeInteger(valeur) && valeur >= 0 ? valeur : null;
export function memoriserDebits(historique, session, appareil, releve) {
  if (!session || !Number.isSafeInteger(releve) || releve <= 0) {
    return { appareil: null, envoi: [], reception: [] };
  }
  const creneau = Math.floor(releve / INTERVALLE_RELEVES);
  const precedent = historique?.creneau != null && historique.appareil === appareil ? historique : null;
  const ecart = precedent ? creneau - precedent.creneau : 1;
  if (ecart <= 0) return precedent;
  // Le compte AirVPN n’est relu qu’une fois par minute environ : deux relevés voisins sont séparés d’un ou deux créneaux.
  // Un écart court est comblé en ligne droite entre les deux valeurs connues, sinon chaque relevé restait un point isolé
  // et la courbe paraissait vide. Au-delà de trois minutes, le trou reste visible.
  const intermediaires = Math.min(ecart, RELEVES_MAX) - 1;
  const ajouter = (serie, valeur) => {
    const avant = serie?.at(-1) ?? null, apres = debitConnu(valeur);
    const comble = ecart <= ECART_COMBLE && avant !== null && apres !== null;
    const trous = Array.from({ length: intermediaires }, (_, i) =>
      comble ? Math.round(avant + (apres - avant) * (i + 1) / ecart) : null);
    return [...(serie ?? []), ...trous, apres].slice(-RELEVES_MAX);
  };
  return { appareil, creneau, envoi: ajouter(precedent?.envoi, session.debitEnvoi),
    reception: ajouter(precedent?.reception, session.debitReception) };
}
