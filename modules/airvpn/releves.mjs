// Une heure de relevés AirVPN (une minute chacun), gardée dans la mémoire du serveur seulement : rien n’est écrit sur disque.
// Trois séries chiffrées par appareil suivi : débit reçu, débit envoyé et charge du serveur. Aucune adresse n’y entre.
export const DUREE_RELEVE = 60_000;
export const RELEVES_MAX = 60;
export const SERIES = ['reception', 'envoi', 'charge'];
// Le compte AirVPN est relu toutes les 60 à 120 s : un écart de trois minutes au plus est comblé en ligne droite
// entre deux valeurs connues, sinon chaque relevé restait un point isolé. Au-delà, le trou reste visible.
const ECART_COMBLE = 3;
const connue = valeur => Number.isSafeInteger(valeur) && valeur >= 0 ? valeur : null;
const vide = () => ({ cle: null, creneau: null, reception: [], envoi: [], charge: [] });

export function memoriserReleve(historique, cle, releve, valeurs) {
  if (cle == null || !Number.isSafeInteger(releve) || releve <= 0) return historique ?? vide();
  const creneau = Math.floor(releve / DUREE_RELEVE);
  const precedent = historique?.creneau != null && historique.cle === cle ? historique : null;
  const ecart = precedent ? creneau - precedent.creneau : 1;
  if (ecart <= 0) return precedent;
  const intermediaires = Math.min(ecart, RELEVES_MAX) - 1;
  const suite = { cle, creneau };
  for (const nom of SERIES) {
    const serie = precedent?.[nom] ?? [];
    const avant = serie.at(-1) ?? null, apres = connue(valeurs?.[nom]);
    const comble = ecart <= ECART_COMBLE && avant !== null && apres !== null;
    const trous = Array.from({ length: intermediaires }, (_, i) =>
      comble ? Math.round(avant + (apres - avant) * (i + 1) / ecart) : null);
    suite[nom] = [...serie, ...trous, apres].slice(-RELEVES_MAX);
  }
  return suite;
}

// Toujours une heure exactement, terminée à la minute courante : l’heure encore vide reste à gauche,
// une collecte interrompue laisse un trou à droite au lieu de coller l’ancien relevé au bord.
export function projeterReleves(historique, maintenant) {
  const courant = Math.floor(maintenant / DUREE_RELEVE);
  const retard = historique?.creneau == null ? RELEVES_MAX : Math.max(0, courant - historique.creneau);
  return Object.fromEntries(SERIES.map(nom => {
    const serie = [...(retard < RELEVES_MAX ? historique[nom] : []), ...Array(Math.min(retard, RELEVES_MAX)).fill(null)]
      .slice(-RELEVES_MAX);
    return [nom, [...Array(RELEVES_MAX - serie.length).fill(null), ...serie]];
  }));
}
