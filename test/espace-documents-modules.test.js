import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('la capacité documents impose sa racine et sépare les préférences du volume partagé', async t => {
  const { creerEspaceDocuments, etatsDocuments } = await import('../server/prive/espace-documents.js');
  const app = await import('../modules/fichiers/serveur/fichiers.js');
  const d = await mkdtemp(join(tmpdir(), 'documents-'));
  t.after(() => rm(d, { recursive: true, force: true }));
  const racine = join(d, 'partage'), donnees = join(d, 'donnees');
  await Promise.all([mkdir(racine), mkdir(donnees)]);
  const documents = creerEspaceDocuments({ racine, dossierDonnees: donnees, reserveOctets: 0 });
  const etats = etatsDocuments(donnees);
  const fichiers = app.creerFichiers({ documents, reglages: etats.reglages });
  await fichiers.creerDossier('Notes');
  await fichiers.ecrireReglages({ favoris: ['Notes'] });
  assert.deepEqual((await fichiers.lireReglages()).favoris, ['Notes']);
  await writeFile(join(donnees, 'temoin.txt'), 'préservé');
  await symlink(donnees, join(racine, 'ailleurs'));
  await assert.rejects(() => fichiers.ecrireTexte('ailleurs/temoin.txt', 'autre', 0));
  assert.equal(await readFile(join(donnees, 'temoin.txt'), 'utf8'), 'préservé');
  await fichiers.renommer('Notes', 'Carnet');
  assert.deepEqual((await fichiers.lireReglages()).favoris, ['Carnet']);
});

test('les préférences refusent une racine d’état remplacée par un lien', async t => {
  const { etatsDocuments } = await import('../server/prive/espace-documents.js');
  const d = await mkdtemp(join(tmpdir(), 'etat-documents-'));
  t.after(() => rm(d, { recursive: true, force: true }));
  const racine = join(d, 'donnees'), autre = join(d, 'autre');
  await mkdir(autre);
  const temoin = join(autre, 'fichiers-reglages.json');
  await writeFile(temoin, '{"favoris":["témoin"]}');
  await symlink(autre, racine);
  const etat = etatsDocuments(racine).reglages;
  await assert.rejects(etat.lire);
  await assert.rejects(() => etat.ecrire({ favoris: [] }));
  assert.deepEqual(JSON.parse(await readFile(temoin)), { favoris: ['témoin'] });
});
