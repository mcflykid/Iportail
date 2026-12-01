import { AsyncLocalStorage } from 'node:async_hooks';

// Signal d'annulation de la collecte en cours (posé par `cacheSource`). Les clients HTTP le joignent à leurs
// requêtes : à l'arrêt du serveur, les collectes en vol sont interrompues au lieu de se poursuivre en arrière-plan.
// Hors collecte, le signal n'est jamais annulé.
export const contexteCollecte = new AsyncLocalStorage();
const JAMAIS_ANNULE = new AbortController().signal;

export function signalCollecte() { return contexteCollecte.getStore() ?? JAMAIS_ANNULE; }
