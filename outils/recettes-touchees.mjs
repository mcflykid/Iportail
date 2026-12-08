// Recettes navigateur à ajouter à la CI d’une PR : celles du module modifié (test/<id>-….mjs ou modules/<id>/tests/)
// et les recettes modifiées elles-mêmes. Usage : node outils/recettes-touchees.mjs <référence de base>
import { execFileSync } from 'node:child_process';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recettesNavigateur } from './lancer-recettes.mjs';

const RACINE = fileURLToPath(new URL('..', import.meta.url));

export function recettesTouchees(modifies, recettes = recettesNavigateur().map((f) => relative(RACINE, f))) {
  const modules = new Set(modifies.map((f) => /^modules\/([a-z][a-z0-9-]*)\//.exec(f)?.[1]).filter(Boolean));
  return recettes.filter((r) => modifies.includes(r) || [...modules].some((id) =>
    r.startsWith(`modules/${id}/`) || r.startsWith(`test/${id}-`)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  if (!/^[\w./-]+$/.test(base ?? '')) throw new Error('Référence de base attendue, par exemple origin/main.');
  const modifies = execFileSync('git', ['diff', '--name-only', base + '...HEAD'], { cwd: RACINE, encoding: 'utf8' }).split('\n').filter(Boolean);
  process.stdout.write(recettesTouchees(modifies).join(' '));
}
