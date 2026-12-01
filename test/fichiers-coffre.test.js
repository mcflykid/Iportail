import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sauvegarderVolume, restaurerVolume } from '../server/stockage/sauvegarde-volume.js';
import { CLE_REGLAGES_FICHIERS, CLE_PARTAGES_FICHIERS, LIMITE_FICHIERS_PRIVES } from '../server/prive/fichiers-coffre.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { creerFichiers } from '../modules/fichiers/serveur/fichiers.js';
import { creerPartages } from '../modules/fichiers/serveur/partages.js';

const motDePasse = 'mot-de-passe-de-lien-fictif';
const phrase = 'Phrase fictive pour les liens';
const note = 'essai-note-document-fictive.txt';

test('migre et restaure les réglages et liens Fichiers en gardant leurs identifiants', async (t) => {
  const { migrerFichiersDansCoffre } = await import('../server/prive/fichiers-coffre.js');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-fichiers-coffre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const racine = join(dossier, 'media');
  const source = join(dossier, 'source');
  await mkdir(join(racine, 'Dossier'), { recursive: true, mode: 0o700 });
  await mkdir(source, { mode: 0o700 });
  await writeFile(join(racine, note), 'Contenu inventé', { mode: 0o600 });
  const fichiers = creerFichiers({ racine, dossierDonnees: source });
  const partages = creerPartages({ dossierDonnees: source, fichiers });
  await fichiers.ecrireReglages({ favoris: ['Dossier'], style: { chemin: 'Dossier', couleur: 'vert', icone: 'aucune' } });
  const lien = await partages.creer({ chemin: note, motDePasse, limite: 3 });
  assert.equal(await partages.reserver(lien.id), true);
  const ouvrir = () => creerCoffre({ dossier: source, env: {}, lectureStricte: true });
  assert.equal(migrerFichiersDansCoffre(source, ouvrir), 2);
  assert.equal(migrerFichiersDansCoffre(source, ouvrir), 0);
  for (const nom of ['fichiers-reglages.json', 'fichiers-partages.json']) {
    await assert.rejects(readFile(join(source, nom)), { code: 'ENOENT' });
  }
  const { archive } = await creerPortabiliteCoffre(ouvrir(), {}).exporter(phrase);
  assert.ok(!archive.includes(note));
  const dossierDonnees = join(dossier, 'cible');
  const coffre = creerCoffre({ dossier: dossierDonnees, env: {} });
  const journaux = [];
  const fichiersCible = creerFichiers({ racine, dossierDonnees, coffre, journal: m => journaux.push(m) });
  const partagesCible = creerPartages({ dossierDonnees, fichiers: fichiersCible, coffre, journal: m => journaux.push(m) });
  assert.deepEqual((await fichiersCible.lireReglages()).favoris, []);
  assert.deepEqual(await partagesCible.lister(), []);
  const outil = creerPortabiliteCoffre(coffre, { MODULES_DESACTIVES: 'fichiers' }, { dossier: dossierDonnees });
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, ['FICHIERS_PARTAGES_PRIVES', 'FICHIERS_REGLAGES_PRIVES']);
  await outil.importer(archive, phrase, plan.empreinte);
  assert.deepEqual((await fichiersCible.lireReglages()).favoris, ['Dossier']);
  const restaure = await partagesCible.trouver(lien.id);
  assert.equal(restaure.telechargements, 1);
  assert.equal(await partagesCible.verifierMotDePasse(restaure, motDePasse), true);
  assert.equal(await partagesCible.reserver(lien.id), true);
  const relu = creerPartages({ dossierDonnees, fichiers: fichiersCible, coffre: creerCoffre({ dossier: dossierDonnees, env: {} }) });
  assert.equal((await relu.trouver(lien.id)).telechargements, 2);
  assert.ok(!String(await readFile(join(dossierDonnees, 'coffre.json'))).includes(note));
  await assert.rejects(readFile(join(dossierDonnees, 'fichiers-partages.json')), { code: 'ENOENT' });
  assert.ok(journaux.every(ligne => !ligne.includes(note) && !ligne.includes(motDePasse)));
  assert.equal(await readFile(join(racine, note), 'utf8'), 'Contenu inventé');
});

test('la sauvegarde du volume accepte les deux entrées Fichiers à leur taille maximale', async (t) => {
  const parent = await mkdtemp(join(await realpath(tmpdir()), 'iportail-coffre-volume-fichiers-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const volume = join(parent, 'volume');
  const archives = join(parent, 'archives');
  const cle = join(parent, 'cle-archive');
  const archive = join(archives, 'volume.ipbk');
  const image = 'sha256:' + 'b'.repeat(64);
  await mkdir(archives, { mode: 0o700 });
  await writeFile(cle, randomBytes(32), { mode: 0o600 });
  const encoder = valeur => Buffer.from(JSON.stringify(valeur).padEnd(LIMITE_FICHIERS_PRIVES)).toString('base64');
  const reglages = encoder({ favoris: ['Dossier'], styles: {} });
  const partages = encoder({ secret: randomBytes(32).toString('hex'), partages: {} });
  creerCoffre({ dossier: volume, env: {} }).ecrireLot([
    [CLE_REGLAGES_FICHIERS, reglages], [CLE_PARTAGES_FICHIERS, partages],
  ]);
  assert.ok((await stat(join(volume, 'coffre.json'))).size > 14 * 1024 ** 2);
  await sauvegarderVolume({ volume, cle, archive, image });
  const retour = join(parent, 'retour');
  await restaurerVolume({ volume: retour, cle, archive, image });
  const coffre = creerCoffre({ dossier: retour, env: {}, lectureStricte: true });
  assert.ok(coffre.lire(CLE_REGLAGES_FICHIERS) === reglages);
  assert.ok(coffre.lire(CLE_PARTAGES_FICHIERS) === partages);
});
