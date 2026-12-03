import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { analyserSource, nouvellesErreurs } from '../qualite.mjs';
import { lireTexteGit } from '../verifier.mjs';

const racine = process.cwd();

function erreurs(source, fichier) {
  return analyserSource(source, { racine, fichier });
}

test('autorise les imports du module courant et des bibliothèques communes', () => {
  const source = [
    "import { element } from '../../../web/public/dom.js';",
    "import { modele } from './modele.js';",
    'export function ouvrir() { return element(modele); }',
  ].join('\n');

  assert.deepEqual(erreurs(source, 'modules/maison/portail/maison.js'), []);
});

test('refuse serveur depuis le navigateur et import direct entre modules, même via /app/', () => {
  const source = [
    "import { secret } from '../serveur/coffre.js';",
    "import { autre } from '../../fichiers/serveur/fichiers.js';",
    "import '/app/modules/maison/module.mjs';",
    "import '/app/server/auth.js';",
    "import '/modules/fichiers/portail/fichiers.js';",
    'export function afficher() { return secret(autre); }',
  ].join('\n');

  const resultats = erreurs(source, 'modules/maison/portail/écran avec espaces.js');
  assert.deepEqual(resultats.map(({ messageId }) => messageId).sort(), [
    'interModule',
    'interModule',
    'navigateurVersServeur',
    'navigateurVersServeur',
    'navigateurVersServeur',
    'navigateurVersServeur',
  ]);
});

test('les mêmes violations historiques ne bloquent pas une modification sans aggravation', () => {
  const base = [
    'function ancienne() {',
    ...Array.from({ length: 13 }, (_, index) => '  if (condition' + index + ') {}'),
    '}',
    "import { serveur } from '../serveur/module.js';",
  ].join('\n');
  const courant = base.replace('  if (condition12) {}', '  if (condition12) { const valeur = 1; }');

  const avant = erreurs(base, 'modules/maison/portail/maison.js');
  const apres = erreurs(courant, 'modules/maison/portail/maison.js');
  assert.deepEqual(nouvellesErreurs(avant, apres), []);
});

test('signale une complexité aggravée au-delà de la dette existante', () => {
  const base = [
    'function traiter() {',
    ...Array.from({ length: 12 }, (_, index) => '  if (condition' + index + ') {}'),
    '}',
  ].join('\n');
  const courant = base.replace('  if (condition11) {}', '  if (condition11) {}\n  if (nouvelleCondition) {}');

  const resultats = nouvellesErreurs(
    erreurs(base, 'server/traiter.js'),
    erreurs(courant, 'server/traiter.js'),
  );
  assert.equal(resultats.length, 1);
  assert.equal(resultats[0].ruleId, 'complexity');
});

test('signale une imbrication plus profonde et une instruction inatteignable', () => {
  const base = [
    'function traiter(a, b, c, d, e) {',
    '  if (a) if (b) if (c) if (d) {}',
    '}',
  ].join('\n');
  const courant = base.replace('if (d) {}', 'if (d) if (e) {}').replace('}', '  return;\n  const inutile = 1;\n}');;
  const resultats = nouvellesErreurs(
    erreurs(base, 'server/traiter.js'),
    erreurs(courant, 'server/traiter.js'),
  );
  assert.ok(resultats.some(({ ruleId }) => ruleId === 'max-depth'));
  assert.ok(resultats.some(({ ruleId }) => ruleId === 'no-unreachable'));
});

test('une complexité historique de 18 à 15 passe et de 18 à 19 échoue', () => {
  const source = (branches) => [
    'function traiter() {',
    ...Array.from({ length: branches }, (_, index) => '  if (condition' + index + ') {}'),
    '}',
  ].join('\n');
  const resultats = (base, courant) => nouvellesErreurs(
    erreurs(source(base), 'server/traiter.js'),
    erreurs(source(courant), 'server/traiter.js'),
  );

  assert.equal(resultats(17, 14).length, 0);
  assert.equal(resultats(17, 18)[0]?.ruleId, 'complexity');
});

test('lit intégralement une source Git volumineuse au chemin avec espaces', async () => {
  const depot = await mkdtemp(path.join(os.tmpdir(), 'iportail-qualite-'));
  const fichier = 'modules/maison/écran avec espaces.js';
  const source = '/*' + 'x'.repeat(2_000_000) + '*/\n\n';
  try {
    await mkdir(path.dirname(path.join(depot, fichier)), { recursive: true });
    await writeFile(path.join(depot, fichier), source);
    execFileSync('git', ['init', '--quiet'], { cwd: depot });
    execFileSync('git', ['add', fichier], { cwd: depot });
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture'], { cwd: depot });

    assert.equal(lireTexteGit('HEAD', fichier, execFileSync, depot), source);
  } finally {
    await rm(depot, { recursive: true, force: true });
  }
});

test('des profondeurs historiques de 5 puis 6 restent stables', () => {
  const source = [
    'function profondeurCinq(a, b, c, d, e) { if (a) if (b) if (c) if (d) if (e) {} }',
    'function profondeurSix(a, b, c, d, e, f) { if (a) if (b) if (c) if (d) if (e) if (f) {} }',
  ].join('\n');
  const avant = erreurs(source, 'server/profondeurs.js');
  const apres = erreurs(source, 'server/profondeurs.js');
  assert.deepEqual(nouvellesErreurs(avant, apres), []);
});

test('le CLI retrouve un fichier non suivi accentué avec espaces', async () => {
  const depot = await mkdtemp(path.join(os.tmpdir(), 'iportail-qualite-cli-'));
  const fichier = 'modules/maison/portail/écran avec espaces.js';
  try {
    await writeFile(path.join(depot, 'fixture.js'), 'export const base = true;\n');
    execFileSync('git', ['init', '--quiet'], { cwd: depot });
    execFileSync('git', ['add', 'fixture.js'], { cwd: depot });
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture'], { cwd: depot });
    await mkdir(path.dirname(path.join(depot, fichier)), { recursive: true });
    await writeFile(path.join(depot, fichier), 'export const valide = true;\n');

    const resultat = execFileSync(process.execPath, [fileURLToPath(new URL('../verifier.mjs', import.meta.url)), '--base', 'HEAD'], {
      cwd: depot,
      encoding: 'utf8',
    });
    assert.match(resultat, /1 fichier\(s\) modifié\(s\)/);
  } finally {
    await rm(depot, { recursive: true, force: true });
  }
});
