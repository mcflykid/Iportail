import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { CLE_MATERIEL_ATELIER3D } from '../server/prive/coffre-materiel-atelier3d.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { materielMqttFictif as materiel, secretProfilFictif as secretProfil } from './exemples/coffre-portable/materiel-mqtt.mjs';

const PHRASE = 'phrase fictive du transfert MQTT';

async function laboratoire(t) {
  const racine = await mkdtemp(join(tmpdir(), 'iportail-mqtt-portable-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const journal = [];
  const coffre = (nom, env = {}) => creerCoffre({
    dossier: join(racine, nom), env, lectureStricte: true, journal: message => journal.push(message),
  });
  const source = coffre('source');
  source.materielAtelier3d.ecrire(materiel);
  source.ecrire('RADARR_API_KEY', 'radarr-fictif-transfert-mqtt');
  return { racine, coffre, source, journal, outilSource: creerPortabiliteCoffre(source, {}) };
}

test('transfère le profil et le lot MQTT en une écriture et sans charger l’Atelier', async t => {
  const { racine, coffre, source, journal, outilSource } = await laboratoire(t);
  const env = { MODULES_DESACTIVES: 'atelier3d' };
  const cible = coffre('cible', env);
  const outil = creerPortabiliteCoffre(cible, env);
  const { archive, nombre } = await outilSource.exporter(PHRASE);
  assert.equal(JSON.parse(archive).version, 2);
  assert.equal(nombre, 2);
  const plan = await outil.apercu(archive, PHRASE);
  assert.deepEqual(plan.ajouts, [CLE_MATERIEL_ATELIER3D, 'RADARR_API_KEY']);
  const chemins = cheminsDonnees(join(racine, 'cible'));
  await assert.rejects(lstat(chemins.coffre), { code: 'ENOENT' });

  await outil.importer(archive, PHRASE, plan.empreinte);
  const relu = coffre('cible', env);
  assert.deepEqual(relu.materielAtelier3d.lire(), materiel);
  assert.equal(relu.lire('RADARR_API_KEY'), source.lire('RADARR_API_KEY'));
  assert.equal(relu.lire(CLE_MATERIEL_ATELIER3D), undefined);
  assert.equal(relu.existe(CLE_MATERIEL_ATELIER3D), false);
  assert.ok(!relu.noms().includes(CLE_MATERIEL_ATELIER3D));
  assert.equal((await lstat(chemins.coffre)).mode & 0o777, 0o600);
  await assert.rejects(lstat(chemins.atelier), { code: 'ENOENT' });
  assert.notDeepEqual(await readFile(chemins.coffreCle),
    await readFile(cheminsDonnees(join(racine, 'source')).coffreCle));

  const brut = await readFile(chemins.coffre, 'utf8');
  const second = await outil.apercu(archive, PHRASE);
  assert.deepEqual(second.identiques, plan.ajouts);
  await outil.importer(archive, PHRASE, second.empreinte);
  assert.equal(await readFile(chemins.coffre, 'utf8'), brut);
  for (const texte of [archive, brut, JSON.stringify(plan), ...journal]) {
    assert.ok(!texte.includes(secretProfil) && !texte.includes(materiel.mqtt.cle.base64) && !texte.includes(PHRASE));
  }
});

test('refuse la fausse phrase et la modification de la version authentifiée', async t => {
  const { racine, coffre, outilSource } = await laboratoire(t);
  const outil = creerPortabiliteCoffre(coffre('cible'), {});
  const { archive } = await outilSource.exporter(PHRASE);
  await assert.rejects(outil.apercu(archive, 'phrase fictive différente'), /Phrase incorrecte ou fichier altéré/);
  const ancien = { ...JSON.parse(archive), version: 1 };
  await assert.rejects(outil.apercu(JSON.stringify(ancien), PHRASE), /Phrase incorrecte ou fichier altéré/);
  const futur = { ...JSON.parse(archive), version: 99 };
  await assert.rejects(outil.apercu(JSON.stringify(futur), PHRASE), /Version du fichier/);
  await assert.rejects(lstat(cheminsDonnees(join(racine, 'cible')).coffre), { code: 'ENOENT' });
});

test('refuse un matériel différent, un montage et une source historique avant toute écriture', async t => {
  const { racine, coffre, outilSource } = await laboratoire(t);
  const { archive } = await outilSource.exporter(PHRASE);
  const occupe = coffre('occupe');
  const autre = { ...materiel, mqtt: null };
  occupe.materielAtelier3d.ecrire(autre);
  const outilOccupe = creerPortabiliteCoffre(occupe, {});
  const plan = await outilOccupe.apercu(archive, PHRASE);
  assert.deepEqual(plan.conflits, [CLE_MATERIEL_ATELIER3D]);
  await assert.rejects(outilOccupe.importer(archive, PHRASE, plan.empreinte), /conflit/);
  assert.deepEqual(occupe.materielAtelier3d.lire(), autre);
  assert.equal(occupe.lire('RADARR_API_KEY'), undefined);

  const env = { ANYCUBIC_MQTT_DIR: join(racine, 'externe') };
  const outilMonte = creerPortabiliteCoffre(coffre('monte', env), env);
  assert.deepEqual((await outilMonte.apercu(archive, PHRASE)).conflits, [CLE_MATERIEL_ATELIER3D]);

  const historique = coffre('historique');
  const chemin = cheminsDonnees(join(racine, 'historique')).atelierClient;
  const outilHistorique = creerPortabiliteCoffre(historique, {});
  const avant = await outilHistorique.apercu(archive, PHRASE);
  await mkdir(dirname(chemin), { recursive: true, mode: 0o700 });
  await writeFile(chemin, 'ancien-profil-fictif', { mode: 0o600 });
  await assert.rejects(outilHistorique.importer(archive, PHRASE, avant.empreinte), /aperçu a changé/);
  assert.deepEqual((await outilHistorique.apercu(archive, PHRASE)).conflits, [CLE_MATERIEL_ATELIER3D]);
  assert.equal(historique.lire('RADARR_API_KEY'), undefined);
  assert.equal(await readFile(chemin, 'utf8'), 'ancien-profil-fictif');

  await rm(dirname(chemin), { recursive: true });
  await symlink(join(racine, 'cible-inexistante'), dirname(chemin));
  assert.deepEqual((await outilHistorique.apercu(archive, PHRASE)).conflits, [CLE_MATERIEL_ATELIER3D]);
});

test('une archive ordinaire garde la version 1 et préserve le matériel local', async t => {
  const { coffre, source } = await laboratoire(t);
  const ordinaire = coffre('ordinaire');
  ordinaire.ecrire('SONARR_API_KEY', 'sonarr-fictif-transfert-mqtt');
  const { archive } = await creerPortabiliteCoffre(ordinaire, {}).exporter(PHRASE);
  assert.equal(JSON.parse(archive).version, 1);
  const outil = creerPortabiliteCoffre(source, {});
  const plan = await outil.apercu(archive, PHRASE);
  assert.deepEqual(plan.ajouts, ['SONARR_API_KEY']);
  await outil.importer(archive, PHRASE, plan.empreinte);
  assert.deepEqual(source.materielAtelier3d.lire(), materiel);
});

test('un coffre plein refuse le lot sans conserver les autres ajouts', async t => {
  const { racine, coffre, outilSource } = await laboratoire(t);
  const cible = coffre('cible');
  cible.ecrireLot(Array.from({ length: 199 }, (_, i) => ['FICTIF_' + i + '_TOKEN', 'valeur-fictive']));
  const chemin = cheminsDonnees(join(racine, 'cible')).coffre;
  const brut = await readFile(chemin, 'utf8');
  const outil = creerPortabiliteCoffre(cible, {});
  const { archive } = await outilSource.exporter(PHRASE);
  const plan = await outil.apercu(archive, PHRASE);
  await assert.rejects(outil.importer(archive, PHRASE, plan.empreinte), /Coffre plein/);
  assert.equal(await readFile(chemin, 'utf8'), brut);
  assert.equal(cible.lire('RADARR_API_KEY'), undefined);
  assert.equal(cible.materielAtelier3d.lire(), null);
});
