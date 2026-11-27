import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { presenterKobra } from '../server/prive/sources/kobra.js';
import { creerCarteNexus, lireCarteSynology } from '../server/prive/sources/serveurs.js';
import { creerLecteurHoteSupervision } from '../server/supervision/hote.js';
import { creerMedias } from '../server/medias/index.js';
import { creerSources } from '../server/sources/index.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

test('Synology DSM : mêmes baies, températures et volumes que les capteurs HA simulés', async () => {
  const ha = { baies: [[1, 'normal', 34], [8, 'failing', 51]],
    volumes: [[1, 800_000_000_000, 200_000_000_000, 600_000_000_000],
      [2, 100_000_000_000, 75_000_000_000, 25_000_000_000]], temperature: 39 };
  const dsm = await lireCarteSynology(async (chemin) => {
    const api = new URL(chemin, 'https://nas.example.test').searchParams.get('api');
    return { success: true, data: {
      'SYNO.DSM.Info': { temperature: '39' },
      'SYNO.Core.System.Utilization': {},
      'SYNO.Storage.CGI.Storage': {
        disks: [{ bay: 8, status: 'failing', temp: 51 }, { bay: 1, status: 'normal', temp: 34 }],
        volumes: [{ id: 'volume_1', status: 'normal', size: { total: '800000000000', used: '200000000000' } },
          { id: 'volume_2', status: 'normal', total_size: 100_000_000_000, free_size: 25_000_000_000 }],
      },
    }[api] };
  });
  const etats = { ok: 'normal', erreur: 'failing' };
  assert.deepEqual(dsm.disques.map((d) => [d.position, etats[d.etat], d.temperature]), ha.baies);
  assert.deepEqual(dsm.volumes.map((v) => [v.position, v.total, v.utilise, v.libre]), ha.volumes);
  assert.equal(dsm.mesures.find((m) => m.libelle === 'Temp. NAS').valeur, ha.temperature);
});

test('Serveur : mêmes neuf températures, RAID et montages manquants que les capteurs HA simulés', async (t) => {
  const racine = await mkdtemp(join(tmpdir(), 'nexus-parite-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const ha = { temperatures: [32, 34, 35, 38, 39, 40, 41, 42, 48], raid: 'Dégradé', montagesManquants: [2] };
  const temperaturesSata = [32, 34, 35, 38, 39, 40, 41, 42];
  const fichiers = {
    'proc/mdstat': 'md0 : active raid6 sda[0]\n      100000 blocks [7/6] [UUU_UUU]\n',
    'sys/raid/degraded': '1\n',
    'proc/mounts': '//nas/films /partages/films cifs rw 0 0\n/dev/sda /partages/series ext4 rw 0 0\n',
  };
  for (const [i, disque] of [...'abcdefgh'].entries()) {
    fichiers['block/sd' + disque + '/removable'] = '0';
    fichiers['block/sd' + disque + '/device/hwmon/hwmon1/temp1_input'] = String(temperaturesSata[i] * 1000);
  }
  fichiers['block/nvme0n1/removable'] = '0';
  fichiers['block/nvme0n1/device/hwmon7/temp1_input'] = '48000';
  for (const [chemin, contenu] of Object.entries(fichiers)) {
    const fichier = join(racine, chemin);
    await mkdir(dirname(fichier), { recursive: true });
    await writeFile(fichier, contenu);
  }
  const carte = await creerCarteNexus({ SUPERVISION_RACINE: racine, DISQUES_SYS: racine })();
  const montages = await creerLecteurHoteSupervision({ racine, montages: '/partages/films,/partages/series' }).lireMontages();
  assert.deepEqual(carte.disques.map((d) => d.temperature), ha.temperatures);
  assert.equal(carte.mesures.find((m) => m.libelle === 'RAID').valeur, ha.raid);
  assert.deepEqual(Object.entries(montages).filter(([, manquant]) => manquant).map(([id]) => Number(id.slice(5))), ha.montagesManquants);
});

test('Kobra S1 et ACE 2 Pro : mêmes températures, progression, durée et séchage que les capteurs HA simulés', async () => {
  const ha = { buse: 211, plateau: 57, progression: 42, restant: 95, temperatureAce: 45, humidite: 24, sechage: 'on', restantAce: 25 };
  const { kobra, ace, mesures, etats } = presenterKobra({ availability: 'online',
    printer: { job_state: 'printing', curr_nozzle_temp: 211, curr_hotbed_temp: 57,
      job_progress: 42, job_time_remaining: 95, boxes: [{ temperature: 45, humidity: 24, drying: { is_drying: true, remaining_time: 25 } }] },
  });
  assert.deepEqual(mesures, { kobra_buse: ha.buse, kobra_plateau: ha.plateau, ace_temperature: ha.temperatureAce, ace_humidite: ha.humidite });
  assert.ok(kobra.some(([l, v, unite]) => l === 'Avancement' && v === ha.progression && unite === '%'));
  assert.ok(kobra.some(([l, v, unite]) => l === 'Restant' && v === ha.restant && unite === 'min'));
  assert.equal(etats.ace, ha.sechage);
  assert.ok(ace.some(([l, v, unite]) => l === 'Restant' && v === ha.restantAce && unite === 'min'));
  assert.deepEqual(ace[0], ['Séchage', 'En cours']);
});

test('Plex et Tautulli couvrent les lectures et les ajouts du script HA simulé', async (t) => {
  const ha = { lecture: 'Film en cours', progression: 40, ajout: 'Film ajouté' };
  const env = { PLEX_URL: 'https://plex.example.test', PLEX_TOKEN: 'plex-test',
    TAUTULLI_URL: 'https://tautulli.example.test', TAUTULLI_API_KEY: 'tautulli-test', HOME_ASSISTANT_DESACTIVE: '1' };
  const appeler = async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(options.redirect, 'error');
    if (pathname === '/status/sessions') {
      return Response.json({ MediaContainer: { Metadata: [{ title: 'Film en cours', duration: 100_000, viewOffset: 40_000, Player: { state: 'playing' } }] } });
    }
    if (pathname === '/library/recentlyAdded') {
      return Response.json({ MediaContainer: { Metadata: [{ type: 'movie', title: 'Film ajouté', year: 2026 }] } });
    }
    assert.equal(pathname, '/api/v2');
    assert.equal(searchParams.get('cmd'), 'get_activity');
    return Response.json({ response: { result: 'success', data: {
      sessions: [{ title: 'Film en cours', progress_percent: '40', state: 'playing' }],
    } } });
  };
  t.mock.method(globalThis, 'fetch', appeler);
  const sources = creerSources({ env });
  const privees = creerSourcesPrivees({ env, appelerHttp: appeler });
  const [publicPlex, ajouts, priveTautulli] = await Promise.all([
    sources.lire('lecture'), creerMedias({ env }).lister('recents'), privees.lire('service', 'tautulli'),
  ]);
  assert.equal(publicPlex.demo, false);
  assert.deepEqual(publicPlex.lectures.map(({ titre, progression }) => [titre, progression]), [[ha.lecture, ha.progression]]);
  assert.equal(ajouts.demo, false);
  assert.deepEqual(ajouts.elements.map(({ titre }) => titre), [ha.ajout]);
  assert.equal(priveTautulli.demo, false);
  assert.deepEqual(priveTautulli.sessions.map(({ titre, progression }) => [titre, progression]), [[ha.lecture, ha.progression]]);
});
