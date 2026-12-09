import { creerRouteJeuConsole } from '../../server/prive/consoles-route.js';

// Fiche d’un jeu à la demande (trophées ou succès), en lecture seule ; le profil reste servi par la route commune des services.
export function creerModule({ lireJeuConsole } = {}) {
  return creerRouteJeuConsole('playstation', lireJeuConsole);
}
