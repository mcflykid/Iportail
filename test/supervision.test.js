import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { creerCollecteur, creerSupervision, creerWebhooks } from '../server/supervision/index.js';

const PAS = 300_000;
// Adresse de forme valide, réservée au transport factice des tests.
const URL_FACTICE = 'https://discord.com/api/webhooks/123456789012345678/jeton_factice_pour_la_supervision';

async function bac(t) {
  const racine = await mkdtemp(join(tmpdir(), 'portail-supervision-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  return racine;
}

async function ecrire(racine, chemin, texte) {
  const fichier = join(racine, chemin);
  await mkdir(dirname(fichier), { recursive: true });
  await writeFile(fichier, texte);
}

test('mesures Linux bornées : écarts, données manquantes et compteurs réinitialisés', async (t) => {
  const racine = await bac(t);
  async function mesures(cpu, repos, rx, tx, lecture, ecriture, uptime) {
    await Promise.all([
      ecrire(racine, 'proc/stat', `cpu ${cpu} 0 0 ${repos} 0 0 0 0 9 0\n`),
      ecrire(racine, 'proc/meminfo', 'MemAvailable: 3000 kB\nMemTotal: 4000 kB\n'),
      ecrire(racine, 'proc/net/dev', `eth0: ${rx} 0 0 0 0 0 0 0 ${tx} 0 0 0 0 0 0 0\n`),
      ecrire(racine, 'proc/diskstats', `9 0 md0 0 0 ${lecture} 0 0 0 ${ecriture} 0 0 0 0\n`),
      ecrire(racine, 'proc/uptime', `${uptime} 0\n`),
      ecrire(racine, 'proc/mdstat', 'md0 : active raid6\n  reshape = 12.5%\n'),
      ecrire(racine, 'sys/raid/degraded', '1\n'),
      ecrire(racine, 'sys/temperature', '56250\n'),
    ]);
  }
  await mesures(100, 200, 10_000, 20_000, 1000, 2000, 500);
  const lire = creerCollecteur({ racine, interfaceReseau: 'eth0', disque: 'md0', volume: 'data',
    mesurerVolume: async () => ({ blocks: 100n, bfree: 30n, bavail: 20n }) });
  assert.equal((await lire(1000)).cpu, null);
  await mesures(130, 270, 11_000, 20_500, 1010, 2002, 510);
  assert.deepEqual(await lire(11_000), {
    cpu: 30, memoire: 25, reception: 100, emission: 50, disqueLecture: 512, disqueEcriture: 102.4,
    temperature: 56.25, volume: 77.78, raidDegrades: 1, raidReconstruction: 12.5,
  });
  await mesures(10, 120, 1000, 100, 50, 2, 5);
  await ecrire(racine, 'sys/temperature', 'x'.repeat(70_000));
  await ecrire(racine, 'sys/raid/degraded', 'indisponible');
  const apres = await lire(21_000);
  for (const cle of ['cpu', 'reception', 'emission', 'disqueLecture', 'temperature', 'raidDegrades']) {
    assert.equal(apres[cle], null, cle);
  }
});

test('température hôte : priorité au fichier monté, puis capteur CPU reconnu seulement', async (t) => {
  const racine = await bac(t);
  const sys = join(racine, 'hote-sys');
  const capteur = (puce, nom, etiquettes) => Promise.all([
    ecrire(sys, `class/hwmon/${puce}/name`, `${nom}\n`),
    ...etiquettes.map(([indice, etiquette, valeur]) => Promise.all([
      ecrire(sys, `class/hwmon/${puce}/temp${indice}_label`, `${etiquette}\n`),
      ecrire(sys, `class/hwmon/${puce}/temp${indice}_input`, `${valeur}\n`),
    ])),
  ]);
  await Promise.all([
    ecrire(racine, 'proc/stat', 'cpu 100 0 0 200 0 0 0 0\n'),
    ecrire(racine, 'proc/meminfo', 'MemAvailable: 1000 kB\nMemTotal: 2000 kB\n'),
    ecrire(racine, 'proc/net/dev', ''), ecrire(racine, 'proc/diskstats', ''),
    ecrire(racine, 'proc/uptime', '100 0\n'), ecrire(racine, 'proc/mdstat', ''),
    ecrire(racine, 'sys/raid/degraded', '0\n'), ecrire(racine, 'sys/temperature', '64000\n'),
    capteur('hwmon0', 'amdgpu', [[1, 'edge', 99000]]),
    capteur('hwmon1', 'coretemp', [[1, 'Core 0', 88000], [2, 'Package id 0', 54000]]),
  ]);
  const lire = creerCollecteur({ racine, racineSys: sys, interfaceReseau: 'eth0' });
  assert.equal((await lire(1000)).temperature, 64);

  await rm(join(racine, 'sys/temperature'));
  assert.equal((await lire(2000)).temperature, 54);

  await rm(join(sys, 'class/hwmon/hwmon1'), { recursive: true });
  await capteur('hwmon2', 'k10temp', [[1, 'Tctl', 71000], [2, 'Tdie', 53000]]);
  assert.equal((await lire(3000)).temperature, 53);
  await ecrire(sys, 'class/hwmon/hwmon2/temp2_input', 'invalide\n');
  assert.equal((await lire(4000)).temperature, 71);

  await rm(join(sys, 'class/hwmon/hwmon2'), { recursive: true });
  await capteur('hwmon3', 'amdgpu', [[1, 'edge', 99000]]);
  assert.equal((await lire(5000)).temperature, null);
});

test('deux relevés distincts, hystérésis et rétablissement après redémarrage', async (t) => {
  const fichier = join(await bac(t), 'supervision.sqlite');
  let maintenant = Date.parse('2026-11-23T11:00:00Z');
  let temperature = 56;
  const messages = [];
  const notifier = creerWebhooks({ destinations: { nexus: { valeur: URL_FACTICE } },
    appeler: async (_url, options) => {
      messages.push(JSON.parse(options.body).content);
      return Response.json({ id: 'confirmation-factice' });
    } });
  const configuration = {
    fichier, horloge: () => maintenant, collecter: async () => ({ temperature, donneePrivee: URL_FACTICE }),
    envoyer: notifier, alertes: { temperature: 'nexus' },
  };
  let supervision = creerSupervision(configuration);
  const relever = () => supervision.relever();
  await Promise.all([relever(), relever()]);
  await relever();
  assert.equal(messages.length, 0);
  maintenant += PAS;
  temperature = null;
  await relever();
  maintenant += PAS;
  temperature = 56;
  await relever();
  assert.equal(messages.length, 0);
  maintenant += PAS;
  await relever();
  assert.deepEqual(messages, ['Température élevée sur le serveur.']);

  supervision.fermer();
  supervision = creerSupervision(configuration);
  t.after(() => supervision.fermer());
  maintenant += PAS;
  temperature = 53;
  await relever();
  maintenant += PAS;
  temperature = 51;
  await relever();
  assert.equal(messages.length, 1);
  maintenant += PAS;
  await relever();
  assert.deepEqual(messages, ['Température élevée sur le serveur.', 'Température du serveur revenue sous le seuil.']);
  const historique = supervision.historique(0);
  assert.equal(historique.length, 7);
  assert.doesNotMatch(JSON.stringify({ historique, messages }), /jeton_factice|donneePrivee/);
});

test('bilans de Paris : retry, persistance du créneau et purge de l’historique', async (t) => {
  const fichier = join(await bac(t), 'supervision.sqlite');
  let maintenant = Date.parse('2026-07-02T05:55:00Z');
  const messages = [];
  let panne = true;
  const notifier = creerWebhooks({ destinations: { bilan: { valeur: URL_FACTICE } },
    appeler: async (url, options) => {
      assert.equal(url, URL_FACTICE + '?wait=true');
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      const payload = JSON.parse(options.body);
      assert.deepEqual(payload.allowed_mentions, { parse: [] });
      messages.push(payload.content);
      return panne
        ? new Response('Erreur simulée', { status: 429, headers: { 'Retry-After': '400' } })
        : Response.json({ id: 'confirmation-factice' });
    } });
  const configuration = {
    fichier, horloge: () => maintenant, collecter: async () => ({ cpu: 50, memoire: 25 }),
    envoyer: notifier, bilan: 'bilan',
  };
  let supervision = creerSupervision(configuration);
  await supervision.relever();
  assert.equal(messages.length, 0);

  maintenant += PAS;
  await supervision.relever();
  assert.equal(messages.length, 1);
  assert.equal(supervision.dernierBilan(), null);
  supervision.fermer();
  supervision = creerSupervision(configuration);
  t.after(() => supervision.fermer());
  panne = false;
  maintenant += PAS;
  await supervision.relever();
  assert.equal(messages.length, 1);
  maintenant += PAS;
  await supervision.relever();
  assert.equal(messages.length, 2);
  assert.equal(supervision.dernierBilan(), '2026-07-02 08:00');

  maintenant = Date.parse('2026-07-02T19:00:00Z');
  await supervision.relever();
  assert.equal(messages.length, 3);
  assert.match(messages[2], /21:00/);
  assert.equal(supervision.dernierBilan(), '2026-07-02 21:00');
  maintenant += PAS;
  await supervision.relever();
  assert.equal(messages.length, 3);

  maintenant += 31 * 24 * 60 * 60 * 1000;
  await supervision.relever();
  assert.equal(supervision.historique(0).length, 1);
});

test('un webhook invalide ou indisponible ne révèle aucun secret', async () => {
  const journal = [];
  let appels = 0;
  const notifier = creerWebhooks({
    destinations: { nexus: { valeur: URL_FACTICE }, invalide: { valeur: URL_FACTICE.replace('discord.com', 'discord.example') } },
    journal: (message) => journal.push(message),
    appeler: async () => { appels++; throw new Error(URL_FACTICE); },
  });
  assert.equal((await notifier('invalide', 'test')).livre, false);
  assert.equal((await notifier('nexus', 'test')).livre, false);
  assert.equal(appels, 1);
  assert.deepEqual(journal, ['[supervision] envoi impossible', '[supervision] envoi impossible']);
});

test('une limite Discord reste active pour une nouvelle alerte arrivant dans la file', async (t) => {
  const racine = await bac(t);
  let maintenant = Date.parse('2026-11-23T06:55:00Z');
  let appels = 0;
  const messages = [];
  const envoyer = creerWebhooks({ destinations: { nexus: { valeur: URL_FACTICE } },
    appeler: async (_url, options) => {
      appels++;
      messages.push(JSON.parse(options.body).content);
      return appels === 1
        ? new Response('', { status: 429, headers: { 'Retry-After': '400' } })
        : Response.json({ id: 'confirmation-factice' });
    } });
  const supervision = creerSupervision({
    fichier: ':memory:', collecter: creerCollecteur({ racine }), horloge: () => maintenant,
    envoyer, alertes: { temperature: 'nexus' }, bilan: 'nexus',
  });
  t.after(() => supervision.fermer());
  await ecrire(racine, 'sys/temperature', '46000\n');
  await supervision.relever();
  maintenant += PAS;
  await ecrire(racine, 'sys/temperature', '58000\n');
  await supervision.relever();
  assert.equal(appels, 1);
  maintenant += PAS;
  await supervision.relever();
  assert.equal(appels, 1);
  maintenant += PAS;
  await supervision.relever();
  assert.equal(appels, 3);
  assert.deepEqual(messages.slice(1), ['Température élevée sur le serveur.', messages[0]]);
});

test('disques physiques : compteurs persistés, température facultative et disques amovibles exclus', async (t) => {
  const racine = await bac(t);
  const racineSys = join(racine, 'noyau');
  const fichierEtat = join(racine, 'compteurs.json');
  for (const [dev, amovible] of [['sda', '0'], ['nvme0n1', '0'], ['sdb', '1']]) {
    await ecrire(racineSys, 'block/' + dev + '/removable', amovible);
  }
  await ecrire(racineSys, 'block/sda/device/model', 'ST3000VN007-2AH1');
  await ecrire(racineSys, 'block/sda/device/hwmon/hwmon0/temp1_input', '41000');
  async function compteurs(uptime, secteurs) {
    await ecrire(racine, 'proc/uptime', String(uptime));
    await ecrire(racine, 'proc/diskstats', ['sda', 'nvme0n1', 'sdb']
      .map((dev) => '8 0 ' + dev + ' 0 0 ' + secteurs + ' 0 0 0 ' + secteurs * 2).join('\n'));
  }
  const opts = { racine, racineSys, fichierEtat };
  const date = Date.now();
  await compteurs(100, 20);
  const initial = await creerCollecteur(opts)(date);
  assert.equal(initial.t_sda, 41);
  assert.equal(initial.t_nvme0n1, null);
  assert.equal(initial.dl_sda, null);
  assert.ok(!Object.hasOwn(initial, 'dl_sdb'));
  await compteurs(110, 30);
  const suivant = await creerCollecteur(opts)(date + 10_000);
  assert.equal(suivant.dl_sda, 512);
  assert.equal(suivant.de_nvme0n1, 1024);
});

test('VPN : deux relevés pour le défaut et le rétablissement, aucun rappel identique', async () => {
  let date = Date.UTC(2026, 10, 24), vpn = 1;
  const messages = [];
  const supervision = creerSupervision({
    fichier: ':memory:', alertes: { vpn: 'nexus' }, horloge: () => date,
    collecter: () => ({ vpn }), envoyer: async (_alias, texte) => { messages.push(texte); return { livre: true }; },
  });
  const avancer = async () => { await supervision.relever(); date += PAS; };
  try {
    await avancer();
    assert.equal(messages.length, 0);
    await avancer(); await avancer();
    assert.equal(messages.length, 1);
    vpn = 0;
    await avancer();
    assert.equal(messages.length, 1);
    await avancer(); await avancer();
    assert.equal(messages.length, 2);
    assert.match(messages[1], /de nouveau sécurisé/);
  } finally { supervision.fermer(); }
});
