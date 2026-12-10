import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { testerAtelier } from '../outils/python-atelier.mjs';

test('le venv ne devient réutilisable qu’après installation des dépendances verrouillées', t => {
  const cache = mkdtempSync(join(tmpdir(), 'atelier-venv-'));
  t.after(() => rmSync(cache, { force: true, recursive: true }));
  const python = join(cache, 'python-fictif');
  const journal = join(cache, 'journal');
  const pret = join(cache, 'installation-permise');
  writeFileSync(python, `#!/bin/sh
if [ "$1" = -I ]; then echo "Python fictif"; exit 0; fi
echo "$*" >> '${journal}'
if [ "$2" = venv ]; then mkdir -p "$3/bin"; cp "$0" "$3/bin/python"; exit 0; fi
if [ "$2" = pip ]; then test -f '${pret}'; exit $?; fi
test -d "$PYTHONPATH" && test "$3" = unittest
`, { mode: 0o700 });
  const lancer = () => testerAtelier({ cache, python });
  assert.throws(lancer, /Échec/);
  assert.deepEqual(readdirSync(join(cache, 'iportail/python-atelier')), []);
  writeFileSync(pret, '');
  lancer();
  lancer();
  const lignes = readFileSync(journal, 'utf8').trim().split('\n');
  assert.equal(lignes.filter(l => l.startsWith('-m venv ')).length, 2);
  assert.equal(lignes.filter(l => l.includes('--no-deps -r ') && l.endsWith('/serveur/requirements.txt')).length, 2);
  assert.equal(lignes.filter(l => l === '-B -m unittest discover -s modules/atelier3d/tests -p test_*.py').length, 2);
  assert.throws(() => testerAtelier({ cache: process.cwd(), python }), /hors du dépôt/);
});
