// #110 : un interpréteur trop ancien arrête le lecteur dès son lancement, avec une cause lisible dans le journal du portail.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { creerJournalAtelier } from '../journal-technique.mjs';

const lecteur = fileURLToPath(new URL('../serveur/lecteur.py', import.meta.url));
const python = process.env.PYTHON_TESTS || 'python3';
const disponible = spawnSync(python, ['-c', 'pass']).status === 0;

// La version est simulée : le contrôle doit précéder tout import de dépendance, absente ici.
// Le cas accepté charge le module sans son bloc principal : aucun serveur ni dossier n’est créé.
function lancerAvecVersion(version, principal) {
  const script = `import runpy, sys\nsys.version_info = tuple(${JSON.stringify(version)})\nrunpy.run_path(sys.argv[1], run_name=${JSON.stringify(principal ? '__main__' : 'controle_version')})`;
  return spawnSync(python, ['-B', '-I', '-c', script, lecteur], { encoding: 'utf8', env: {} });
}

test('le lecteur refuse un Python antérieur à 3.11 avant d’importer ses dépendances', { skip: !disponible && 'python3 absent' }, () => {
  const ancien = lancerAvecVersion([3, 10, 12], true);
  assert.equal(ancien.status, 78);
  assert.equal(ancien.stderr, 'atelier:python_trop_ancien\n');

  // Une version suffisante passe le contrôle ; un éventuel échec viendrait ensuite des dépendances, plus du contrôle.
  const recent = lancerAvecVersion([3, 11, 0], false);
  assert.notEqual(recent.status, 78);
  assert.doesNotMatch(recent.stderr, /python_trop_ancien/);
});

test('le journal du portail nomme la version requise et le réglage à vérifier', () => {
  const evenements = [];
  const journal = creerJournalAtelier(() => {}, { publier: (...e) => evenements.push(e) });
  journal.lire(new PassThrough()).end('atelier:python_trop_ancien\n');
  assert.deepEqual(evenements, [['python_trop_ancien', 'ERREUR',
    'Le lecteur Cloud exige Python 3.11 ou plus récent. Vérifiez ATELIER3D_PYTHON.']]);
});
