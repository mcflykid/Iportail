import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { creerCarteNexus, lireCarteFreebox, lireCarteSynology } from '../server/prive/sources/serveurs.js';
import { presenterReseau } from '../server/prive/sources/reseau-natif.js';
import { collecterMesuresAppareils, lireCourbe } from '../server/notifications.js';
import { mesuresValides } from '../server/supervision/index.js';
import { ouvrirStockage } from '../server/supervision/stockage.js';

test('carte Serveur lit charge Unix, dernier démarrage et température sur des montages simulés', async () => {
  const racine = await mkdtemp(join(tmpdir(), 'nexus-carte-'));
  try {
    await Promise.all(['proc', 'sys', 'volumes/data', 'class/hwmon/hwmon0'].map((p) => mkdir(join(racine, p), { recursive: true })));
    await Promise.all(Object.entries({ 'proc/loadavg': '0.11 0.22 0.33 1/400 42',
      'proc/uptime': '3600.06 30000.00', 'proc/meminfo': 'MemTotal: 1000 kB\nMemAvailable: 600 kB\n',
      'sys/temperature': '64000', 'class/hwmon/hwmon0/fan1_input': '0',
      'class/hwmon/hwmon0/fan2_input': '1050', 'proc/mdstat': 'md0 : active raid6 sda[0]\n  1024 blocks [7/7] [UUUUUUU]\n' }).map(([p, v]) => writeFile(join(racine, p), v)));
    const maintenant = 1800000000000;
    const d = await creerCarteNexus({ SUPERVISION_RACINE: racine, DISQUES_SYS: racine }, () => maintenant)();
    assert.equal(d.dateReleve, maintenant);
    assert.equal(d.mesures.find((m) => m.libelle === 'Charge 5m').valeur, 0.22);
    assert.equal(d.mesures.find((m) => m.libelle === 'RAM').valeur, 40);
    assert.equal(d.mesures.find((m) => m.libelle === 'Temp. CPU').etat, 'attention');
    assert.equal(d.mesures.find((m) => m.libelle === 'Démarrage').valeur, maintenant - 3600060);
    assert.equal(d.mesures.find((m) => m.libelle === 'En service').valeur, 3600.06);
    assert.equal(d.volumes[0].nom, 'Données');
    assert.deepEqual(d.sections.find((s) => s.titre === 'Ventilation').mesures.map((m) => m.valeur), [0, 1050]);
    assert.equal(d.mesures.find((m) => m.libelle === 'RAID').valeur, 'Normal');
  } finally { await rm(racine, { recursive: true, force: true }); }
});

test('cartes DSM et Freebox extraient la capacité et les capteurs sans propager les numéros de série', async () => {
  const maintenant = 1_800_000_000_123;
  const dsm = await lireCarteSynology(async (url) => {
    const api = new URL(url, 'https://127.0.0.1').searchParams.get('api');
    return { success: true, data: {
      'SYNO.Core.System': { sys_temp: 42, uptime: 5000, serial: 'ne-pas-rendre' },
      'SYNO.Core.System.Utilization': { cpu: { total_load: 25 }, memory: { real_usage: 37 } },
      'SYNO.Storage.CGI.Storage': { disks: [{ bay: 3, model: 'Disque C', temp: 44, status: 'failing' }, { bay: 1, model: 'Disque A', temp: 40, status: 'normal', serial: 'serie-fictive-interne' }], volumes: [{ used_size: 80, free_size: 20, total_size: 100, status: 'normal' }] },
    }[api] };
  }, {}, () => maintenant);
  assert.equal(dsm.dateReleve, maintenant);
  assert.equal(dsm.disques[0].modele, 'Disque A');
  assert.deepEqual(dsm.disques.map((d) => [d.position, d.etat]), [[1, 'ok'], [3, 'erreur']]);
  assert.equal(dsm.sections[0].mesures[1].valeur, 80);
  assert.doesNotMatch(JSON.stringify(dsm), /ne-pas-rendre|serie-fictive-interne/);
  const fbx = await lireCarteFreebox(async (cle) => ({
    systeme: { uptime_val: 60, fans: [{ name: 'Ventilateur', speed: 1000 }], sensors: [{ name: 'CPU', value: 55 }] },
    disques: [{ temperature: 46, partitions: [{ total_bytes: 100, free_bytes: 80 }] }],
    connexion: { rate_down: 100_000, rate_up: 10_000 },
  }[cle]));
  assert.equal(fbx.sections[2].mesures[0].valeur, 80);
  assert.equal(fbx.disques[0].etat, 'attention');
  // L’état de la ligne n’existe pas dans les mesures : il est projeté à part pour l’Aperçu, depuis connexion.state.
  assert.equal(fbx.etatConnexion, null, 'état absent de la réponse : rien d’inventé');
  for (const [state, attendu] of [['up', 'En ligne'], ['down', 'Hors ligne'], ['going_up', 'Connexion'], ['going_down', 'Déconnexion'], ['toString', null], ['<b>', null]]) {
    const carte = await lireCarteFreebox(async (cle) => (cle === 'connexion' ? { state, rate_down: 1, rate_up: 1 } : null));
    assert.equal(carte.etatConnexion, attendu, state);
    assert.ok(!carte.mesures.some((m) => m.libelle === 'État'), 'aucune mesure ajoutée aux widgets');
  }
  // Un état qui n’est pas une chaîne n’est jamais converti en clé : les mesures restent servies.
  for (const state of [{ toString: null }, ['up'], 42]) {
    const carte = await lireCarteFreebox(async (cle) => (cle === 'connexion' ? { state, rate_down: 2000, rate_up: 1 } : null));
    assert.equal(carte.etatConnexion, null);
    assert.equal(carte.mesures.find((m) => m.libelle === 'Débit ↓').valeur, 2000);
  }
});

