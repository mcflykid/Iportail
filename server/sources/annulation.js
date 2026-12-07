import { AsyncLocalStorage } from 'node:async_hooks';

// Signal d'annulation de la collecte en cours (posé par `cacheSource`). Les clients HTTP le joignent à leurs
// requêtes : à l'arrêt du serveur, les collectes en vol sont interrompues au lieu de se poursuivre en arrière-plan.
// Hors collecte, le signal n'est jamais annulé.
export const contexteCollecte = new AsyncLocalStorage();
const JAMAIS_ANNULE = new AbortController().signal;

export function signalCollecte() { return contexteCollecte.getStore() ?? JAMAIS_ANNULE; }

// Remplace AbortSignal.any, qui retient de la mémoire à chaque appel sur Node 22.
// Les écouteurs sont retirés dès que la réunion est annulée : un des signaux réunis doit donc
// toujours finir par l'être (contrôleur annulé après la requête, ou délai).
export function reunirSignaux(signaux) {
  const reunion = new AbortController();
  const presents = signaux.filter(Boolean);
  const annule = presents.find((signal) => signal.aborted);
  if (annule) reunion.abort(annule.reason);
  else for (const signal of presents) {
    signal.addEventListener('abort', () => reunion.abort(signal.reason), { once: true, signal: reunion.signal });
  }
  return reunion.signal;
}
