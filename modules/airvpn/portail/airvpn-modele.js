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

// Mémoire des débits de la session suivie, le temps que la fenêtre reste ouverte (aucun stockage) :
// 120 relevés au plus (une heure à 30 s). Un autre appareil ou l’absence de session repart de zéro.
export const RELEVES_MAX = 120;
const debitConnu = valeur => Number.isSafeInteger(valeur) && valeur >= 0 ? valeur : null;
export function memoriserDebits(historique, session, appareil) {
  if (!session) return { appareil: null, envoi: [], reception: [] };
  const meme = historique && historique.appareil === appareil;
  const ajouter = (serie, valeur) => [...(meme ? serie : []), debitConnu(valeur)].slice(-RELEVES_MAX);
  return { appareil, envoi: ajouter(historique?.envoi, session.debitEnvoi), reception: ajouter(historique?.reception, session.debitReception) };
}
