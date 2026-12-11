import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerCoffre } from '../../../server/prive/coffre.js';
import { CERTIFICATS_MQTT, CLE_MATERIEL_ATELIER3D, emballerMateriel } from '../../../server/prive/coffre-materiel-atelier3d.js';
import { creerInstallationModule } from '../../../server/prive/installation-modules.js';
import { materialiserPourLecteur } from '../materiel-client.mjs';
import { cheminsMateriel, migrerMateriel } from '../../../server/prive/reprise-materiel-atelier.js';

const profilFictif = 'profil-fictif-coffre-mqtt';
const profil = Buffer.from(JSON.stringify({ app_secret: profilFictif }));
const certificat = cle => Buffer.from('certificat-fictif-' + cle);

async function volume(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'atelier-coffre-test-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const chemins = cheminsMateriel(dossier, {});
  const coffre = creerCoffre({ dossier, env: {} });
  const installationLocale = creerInstallationModule(dossier);
  await mkdir(chemins.atelierMqtt, { recursive: true, mode: 0o700 });
  await writeFile(chemins.atelierClient, profil, { mode: 0o600 });
  for (const [cle, nom] of Object.entries(CERTIFICATS_MQTT)) {
    await writeFile(join(chemins.atelierMqtt, nom), certificat(cle), { mode: 0o600 });
  }
  return { dossier, chemins, coffre, installationLocale };
}

test('migration MQTT : coffre authentifié, retrait des quatre fichiers et reprise idempotente', async t => {
  const { dossier, chemins, coffre, installationLocale } = await volume(t);
  const autre = join(dirname(chemins.atelierClient), 'autre');
  await writeFile(autre, 'reste dans le volume');
  const prive = coffre.materielAtelier3d;
  migrerMateriel(chemins, prive, installationLocale);
  const brut = await readFile(chemins.coffre, 'utf8');
  assert.doesNotMatch(brut, /profil-fictif-coffre-mqtt|certificat-fictif/);
  const relu = creerCoffre({ dossier, env: {}, lectureStricte: true }).materielAtelier3d.relire();
  assert.deepEqual(relu.profil, emballerMateriel(profil));
  assert.deepEqual(relu.mqtt.cle, emballerMateriel(certificat('cle')));
  assert.equal(coffre.lire(CLE_MATERIEL_ATELIER3D), undefined);
  assert.equal(coffre.noms().includes(CLE_MATERIEL_ATELIER3D), false);
  assert.throws(() => coffre.ecrire(CLE_MATERIEL_ATELIER3D, 'fictif'), /Nom de valeur invalide/);
  for (const p of [chemins.atelierClient, ...Object.values(CERTIFICATS_MQTT).map(nom => join(chemins.atelierMqtt, nom))]) {
    await assert.rejects(lstat(p), { code: 'ENOENT' });
  }
  await writeFile(join(chemins.atelierMqtt, CERTIFICATS_MQTT.cle), certificat('cle'));
  migrerMateriel(chemins, prive, installationLocale);
  assert.equal(await readFile(chemins.coffre, 'utf8'), brut);
  assert.equal(await readFile(autre, 'utf8'), 'reste dans le volume');
  await assert.rejects(lstat(join(chemins.atelierMqtt, CERTIFICATS_MQTT.cle)), { code: 'ENOENT' });
  const espace = await creerInstallationModule(dossier).creerTemporaire();
  t.after(() => espace.fermer());
  const tmp = await espace.chemin();
  const env = await materialiserPourLecteur(espace, relu, chemins);
  assert.equal((await lstat(tmp)).mode & 0o777, 0o700);
  assert.deepEqual(await readFile(env.ANYCUBIC_CLIENT_FILE), profil);
  assert.equal((await lstat(env.ANYCUBIC_CLIENT_FILE)).mode & 0o777, 0o600);
  assert.deepEqual(Object.keys(env).sort(), ['ANYCUBIC_CLIENT_FILE', 'ANYCUBIC_MQTT_DIR']);
});

test('migration MQTT : aucune suppression si la relecture échoue et refus des liens', async t => {
  const { chemins, coffre, installationLocale } = await volume(t);
  const prive = coffre.materielAtelier3d;
  assert.throws(() => migrerMateriel(chemins, { ...prive, relire: () => null }, installationLocale), /Relecture/);
  assert.deepEqual(await readFile(chemins.atelierClient), profil);
  const cible = join(chemins.atelierMqtt, CERTIFICATS_MQTT.cle);
  await rm(cible);
  await symlink(chemins.atelierClient, cible);
  assert.throws(() => migrerMateriel(chemins, prive, installationLocale), /historique non conforme/);
  assert.equal((await lstat(cible)).isSymbolicLink(), true);
  assert.deepEqual(await readFile(chemins.atelierClient), profil);
});

test('migration MQTT : un lien dur externe est refusé et aucun des deux liens n’est supprimé', async t => {
  const { dossier, chemins, coffre, installationLocale } = await volume(t);
  const autre = join(dossier, 'certificat-fictif-extérieur');
  await link(chemins.atelierClient, autre);
  assert.throws(() => migrerMateriel(chemins, coffre.materielAtelier3d, installationLocale), /historique non conforme/);
  assert.deepEqual(await readFile(chemins.atelierClient), profil);
  assert.deepEqual(await readFile(autre), profil);
  const info = await lstat(chemins.atelierClient);
  assert.throws(() => installationLocale.supprimerMaterielHistorique('auth', info), { code: 'OUTIL_REFUSE' });
});

test('coffre MQTT : refus d’une empreinte incohérente sans modifier le coffre', async t => {
  const { chemins, coffre, installationLocale } = await volume(t);
  const prive = coffre.materielAtelier3d;
  migrerMateriel(chemins, prive, installationLocale);
  const item = prive.lire();
  item.mqtt.cle.sha256 = '0'.repeat(64);
  const avant = await readFile(chemins.coffre);
  assert.throws(() => prive.ecrire(item), /Intégrité/);
  assert.deepEqual(await readFile(chemins.coffre), avant);
});
