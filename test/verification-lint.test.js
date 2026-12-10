import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('le lint strict bloque aussi bien une information qu’un avertissement', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'iportail-lint-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const outil = fileURLToPath(new URL('../outils/lint.mjs', import.meta.url));
  for (const [source, code] of [['export const n = 1;', 0], ["export const n = Number.parseInt('3');", 1],
    ['let n = 1; export const x = (n++, n);', 1]]) {
    writeFileSync(join(cwd, 'exemple.js'), source);
    const resultat = spawnSync(process.execPath, [outil, '.'], { cwd, encoding: 'utf8' });
    assert.equal(resultat.status, code, resultat.stdout + resultat.stderr);
  }
});
