import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function fichiersTests(racine = new URL('../', import.meta.url)) {
  const base = fileURLToPath(racine);
  const modules = join(base, 'modules');
  const natifs = existsSync(modules) ? readdirSync(modules, { withFileTypes: true })
    .filter(entree => entree.isDirectory()).map(entree => join('modules', entree.name, 'tests')) : [];
  return ['test', ...natifs].flatMap(dossier => {
    const chemin = join(base, dossier);
    return existsSync(chemin) ? readdirSync(chemin).filter(nom => nom.endsWith('.test.js'))
      .sort().map(nom => join(dossier, nom)) : [];
  });
}
