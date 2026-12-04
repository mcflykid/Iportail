import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const plan = ['stable', 'developpement'].flatMap((canal, index) =>
  ['amd64', 'arm64'].flatMap(architecture =>
    [['fr-FR', 'Europe/Paris'], ['en-US', 'America/New_York']].map(([locale, fuseau]) => {
      const sha = (index + 1).toString().repeat(40);
      const reference = index === 0 ? 'v0.2.40' : sha;
      const image = index === 0 ? `iportail:stable-${reference}-${sha}` : `iportail:developpement-${sha}`;
      return { canal, sha, reference, image, architecture, locale, fuseau, resultat: 'inconnu' };
    }),
  ),
);
const observation = { ...plan[0], resultat: 'reussi' };
const outil = fileURLToPath(new URL('../outils/bilan-compose.mjs', import.meta.url));

function lancer(t, recus, lignes = plan) {
  const dossier = mkdtempSync(join(tmpdir(), 'bilan-compose-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const fichiers = [lignes, ...recus].map((entrees, index) => {
    const fichier = join(dossier, `${index}.jsonl`);
    writeFileSync(fichier, entrees.map(entree => JSON.stringify(entree)).join('\n'));
    return fichier;
  });
  return spawnSync(process.execPath, [outil, ...fichiers], { encoding: 'utf8' });
}

test('rapproche deux remises natives complètes dans l’ordre du plan', t => {
  const recus = plan.map(ligne => ({ ...ligne, resultat: 'reussi' }));
  const retour = lancer(t, ['arm64', 'amd64'].map(arch => recus.filter(ligne => ligne.architecture === arch)));
  assert.equal(retour.status, 0, retour.stderr);
  assert.deepEqual(JSON.parse(retour.stdout), {
    total: 8, reussis: 8, echecs: 0, manquants: 0, lignes: recus,
  });
});

test('garde visibles les échecs et les combinaisons manquantes', t => {
  const echec = { ...plan[1], resultat: 'echec' };
  const retour = lancer(t, [[observation, echec]]);
  assert.equal(retour.status, 2, retour.stderr);
  assert.deepEqual(JSON.parse(retour.stdout), {
    total: 8, reussis: 1, echecs: 1, manquants: 6, lignes: [observation, echec, ...plan.slice(2)],
  });
});

test('un plan sans reçu garde les huit résultats inconnus', t => {
  const retour = lancer(t, []);
  assert.equal(retour.status, 2, retour.stderr);
  assert.deepEqual(JSON.parse(retour.stdout).lignes, plan);
});

for (const [nom, remises, motif] of [
  ['architecture différente', [[{ ...observation, architecture: 'riscv64' }]], /hors plan/],
  ['SHA périmé', [[{ ...observation, sha: 'a'.repeat(40) }]], /hors plan/],
  ['locale différente', [[{ ...observation, locale: 'de-DE' }]], /hors plan/],
  ['image différente', [[{ ...observation, image: 'iportail:autre' }]], /image ou fuseau/],
  ['remise dupliquée', [[observation], [observation]], /dupliquée/],
  ['résultat inconnu', [[plan[0]]], /résultat/],
]) {
  test(`refuse une observation invalide · ${nom}`, t => {
    const retour = lancer(t, remises);
    assert.equal(retour.status, 1, retour.stderr);
    assert.match(retour.stderr, motif);
    assert.equal(retour.stdout, '');
  });
}

test('refuse un plan incomplet', t => {
  const retour = lancer(t, [], plan.slice(1));
  assert.equal(retour.status, 1, retour.stderr);
  assert.match(retour.stderr, /huit/);
});
