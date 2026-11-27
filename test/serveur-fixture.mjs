// L'installation de démonstration des tests couvre plusieurs profils et pages privées.
import { fileURLToPath } from 'node:url';
import { creerApplication as demarrer } from '../server/index.js';
export * from '../server/index.js';

export function creerApplication(options = {}) {
  const fichierDefaut = fileURLToPath(new URL('./exemples/catalogue.json', import.meta.url));
  return demarrer({ fichierDefaut, ...options });
}
