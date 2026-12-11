import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { Duplex } from 'node:stream';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { CLE_COMPTE_ATELIER3D } from '../server/prive/coffre-compte-atelier3d.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { CERTIFICATS_MQTT, CLE_MATERIEL_ATELIER3D } from '../server/prive/coffre-materiel-atelier3d.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { connecterCompteLecteur } from '../modules/atelier3d/serveur/canal-compte.mjs';
import { creerInstallationModule } from '../server/prive/installation-modules.js';
import { cheminsMateriel } from '../server/prive/reprise-materiel-atelier.js';
import { materialiserPourLecteur } from '../modules/atelier3d/materiel-client.mjs';
import { qualifierEtat } from '../modules/atelier3d/module.mjs';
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

test('restauration fictive du compte Atelier puis du compte avec matériel MQTT', async t => {
  const racine = await mkdtemp(join(tmpdir(), 'iportail-parcours-atelier-v2-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const phrase = 'Phrase fictive pour le parcours Atelier complet';
  const dossierSource = join(racine, 'source');
  const ouvrir = dossier => creerCoffre({ dossier, env: {}, lectureStricte: true });
  const source = ouvrir(dossierSource);
  const compte = Buffer.from(JSON.stringify({ email: 'compte-fictif@example.invalid', password: 'mot-de-passe-fictif' }) + '\n')
    .toString('base64');
  const messages = [];
  const canal = new Duplex({ read() {}, write(bloc, _, finir) { messages.push(JSON.parse(bloc)); finir(); } });
  connecterCompteLecteur(canal, {
    lire: () => source.compteAtelier3d.lire(),
    ecrire: valeur => source.compteAtelier3d.ecrire(valeur),
  });
  canal.emit('data', Buffer.from(JSON.stringify({ compte }) + '\n'));
  assert.deepEqual(messages[1], { ok: true });
  canal.destroy();

  await t.test('compte seul : enregistré, connexion non vérifiée', async () => {
    const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
    const volume = join(racine, 'volume-compte-seul');
    const transfert = creerPortabiliteCoffre(ouvrir(volume), {});
    const plan = await transfert.apercu(archive, phrase);
    assert.deepEqual(plan.ajouts, [CLE_COMPTE_ATELIER3D]);
    await transfert.importer(archive, phrase, plan.empreinte);

    const relu = ouvrir(volume);
    assert.equal(relu.compteAtelier3d.lire(), compte);
    assert.equal(relu.materielAtelier3d.relire(), null);
    const espace = await creerInstallationModule(volume).creerTemporaire();
    t.after(() => espace.fermer());
    const envLecteur = await materialiserPourLecteur(espace, relu.materielAtelier3d.relire(), cheminsMateriel(volume, {}));
    await assert.rejects(lstat(envLecteur.ANYCUBIC_CLIENT_FILE), { code: 'ENOENT' });
    await assert.rejects(lstat(envLecteur.ANYCUBIC_MQTT_DIR), { code: 'ENOENT' });

    const etat = qualifierEtat({
      compte_associe: Boolean(relu.compteAtelier3d.lire()), profil: 'materiel_client_absent',
      etat: 'materiel_client_absent', mqtt: 'non_tente',
      connexion: { compte: 'non_verifie', flux: 'indisponible', dernier_rapport_mqtt: null },
      imprimante: null, camera_disponible: false, machine: {}, ace: { boitiers: [] },
    });
    assert.equal(etat.compte_associe, true);
    assert.equal(etat.connexion.compte, 'non_verifie');
    assert.equal(etat.etat, 'materiel_client_absent');
    assert.equal(etat.connexion.dernier_rapport_mqtt, null);
    assert.equal(etat.imprimante, null);
    assert.equal(etat.camera_disponible, false);
    assert.deepEqual(etat.machine, {});
    assert.deepEqual(etat.ace.boitiers, []);
  });

  // Le matériel fictif représente les fichiers fournis par l’utilisateur, sans appel constructeur.
  source.materielAtelier3d.ecrire(materiel);
  const relanceSource = ouvrir(dossierSource);
  assert.equal(relanceSource.compteAtelier3d.lire(), compte);
  assert.deepEqual(relanceSource.materielAtelier3d.relire(), materiel);

  const { archive } = await creerPortabiliteCoffre(relanceSource, {}).exporter(phrase);
  assert.equal(JSON.parse(archive).version, 2);
  const dossierCible = join(racine, 'volume-neuf');
  const env = { MODULES_DESACTIVES: 'atelier3d' };
  const transfert = creerPortabiliteCoffre(creerCoffre({ dossier: dossierCible, env }), env);
  const plan = await transfert.apercu(archive, phrase);
  assert.deepEqual(plan.conflits, []);
  assert.deepEqual(plan.ajouts, [CLE_COMPTE_ATELIER3D, CLE_MATERIEL_ATELIER3D]);
  await transfert.importer(archive, phrase, plan.empreinte);

  // La réouverture sans MODULES_DESACTIVES simule la réactivation après restauration.
  const apresImport = ouvrir(dossierCible);
  assert.equal(apresImport.compteAtelier3d.lire(), compte);
  assert.deepEqual(apresImport.materielAtelier3d.relire(), materiel);
  const chemins = cheminsMateriel(dossierCible, {});
  const espace = await creerInstallationModule(dossierCible).creerTemporaire();
  t.after(() => espace.fermer());
  const envLecteur = await materialiserPourLecteur(espace, apresImport.materielAtelier3d.relire(), chemins);
  assert.equal(JSON.parse(await readFile(envLecteur.ANYCUBIC_CLIENT_FILE, 'utf8')).app_secret,
    JSON.parse(Buffer.from(materiel.profil.base64, 'base64').toString('utf8')).app_secret);
  for (const [cle, nom] of Object.entries(CERTIFICATS_MQTT)) {
    assert.deepEqual(await readFile(join(envLecteur.ANYCUBIC_MQTT_DIR, nom)),
      Buffer.from(materiel.mqtt[cle].base64, 'base64'));
  }
  assert.equal((await lstat(envLecteur.ANYCUBIC_MQTT_DIR)).mode & 0o777, 0o700);

  // Réponse synthétique du lecteur après un relevé Cloud et un rapport MQTT partiel.
  const instant = '2026-11-30T12:05:00.000Z';
  const mqtt = valeur => ({ valeur, source: 'cloud_mqtt', horodatage: instant });
  const brut = {
    compte_associe: Boolean(apresImport.compteAtelier3d.lire()),
    etat: 'disponible', mqtt: 'mqtt_connecte', profil: 'profil_disponible',
    connexion: { compte: 'session_obtenue', flux: 'actif', dernier_rapport_mqtt: instant },
    imprimante: 'imprimante-fictive', camera_disponible: true,
    machine: { buse_c: { valeur: 22, source: 'cloud_http', horodatage: instant } },
    ace: { boitiers: [{ modele: 'ACE 2 Pro', mesures: { humidite_pct: mqtt(0) }, emplacements: [
      { numero: 1, mesures: { quantite_pct: mqtt(0) } },
      { numero: 2, mesures: { matiere: mqtt('PETG') } },
      { numero: 3, mesures: { matiere: { ...mqtt('ASA'), horodatage: '2026-11-30T11:55:00.000Z' } } },
      { numero: 4, mesures: {} },
    ] }] },
  };
  const maintenant = Date.parse(instant);
  const etat = qualifierEtat(brut, maintenant);
  assert.equal(etat.compte_associe, true);
  assert.equal(etat.connexion.compte, 'session_obtenue');
  assert.equal(etat.connexion.dernier_rapport_mqtt, instant);
  assert.equal(etat.imprimante, 'imprimante-fictive');
  assert.equal(etat.camera_disponible, true);
  assert.equal(etat.mqtt, 'mqtt_connecte');
  assert.equal(etat.machine.buse_c.fraicheur, 'fraiche');
  const [ace] = etat.ace.boitiers;
  assert.equal(ace.modele, 'ACE 2 Pro');
  assert.deepEqual(ace.mesures.humidite_pct, { ...mqtt(0), age_s: 0, fraicheur: 'fraiche' });
  assert.deepEqual(ace.emplacements.map(slot => slot.numero), [1, 2, 3, 4]);
  const [premier, deuxieme, troisieme, quatrieme] = ace.emplacements;
  assert.equal(premier.mesures.quantite_pct.valeur, 0);
  assert.equal(premier.mesures.quantite_pct.fraicheur, 'fraiche');
  assert.equal(deuxieme.mesures.matiere.fraicheur, 'fraiche');
  assert.equal(Object.hasOwn(deuxieme.mesures, 'quantite_pct'), false);
  assert.equal(troisieme.mesures.matiere.fraicheur, 'ancienne');
  assert.deepEqual(quatrieme.mesures, {});
  const coupe = qualifierEtat({ ...brut, mqtt: 'mqtt_refuse' }, maintenant);
  assert.equal(coupe.ace.boitiers[0].emplacements[0].mesures.quantite_pct.fraicheur, 'archive');
  const coffreBrut = await readFile(chemins.coffre, 'utf8');
  assert.doesNotMatch(coffreBrut, /profil-fictif-transfert-mqtt|octets-mqtt-fictifs|mot-de-passe-fictif/);
  assert.doesNotMatch(archive, /profil-fictif-transfert-mqtt|octets-mqtt-fictifs|mot-de-passe-fictif/);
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
