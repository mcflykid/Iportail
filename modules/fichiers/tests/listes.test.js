import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CORBEILLE, creerFichiers } from '../../../test/fichiers-fixture.mjs';

async function racineFictive(t) {
  const racine = await mkdtemp(join(tmpdir(), 'iportail-listes-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  return racine;
}

async function verifierSeuils(t, dossier, nomFichier, verifier) {
  for (let i = 1; i <= 3001; i++) writeFileSync(join(dossier, nomFichier(i)), '');
  for (const total of [3001, 3000, 2999]) {
    await t.test(`${total} fichiers`, () => verifier(total));
    if (total > 2999) await unlink(join(dossier, nomFichier(total)));
  }
}

test('dossier ordinaire : seule une entrée affichable supplémentaire signale la troncature', async t => {
  const racine = await racineFictive(t);
  const fichiers = creerFichiers({ racine });
  const nom = i => `fiche-${i}.txt`;
  await verifierSeuils(t, racine, nom, async total => {
    const { elements, tronque } = await fichiers.lister('');
    assert.equal(elements.length, Math.min(3000, total));
    assert.equal(tronque, total > 3000);
  });
  await writeFile(join(racine, nom(3000)), '');
  await symlink(nom(1), join(racine, '0-lien'));
  const liste = await fichiers.lister('');
  assert.equal(liste.elements.length, 3000);
  assert.equal(liste.tronque, false);
});

test('corbeille : les 3 000 suppressions les plus récentes restent visibles', async t => {
  const racine = await racineFictive(t);
  const fichiers = creerFichiers({ racine });
  const corbeille = join(racine, CORBEILLE);
  const debut = Date.UTC(2026, 0, 1);
  const nom = i => new Date(debut + i).toISOString().replace(/[:.]/g, '-') + '-fiche.txt';
  await mkdir(corbeille);
  await writeFile(join(corbeille, 'index.json'), '{}');
  await verifierSeuils(t, corbeille, nom, async total => {
    const { elements, tronque } = await fichiers.listerCorbeille();
    const limite = Math.min(3000, total);
    assert.equal(elements.length, limite);
    assert.equal(elements[0].supprime, debut + total, 'date la plus récente');
    assert.equal(elements.at(-1).supprime, debut + total - limite + 1, 'date la plus ancienne affichée');
    assert.deepEqual(elements.map(e => e.supprime), Array.from({ length: limite }, (_, i) => debut + total - i));
    assert.equal(tronque, total > 3000);
  });
  await writeFile(join(corbeille, nom(3000)), '');
  await symlink(nom(1), join(corbeille, nom(3001)));
  const liste = await fichiers.listerCorbeille();
  assert.equal(liste.elements.length, 3000);
  assert.equal(liste.elements[0].entree, nom(3000));
  assert.equal(liste.tronque, false);
});

test('corbeille encore absente : la liste vide est complète', async t => {
  const racine = await racineFictive(t);
  const fichiers = creerFichiers({ racine });
  assert.deepEqual(await fichiers.listerCorbeille(), { elements: [], tronque: false });
});
