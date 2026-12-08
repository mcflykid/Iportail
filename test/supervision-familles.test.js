import assert from 'node:assert/strict';
import test from 'node:test';
import { changementsMaintenance, comparerInventairesMaintenance, changementMisesAJour, issuesDepuisMesures } from '../server/supervision/familles.js';
import { mesuresValides } from '../server/supervision/index.js';

test('les alertes de mémoire, volumes, conteneurs et systemd ont des signaux distincts et des seuils', () => {
  const issues = issuesDepuisMesures({
    memoire: 81,
    volume_systeme: 80,
    volume_data: 79.99,
    volume_home: null,
    dockerEnDefaut: 1,
    systemdEchecs: 1,
  });
  assert.deepEqual(issues.map(({ nom, famille, presente }) => [nom, famille, presente]), [
    ['memoire', 'memoire', true],
    ['volume_systeme', 'espace', true],
    ['volume_data', 'espace', false],
    ['docker', 'conteneurs', true],
    ['systemd', 'systemd', true],
  ]);
});

test('les signaux thermiques, RAID et Synology normalisent les états connus sans divulguer de noms', () => {
  const mesures = {
    temperature: 85,
    t_sda: 56, seuil_sda: 55,
    t_nvme0n1: 70, seuil_nvme0n1: 70,
    raidAnomalie: 1,
    raidConversion: 1,
    nas_count: 7, nas_t_1: 55, nas_disk_1: 1, nas_raid: 1, nas_scrub: 1,
    nas_volume: 90, nas_smb: 1, cifs_1: 1, nas_indisponible: 1,
  };
  const issues = issuesDepuisMesures(mesures, undefined, [], 8);
  assert.deepEqual(issues.map(({ nom, famille, presente }) => [nom, famille, presente]), [
    ['raid', 'raid', true],
    ['temperature', 'temperature', true],
    ['temperature:sda', 'temperature', true],
    ['temperature:nvme0n1', 'temperature', true],
    ['synology:indisponible', 'synology', true],
    ['synology:baie:1:temperature', 'synology', true],
    ['synology:baie:1:disque', 'synology', true],
    ['synology:inventaire', 'synology', true],
    ['synology:raid', 'synology', true],
    ['synology:scrub', 'synology', true],
    ['synology:volume', 'synology', true],
    ['synology:smb', 'synology', true],
    ['synology:partage:1', 'montages', true],
  ]);
  assert.ok(issues.every(({ incident, retabli }) => !/192\.168|\\|\/data|SNMP|token/i.test(incident + retabli)));
});

test('les valeurs inconnues restent muettes et les signaux actifs appliquent leur hystérésis', () => {
  const issues = issuesDepuisMesures({
    memoire: 79,
    volume_data: 79,
    t_sda: 53, seuil_sda: 55,
    nas_count: null, nas_disk_1: null, nas_t_1: null,
  }, (nom) => nom === 'memoire' || nom === 'volume_data' || nom === 'temperature:sda');
  assert.deepEqual(issues.map(({ nom, presente }) => [nom, presente]), [
    ['memoire', true], ['volume_data', true], ['temperature:sda', true],
  ]);
});

test('Dockhand ne répète que lors d’un changement du nombre en attente', () => {
  assert.equal(changementMisesAJour(null, 0), null);
  assert.equal(changementMisesAJour(null, 2), 'Mises à jour Dockhand en attente : 2.');
  assert.equal(changementMisesAJour(2, 2), null);
  assert.equal(changementMisesAJour(2, 3), 'Mises à jour Dockhand en attente : 3.');
  assert.equal(changementMisesAJour(3, 0), 'Mises à jour Dockhand terminées.');
});

test('maintenance signale une seule fois les catégories dont le marqueur a changé', () => {
  assert.deepEqual(changementsMaintenance(null, { apt: 1, kernel: 2, docker: 3 }), []);
  assert.deepEqual(changementsMaintenance({ apt: 1, kernel: 2, docker: 3 }, { apt: 1, kernel: 4, docker: 5 }), [
    ['kernel', 'Le noyau Linux du serveur a été mis à jour.'], ['docker', 'Une application (image Docker) a été mise à jour.'],
  ]);
  assert.deepEqual(changementsMaintenance({ apt: 1, kernel: 2, docker: 3 }, { apt: 2, kernel: 2, docker: 3 }), [
    ['apt', 'Mise à jour de paquets du serveur (APT).'],
  ]);
});

