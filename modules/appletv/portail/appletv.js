import { ouvrirTelecommande } from '/app/telecommande.js';

// Pas d’app à part : « Ouvrir » mène à la télécommande, comme la tuile du centre de contrôle.
export function ouvrirApp() {
  return ouvrirTelecommande('appletv');
}