test('réseau regroupe les accès et ne transmet pas de MAC ni les adresses invalides', () => {
  const d = presenterReseau([
    { primary_name: 'Serveur', active: true, last_activity: 1_800_000_000, l2ident: { id: 'AA:BB:CC:DD:EE:FF' }, access_point: { name: 'Netgear' }, ip: '192.0.2.2' },
    { primary_name: 'Téléphone', active: false, reachable: true, access: 'wifi', ip: '192.0.2.3' },
    { primary_name: 'AA:BB:CC:DD:EE:00', active: false, ip: 'non-valide' },
  ], '{"192.0.2.2":"NAS"}');
  assert.equal(d.connectes, 1);
  assert.deepEqual(d.groupes[1].appareils[0], { nom: 'NAS', adresse: '192.0.2.2', enLigne: true, derniereActivite: '2027-01-15T08:00:00.000Z' });
  assert.equal(d.groupes[2].appareils.length, 0);
  assert.equal(d.autres[0].enLigne, false);
  assert.equal(d.autres[1].adresse, '');
  assert.equal(d.autres[1].derniereActivite, null);
  assert.doesNotMatch(JSON.stringify(d), /AA:BB/i);
});

test('la supervision conserve les octets/s et renvoie les courbes de réseau et de serveur', async () => {
  const date = 1800000000000;
  const mesures = await collecterMesuresAppareils({
    lireFreeboxNative: async (cle) => cle === 'connexion' ? { rate_down: 3_700_000, rate_up: 16_000 } : { sensors: [{ id: 'CPU-1', value: 84 }] },
    lireCarteSynology: async () => ({ mesures: [{ libelle: 'Temp. NAS', valeur: 42 }] }),
  }, { temperature: 58 });
  assert.equal(mesures.fbx_descendant, 3_700_000);
  assert.equal((await collecterMesuresAppareils({ lireCarteSynology: async () => { throw new Error(); } }, {})).t_synology, null);
  assert.equal((await collecterMesuresAppareils({ lireCarteSynology: async () =>
    ({ demo: true, mesures: [{ libelle: 'Temp. NAS', valeur: 41 }] }) }, {})).t_synology, null);
  assert.equal((await collecterMesuresAppareils({ lireCarteSynology: async () =>
    ({ mesures: [{ libelle: 'Température interne', valeur: 0 }] }) }, {})).t_synology, 0);
  const propres = mesuresValides(mesures);
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-courbes-'));
  try {
    const fichier = join(dossier, 'supervision.sqlite');
    const stockage = ouvrirStockage(fichier);
    stockage.ajouter(date, propres);
    const db = new DatabaseSync(fichier, { readOnly: true });
    try {
      assert.deepEqual(lireCourbe(db, 'freebox', '24h', date).points.at(-1).valeurs, [3700, 16]);
      assert.deepEqual(lireCourbe(db, 'equipements', '24h', date).points.at(-1).valeurs, [58, 42, 84]);
    } finally { db.close(); stockage.fermer(); }
  } finally { await rm(dossier, { recursive: true, force: true }); }
});


test('la carte Freebox projette des compteurs et des mesures sans identifier les appareils', async () => {
  const fbx = await lireCarteFreebox(async (cle) => ({
    appels: 0,
    systeme: { uptime_val: 60, fans: [{ speed: 0 }], sensors: [{ id: 'temp_cpus', value: 54 }, { id: 'temp_hdd', value: 37 }] },
    disques: [{ partitions: [{ total_bytes: 100, free_bytes: 80 }, { total_bytes: 10, free_bytes: 20 }] }],
  }[cle]), 1_800_000_000_000, async () => [
    { active: true, access: 'wifi', id: 'identifiant-fictif', ip: '192.0.2.4' },
    { active: true, access: 'ethernet' }, { active: true, l2ident: { type: 'mac' } }, { active: false, access: 'wifi' },
  ]);
  assert.deepEqual(fbx.sections.find((s) => s.titre === 'Appareils').mesures.map((m) => [m.libelle, m.valeur]),
    [['En ligne', 3], ['Wi-Fi', 1], ['Ethernet', 1], ['Non classé', 1]]);
  assert.equal(fbx.sections[2].mesures.find((m) => m.unite === 'o').valeur, 80);
  assert.equal(fbx.sections[2].mesures.find((m) => m.unite === '°C').valeur, 37);
  assert.equal(fbx.sections[1].mesures[0].valeur, 0);
  assert.doesNotMatch(JSON.stringify(fbx), /identifiant-fictif|192\.0\.2\.4/);
});
