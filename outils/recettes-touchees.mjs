// Recettes navigateur à ajouter à la CI d’une PR : celles du module modifié (zone de la carte des tests,
// outils/selectionner-controles.mjs) et les recettes modifiées elles-mêmes.
// Usage : node outils/recettes-touchees.mjs <référence de base>
import { execFileSync } from 'node:child_process';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recettesNavigateur } from './lancer-recettes.mjs';
import { idsModules, recettesTouchees as selon } from './selectionner-controles.mjs';

const RACINE = fileURLToPath(new URL('..', import.meta.url));

export const recettesTouchees = (modifies, recettes = recettesNavigateur().map((f) => relative(RACINE, f)), modules = idsModules()) =>
  selon(modifies, recettes, modules);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  if (!/^[\w./-]+$/.test(base ?? '')) throw new Error('Référence de base attendue, par exemple origin/main.');
  const modifies = execFileSync('git', ['diff', '--name-only', base + '...HEAD'], { cwd: RACINE, encoding: 'utf8' }).split('\n').filter(Boolean);
  process.stdout.write(recettesTouchees(modifies).join(' '));
}
