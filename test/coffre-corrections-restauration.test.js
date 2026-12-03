import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre, VARIABLES_COFFRE } from '../server/prive/coffre-portable.js';
import { CLE_ABONNEMENTS } from '../server/prive/actualites-coffre.js';
import { CLE_CATALOGUE, ecrireCatalogueCoffre } from '../server/prive/catalogue-coffre.js';
import { reprendreAccesServeur } from '../server/prive/reprendre-acces.js';
import { DatabaseSync } from 'node:sqlite';

const phrase = 'Phrase fictive pour le test de restauration';

async function laboratoire(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-restauration-coffre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const ouvrir = nom => {
    const volume = join(dossier, nom);
    const coffre = creerCoffre({ dossier: volume, env: {}, variablesAutorisees: VARIABLES_COFFRE });
    return { volume, coffre };
  };
  return { dossier, ouvrir };
}

async function creerSourceActualitesHistorique(volume, flux) {
  const { actualites, actualitesBase } = cheminsDonnees(volume);
  await mkdir(actualites, { mode: 0o700 });
  await writeFile(actualitesBase, '', { mode: 0o600, flag: 'wx' });
  const db = new DatabaseSync(actualitesBase);
  try {
    db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE flux (id INTEGER PRIMARY KEY, url TEXT, titre TEXT, categorie TEXT, visible INTEGER,
        suspendu INTEGER, position INTEGER, supprime INTEGER);
      CREATE TABLE categories (nom TEXT PRIMARY KEY, masquee INTEGER);
      CREATE TABLE vues (id TEXT, nom TEXT, filtre TEXT, source INTEGER, categorie TEXT, recherche TEXT);`);
    db.prepare('INSERT INTO flux VALUES (?, ?, ?, ?, ?, ?, ?, NULL)')
      .run(flux.id, flux.url, flux.titre, flux.categorie, flux.visible, flux.suspendu, flux.position);
    db.prepare('INSERT INTO categories VALUES (?, 0)').run(flux.categorie);
  } finally { db.close(); }
}

test('la restauration contrôle les abonnements et le catalogue historiques, même sans module actif', async t => {
  const { ouvrir } = await laboratoire(t);
  const source = ouvrir('source');
  const etat = { version: 1, rev: 12, installes: ['hp'], desactives: [] };
  const flux = { id: 1, url: 'https://exemple.invalid/flux.xml', titre: 'Flux fictif', categorie: 'Exemple',
    visible: 1, suspendu: 0, position: 0 };
  const abonnements = { v: 1, flux: [flux], categories: [{ nom: flux.categorie, masquee: 0 }], vues: [] };
  source.coffre.ecrire(CLE_ABONNEMENTS, Buffer.from(JSON.stringify(abonnements)).toString('base64'));
  ecrireCatalogueCoffre(source.coffre, source.volume, etat);
  const { archive } = await creerPortabiliteCoffre(source.coffre, {}).exporter(phrase);

  const cible = ouvrir('cible');
  const env = { MODULES_DESACTIVES: 'actualites' };
  const outil = creerPortabiliteCoffre(cible.coffre, env, { dossier: cible.volume });
  const avant = await outil.apercu(archive, phrase);
  assert.deepEqual(avant.ajouts, [CLE_ABONNEMENTS, CLE_CATALOGUE]);
  const ancienFlux = { ...flux, url: 'https://flux-historique.invalid/flux.xml' };
  await creerSourceActualitesHistorique(cible.volume, ancienFlux);
  const chemins = cheminsDonnees(cible.volume);
  const historique = JSON.stringify({ ...etat, installes: [], desactives: ['fichiers'] });
  await writeFile(chemins.catalogueModules, historique, { mode: 0o600 });
  const fichiers = await readdir(chemins.actualites);
  const baseHistorique = await readFile(chemins.actualitesBase);

  await assert.rejects(outil.importer(archive, phrase, avant.empreinte), /aperçu a changé/);
  const plan = await outil.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, [CLE_ABONNEMENTS, CLE_CATALOGUE]);
  await assert.rejects(outil.importer(archive, phrase, plan.empreinte), /conflit/);
  assert.deepEqual(cible.coffre.noms(), []);
  const auxiliaires = ['-wal', '-shm'].map(suffixe => basename(chemins.actualitesBase) + suffixe);
  assert.ok((await readdir(chemins.actualites)).every(fichier => fichiers.includes(fichier) || auxiliaires.includes(fichier)));
  assert.deepEqual(await readFile(chemins.actualitesBase), baseHistorique);
  assert.equal(await readFile(chemins.catalogueModules, 'utf8'), historique);

  const identique = ouvrir('identique');
  await creerSourceActualitesHistorique(identique.volume, flux);
  await writeFile(cheminsDonnees(identique.volume).catalogueModules, JSON.stringify(etat), { mode: 0o600 });
  const outilIdentique = creerPortabiliteCoffre(identique.coffre, env, { dossier: identique.volume });
  assert.deepEqual((await outilIdentique.apercu(archive, phrase)).conflits, []);
  const ecrivain = new DatabaseSync(cheminsDonnees(identique.volume).actualitesBase);
  try {
    ecrivain.exec('PRAGMA wal_autocheckpoint = 0');
    ecrivain.prepare('UPDATE flux SET url = ? WHERE id = ?').run(ancienFlux.url, flux.id);
    assert.deepEqual((await outilIdentique.apercu(archive, phrase)).conflits, [CLE_ABONNEMENTS]);
  } finally { ecrivain.close(); }
});

test('un flux RTSP invalide empêche l’export avec une erreur sans valeur privée', async t => {
  const { ouvrir } = await laboratoire(t);
  const { coffre } = ouvrir('source');
  const adresse = 'https://exemple.invalid/flux-fictif';
  coffre.ecrire('CAMERA_TEST_RTSP', adresse);
  await assert.rejects(creerPortabiliteCoffre(coffre, {}).exporter(phrase), e =>
    e.statutCoffre === 400 && /flux caméra.+RTSP/i.test(e.message) && !e.message.includes(adresse));
  assert.equal(coffre.lire('CAMERA_TEST_RTSP'), adresse);
});

test('reprend et compare le JSON AiDot multiligne provenant d’une variable ou d’un fichier', async t => {
  const { dossier, ouvrir } = await laboratoire(t);
  const adresses = { 'appareil-fictif': '192.168.10.5', 'autre-fictif': '192.168.10.6' };
  const texte = JSON.stringify(adresses, null, 2);
  const fichier = join(dossier, 'adresses-fictives.json');
  await writeFile(fichier, texte, { mode: 0o600 });
  const direct = ouvrir('direct').coffre;
  const monte = ouvrir('monte').coffre;
  assert.equal(reprendreAccesServeur(direct, { AIDOT_ADRESSES: texte }), 1);
  assert.equal(reprendreAccesServeur(monte, { AIDOT_ADRESSES_FILE: fichier }), 1);
  for (const coffre of [direct, monte]) assert.equal(coffre.lire('AIDOT_ADRESSES'), JSON.stringify(adresses));
  assert.equal(await readFile(fichier, 'utf8'), texte);

  const { archive } = await creerPortabiliteCoffre(direct, {}).exporter(phrase);
  const inverse = JSON.stringify(Object.fromEntries(Object.entries(adresses).reverse()), null, 2);
  for (const [nom, env] of [['cible-directe', { AIDOT_ADRESSES: inverse }], ['cible-montee', { AIDOT_ADRESSES_FILE: fichier }]]) {
    const cible = ouvrir(nom).coffre;
    const outil = creerPortabiliteCoffre(cible, env);
    const plan = await outil.apercu(archive, phrase);
    assert.deepEqual(plan.conflits, []);
    assert.deepEqual(plan.ajouts, ['AIDOT_ADRESSES']);
    await outil.importer(archive, phrase, plan.empreinte);
    assert.equal(cible.lire('AIDOT_ADRESSES'), JSON.stringify(adresses));
  }
  const different = texte.replace('192.168.10.6', '192.168.10.7');
  const outil = creerPortabiliteCoffre(ouvrir('cible-differente').coffre, { AIDOT_ADRESSES: different });
  assert.deepEqual((await outil.apercu(archive, phrase)).conflits, ['AIDOT_ADRESSES']);
});

test('la préparation hors ligne compacte le JSON AiDot avant de comparer ou d’ajouter les adresses', async t => {
  const { ouvrir } = await laboratoire(t);
  const variable = 'AIDOT_ADRESSES';
  const compact = '{"appareil-fictif":"192.168.10.5","autre-fictif":"192.168.10.6"}';
  const multiligne = JSON.stringify({ 'autre-fictif': '192.168.10.6', 'appareil-fictif': '192.168.10.5' }, null, 2);
  const source = ouvrir('source').coffre;
  source.ecrire('AIDOT_COUNTRY', 'France');
  const exporteur = creerPortabiliteCoffre(source, {});
  const sansAdresses = await exporteur.exporter(phrase);
  source.ecrire(variable, compact);
  const avecAdresses = await exporteur.exporter(phrase);
  const cible = ouvrir('cible').coffre;
  const outil = creerPortabiliteCoffre(cible, {});
  assert.equal((await outil.completerDepuisEnv(avecAdresses.archive, phrase, { [variable]: multiligne })).nombre,
    avecAdresses.nombre);
  await assert.rejects(outil.completerDepuisEnv(avecAdresses.archive, phrase, {
    [variable]: multiligne.replace('192.168.10.6', '192.168.10.7'),
  }), /AIDOT_ADRESSES/);
  await assert.rejects(outil.completerDepuisEnv(sansAdresses.archive, phrase, { [variable]: '{' }), /AIDOT_ADRESSES/);
  const complete = await outil.completerDepuisEnv(sansAdresses.archive, phrase, { [variable]: multiligne });
  const plan = await outil.apercu(complete.archive, phrase);
  assert.ok(plan.ajouts.includes(variable));
  await outil.importer(complete.archive, phrase, plan.empreinte);
  assert.equal(cible.lire(variable), compact);
});
