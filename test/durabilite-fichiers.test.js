import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerFichiers } from '../modules/fichiers/serveur/fichiers.js';
import { creerPartages } from '../modules/fichiers/serveur/partages.js';

async function repertoire(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-durabilite-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

test('la corbeille conserve toutes les origines lors de suppressions simultanées', async (t) => {
  const racine = await repertoire(t);
  const dossiers = ['Documents', 'Travail', 'Maison'];
  for (const nom of dossiers) {
    await mkdir(join(racine, nom));
    await writeFile(join(racine, nom, 'note.txt'), nom);
  }
  const fichiers = creerFichiers({ racine });
  await Promise.all(dossiers.map((nom) => fichiers.supprimer(nom + '/note.txt')));
  const { elements } = await creerFichiers({ racine }).listerCorbeille();
  assert.deepEqual(elements.map(({ origine }) => origine).sort(), dossiers.sort());
  for (const { entree, origine } of elements) {
    await fichiers.restaurer(entree);
    assert.equal(await readFile(join(racine, origine, 'note.txt'), 'utf8'), origine);
  }
});

test('au redémarrage, un index tronqué est conservé et les origines sont récupérées', async (t) => {
  const racine = await repertoire(t);
  await mkdir(join(racine, 'Documents'));
  await writeFile(join(racine, 'Documents', 'note.txt'), 'note');
  await creerFichiers({ racine }).supprimer('Documents/note.txt');
  const index = join(racine, '.corbeille', 'index.json');
  await writeFile(index, '{');
  const fichiers = creerFichiers({ racine });
  const { elements } = await fichiers.listerCorbeille();
  assert.equal(elements[0].origine, 'Documents');
  assert.equal(await readFile(index + '.invalide', 'utf8'), '{');
  await fichiers.restaurer(elements[0].entree);
  assert.equal(await readFile(join(racine, 'Documents', 'note.txt'), 'utf8'), 'note');
});

test('un changement de volume impose une nouvelle initialisation explicite', async (t) => {
  const dossier = await repertoire(t);
  const racine = join(dossier, 'volume');
  await mkdir(racine);
  const fichiers = creerFichiers({ racine });
  await fichiers.lister('');
  await rename(racine, join(dossier, 'ancien-volume'));
  await mkdir(racine);
  await assert.rejects(fichiers.lister(''), { statut: 503 });
  assert.deepEqual((await creerFichiers({ racine }).lister('')).elements, []);
});

test('une réservation confirmée est déjà enregistrée pour le prochain démarrage', async (t) => {
  const dossierDonnees = await repertoire(t);
  const fichiers = { infosPartage: async () => ({ type: 'fichier', nom: 'Note' }) };
  const p = creerPartages({ dossierDonnees, fichiers });
  const { id } = await p.creer({ chemin: 'note.txt', limite: 1 });
  assert.equal(await p.reserver(id), true);
  try {
    const nouveau = creerPartages({ dossierDonnees, fichiers });
    assert.equal((await nouveau.lister())[0].telechargements, 1);
  } finally {
    await p.attendre();
  }
});

test('un dossier observé garde son identité même si son nom est réutilisé', async (t) => {
  const racine = await repertoire(t);
  await mkdir(join(racine, 'Documents'));
  const fichiers = creerFichiers({ racine });
  await fichiers.lister('Documents');
  await rename(join(racine, 'Documents'), join(racine, 'Archives'));
  await mkdir(join(racine, 'Documents'));
  await assert.rejects(fichiers.lister('Documents'), { statut: 503 });
});

test('la durée des partages est bornée à 90 jours', async (t) => {
  const dossierDonnees = await repertoire(t);
  const fichiers = { infosPartage: async () => ({ type: 'fichier', nom: 'Note' }) };
  const debut = 1_800_000_000_000;
  let horloge = debut;
  const p = creerPartages({ dossierDonnees, fichiers, maintenant: () => horloge });
  await assert.rejects(p.creer({ chemin: 'note.txt', duree: 'jamais' }), { statut: 400 });
  const lien = await p.creer({ chemin: 'note.txt', duree: '90j' });
  assert.equal(lien.expire - debut, 90 * 86400e3);
  horloge = lien.expire;
  assert.equal(await p.trouver(lien.id), null);
});