test('maintenance compare les applications et ne publie les versions que si les tags sont semver', () => {
  const avant = [
    { nom: 'portail', etat: 'running', image: 'portail:v1.2.0', empreinteImage: 'aaaaaaaaaaaaaaaa', version: 'v1.2.0' },
    { nom: 'media', etat: 'running', image: 'media:latest', empreinteImage: 'bbbbbbbbbbbbbbbb', version: null },
    { nom: 'retire', etat: 'running', image: 'retire:latest', empreinteImage: 'cccccccccccccccc', version: null },
  ];
  const courant = [
    { nom: 'portail', etat: 'running', image: 'portail:v1.3.0', empreinteImage: 'aaaaaaaaaaaaaaab', version: 'v1.3.0' },
    { nom: 'media', etat: 'running', image: 'media:latest', empreinteImage: 'bbbbbbbbbbbbbbbc', version: null },
    { nom: 'ajoute', etat: 'running', image: 'ajoute:latest', empreinteImage: 'dddddddddddddddd', version: null },
  ];
  assert.deepEqual(comparerInventairesMaintenance(avant, courant), [
    { variante: 'conteneurs-ajoutes', detail: 'ajoute' },
    { variante: 'conteneurs-retires', detail: 'retire' },
    { variante: 'docker-image', detail: 'media|latest|latest' },
    { variante: 'docker-image', detail: 'portail|v1.2.0|v1.3.0' },
  ]);
});

test('maintenance ne confond pas historique absent et inventaire vide', () => {
  assert.deepEqual(comparerInventairesMaintenance(null, [{ nom: 'portail', etat: 'running', image: null, empreinteImage: null, version: null }]), []);
  assert.deepEqual(comparerInventairesMaintenance([{ nom: '192.168.1.2', etat: 'running', image: null, empreinteImage: null, version: null }], []), []);
});

test('les mesures supervision retiennent uniquement les champs privés numériques et bornés', () => {
  const mesures = mesuresValides({
    dockerActifs: 2, dockerEnDefaut: 1, nas_count: 8, nas_t_1: 44, nas_disk_1: 1,
    cifs_1: 1, systemdEchecs: 2, misesAJour: 4, maint_apt: 123, maint_docker: 456,
    t_sda: 54, seuil_sda: 55, t_sdb: 58, seuil_sdb: 60,
    secret: 'ne pas garder', nas_t_33: 33, cifs_9: 1, maint_kernel: 'noyau',
  });
  assert.equal(mesures.dockerActifs, 2);
  assert.equal(mesures.dockerEnDefaut, 1);
  assert.equal(mesures.nas_t_1, 44);
  assert.equal(mesures.nas_disk_1, 1);
  assert.equal(mesures.cifs_1, 1);
  assert.equal(mesures.maint_apt, 123);
  assert.equal(mesures.maint_kernel, null);
  assert.equal(mesures.secret, undefined);
  assert.equal(mesures.nas_t_33, undefined);
  assert.equal(mesures.cifs_9, undefined);
  assert.equal(mesures.seuil_sda, 55);
});

test('processeur : alerte à partir de 85 °C, fin d’alerte sous 80 °C, même critère que les images de bilan', async () => {
  const { SEUIL_PROCESSEUR, RETOUR_PROCESSEUR } = await import('../server/supervision/rapport-modele.js');
  assert.deepEqual([SEUIL_PROCESSEUR, RETOUR_PROCESSEUR], [85, 80]);
  const presente = (temperature, actif = false) =>
    issuesDepuisMesures({ temperature }, () => actif, [], 8).find(({ nom }) => nom === 'temperature').presente;
  assert.equal(presente(60), false, 'un processeur à 60 °C n’est plus en alerte');
  assert.equal(presente(84.9), false);
  assert.equal(presente(85), true);
  assert.equal(presente(81, true), true, 'une alerte en cours le reste jusqu’à 80 °C');
  assert.equal(presente(79.9, true), false);
});
