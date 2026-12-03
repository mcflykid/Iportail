// Calcule le catalogue de distribution (distribution/catalogue.json) : une empreinte par paquet livré avec l’image.
// Usage : node outils/empreintes-distribution.mjs [--ecrire]   (sans option : vérifie et sort en erreur si le fichier est périmé)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { empreinteDossierSync } from '../server/prive/catalogue-apps.js';

export function construireCatalogue(racine) {
  const paquets = readdirSync(racine, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
    .filter((id) => existsSync(join(racine, id, 'manifest.json')))
    .map((id) => ({ id, version: JSON.parse(readFileSync(join(racine, id, 'manifest.json'), 'utf8')).version, sha256: empreinteDossierSync(join(racine, id)) }));
  return JSON.stringify({ version: 1, paquets }, null, 2) + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const racine = fileURLToPath(new URL('../distribution/', import.meta.url));
  const attendu = construireCatalogue(racine), fichier = join(racine, 'catalogue.json');
  if (process.argv.includes('--ecrire')) { writeFileSync(fichier, attendu); console.log('distribution/catalogue.json mis à jour.'); }
  else if (!existsSync(fichier) || readFileSync(fichier, 'utf8') !== attendu) {
    console.error('distribution/catalogue.json est périmé : lancez node outils/empreintes-distribution.mjs --ecrire'); process.exitCode = 1;
  }
}
