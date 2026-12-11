#!/usr/bin/env node
// Produit l’index des routes réservées depuis les manifestes présents avant la sélection de l’image.
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lireRoutesReservees } from '../server/prive/index-routes-modules.js';
export { lireRoutesReservees };

export function genererIndexRoutesReservees(racineModules) {
  const routes = lireRoutesReservees(racineModules);
  const contenu = JSON.stringify(routes, null, 2);
  return `// Index généré depuis les manifestes avant la sélection des apps dans l’image Docker.\nexport const ROUTES_RESERVEES = Object.freeze(${contenu});\n\nexport const manifestesReserves = () => Object.entries(ROUTES_RESERVEES).map(([id, routes]) => [id, { routes }]);\n`;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const racineModules = process.argv[2] ?? join(fileURLToPath(new URL('../', import.meta.url)), 'modules');
  process.stdout.write(genererIndexRoutesReservees(racineModules));
}
