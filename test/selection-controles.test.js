import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changementsDepuis, profilsModifies } from '../outils/selectionner-controles.mjs';

test('le plan cumule les profils métier et conserve la suite Node pour le socle', () => {
  assert.deepEqual(profilsModifies(['docs/notice.md']), ['socle']);
  assert.deepEqual(profilsModifies(['web/public/style.css']), ['socle', 'interface']);
  const profils = profilsModifies(['server/coffre.js', 'compose.yaml', 'modules/atelier3d/serveur/lecteur.py']);
  assert.deepEqual(new Set(profils), new Set(['socle', 'coffre', 'installation', 'modules', 'python', 'node']));
});

test('la sélection suit la base Git, les suppressions, les deux noms et les nouveaux fichiers', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'iportail-plan-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  git('init', '-q');
  writeFileSync(join(cwd, 'avant.txt'), 'fixture');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  git('mv', 'avant.txt', 'après test.txt');
  writeFileSync(join(cwd, 'nouveau.txt'), 'fixture');
  assert.deepEqual(changementsDepuis(cwd, 'HEAD').fichiers, ['après test.txt', 'avant.txt', 'nouveau.txt']);
  assert.throws(() => changementsDepuis(cwd, 'reference-inconnue'));
});
