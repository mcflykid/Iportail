import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const ancienneImage = 'sha256:' + 'a'.repeat(64);
const nouvelleImage = 'sha256:' + 'b'.repeat(64);
const outil = new URL('../outils/recette/compose-recette.mjs', import.meta.url);

async function fauxDocker() {
  const { appendFileSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const args = process.argv.slice(2);
  const { IMAGE, TRACE, NOUVELLE, ECHEC } = process.env;
  const tag = nom => IMAGE + '-' + nom.split(':').at(-1);
  appendFileSync(TRACE, args.join(' ') + '\n');
  if (args[0] === 'container') {
    console.log(args[3] === '{{.Image}}' ? readFileSync(IMAGE, 'utf8').trim() : 'healthy');
    return;
  }
  if (args[0] === 'image') {
    if (args[1] === 'tag') writeFileSync(tag(args[3]), args[2]);
    if (args[1] === 'inspect') console.log(readFileSync(tag(args[4]), 'utf8').trim());
    if (args[1] === 'rm') rmSync(tag(args[2]));
    return;
  }
  const action = args[args.lastIndexOf('-f') + 2];
  if (args[0] !== 'compose' || !args.includes('recette') || !args.includes('recette-fictive') ||
      args.includes('--remove-orphans') || args.includes('proxy-serveur')) process.exit(2);
  if (action === 'ps') console.log('conteneur-fictif');
  if (action === 'up') {
    if (!args.includes('--no-deps') || args.at(-1) !== 'portail') process.exit(2);
    const fichier = readFileSync(args[args.lastIndexOf('-f') + 1], 'utf8');
    const sauvegarde = /^    image: (\S+)/m.exec(fichier)?.[1];
    if (sauvegarde) writeFileSync(IMAGE, readFileSync(tag(sauvegarde), 'utf8'));
    else {
      writeFileSync(IMAGE, NOUVELLE);
      if (ECHEC === '1') process.exit(1);
    }
  }
  if (action === 'logs') {
    console.log('2026-01-01T10:00:00Z AVERTISSEMENT [camera] valeur-fictive id=camera_sans_image');
    console.log('{"date":"2026-01-01T10:00:01.000Z","niveau":"ERREUR","message":"valeur-fictive","id":"coffre_indisponible"}');
    console.log('valeur-fictive id=configuration_invalide');
  }
}

function banc(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'recette-fictive-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const bin = join(dossier, 'bin');
  mkdirSync(bin);
  const config = join(dossier, 'recette.json');
  const compose = join(dossier, 'compose.yaml');
  const candidat = join(dossier, 'prochain.yaml');
  const points = join(dossier, 'points');
  const trace = join(dossier, 'trace');
  const image = join(dossier, 'image');
  writeFileSync(config, JSON.stringify({ hote: 'recette.invalid', dossier, compose: 'compose.yaml',
    projet: 'recette-fictive', profil: 'recette', points: 'points' }), { mode: 0o600 });
  writeFileSync(compose, 'ancienne\n');
  writeFileSync(candidat, 'nouvelle\n');
  writeFileSync(image, ancienneImage);
  const executable = (nom, source) => writeFileSync(join(bin, nom), source, { mode: 0o700 });
  executable('ssh', '#!/bin/sh\ncase "$*" in *recette.invalid*) ;; *) exit 2;; esac\nfor arg do :; done\nexec bash -c "$arg"\n');
  executable('flock', '#!/bin/sh\nexit 0\n');
  executable('sha256sum', '#!/bin/sh\nexec shasum -a 256 "$@"\n');
  executable('docker', '#!' + process.execPath + '\nvoid (' + fauxDocker.toString() + ')();\n');
  const lancer = (action, options = [], env = {}) => spawnSync(process.execPath, [outil.pathname, config, action, ...options], {
    encoding: 'utf8', env: { ...process.env, PATH: bin + ':' + process.env.PATH, TRACE: trace, IMAGE: image, NOUVELLE: nouvelleImage, ...env },
  });
  const noms = () => readdirSync(points).filter(nom => nom.startsWith('point-')).sort();
  return { lancer, noms, points, candidat, compose, trace, image };
}

test('la bascule vérifie et conserve cinq points, puis permet de restaurer le plus ancien', t => {
  const b = banc(t);
  for (let i = 0; i < 6; i++) {
    writeFileSync(b.candidat, 'nouvelle ' + i + '\n');
    const r = b.lancer('basculer', [b.candidat]);
    assert.equal(r.status, 0, r.stderr);
  }
  assert.deepEqual(b.noms(), ['point-000002', 'point-000003', 'point-000004', 'point-000005', 'point-000006']);
  assert.equal(b.lancer('verifier').status, 0);
  const r = b.lancer('restaurer', [b.noms()[0]]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(b.compose, 'utf8'), 'nouvelle 0\n');
  assert.equal(b.noms().length, 5);
});

test('la rotation refuse de supprimer un point si un des quatre plus récents a été altéré', t => {
  const b = banc(t);
  for (let i = 0; i < 5; i++) assert.equal(b.lancer('basculer', [b.candidat]).status, 0);
  const noms = b.noms();
  writeFileSync(join(b.points, noms[1], 'compose.yaml'), 'altéré\n');
  assert.notEqual(b.lancer('verifier').status, 0);
  assert.notEqual(b.lancer('basculer', [b.candidat]).status, 0);
  assert.deepEqual(b.noms(), noms);
});

test('un échec de démarrage restaure le fichier et l’image précédente', t => {
  const b = banc(t);
  const r = b.lancer('basculer', [b.candidat], { ECHEC: '1' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /Configuration précédente rétablie/);
  assert.equal(readFileSync(b.compose, 'utf8'), 'ancienne\n');
  assert.equal(readFileSync(b.image, 'utf8').trim(), ancienneImage);
  assert.equal(b.noms().length, 1);
});

test('le journal ne révèle que la date, le niveau et les identifiants connus', t => {
  const b = banc(t);
  const r = b.lancer('journal');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '2026-01-01T10:00:00Z AVERTISSEMENT camera_sans_image\n2026-01-01T10:00:01.000Z ERREUR coffre_indisponible\n');
  assert.doesNotMatch(readFileSync(b.trace, 'utf8'), /remove-orphans|proxy-serveur/);
});
