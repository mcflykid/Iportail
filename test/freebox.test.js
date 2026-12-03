import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerBoutique } from '../server/prive/boutique.js';
import { projectionPublique, valider } from '../server/disposition.js';

const prefixe = 'sensor.sejour_freebox_v7_r1_';
const date = Math.floor(Date.now() / 300_000) * 300_000;
const donnees = [
  ['device_tracker.freebox_v7_r1', 'home'],
  ['device_tracker.telephone_personnel', 'home'],
  [prefixe + 'debit_descendant', '3700', { anciens: [[-361, '300'], [-10, '100'], [-9, '120'], [-5, 'unavailable']] }],
  [prefixe + 'debit_montant', '42', { anciens: [[-10, '7']] }],
  [prefixe + 'temperature_cpu_maitre', '63'],
  [prefixe + 'temperature_cpu_esclave', '76'],
  [prefixe + 'temperature_cpu_ap', '70'],
  [prefixe + 'sonde_1', '90'],
  [prefixe + 'disque_dur_1', '44'],
  [prefixe + 'espace_libre_du_disque', '28.5'],
  [prefixe + 'appels_manques', '0'],
  [prefixe + 'ventilateur_1', '0'],
  [prefixe + 'ventilateur_2', '1240'],
  ['switch.sejour_freebox_v7_r1_wi_fi', 'off'],
  ['button.sejour_freebox_v7_r1_redemarrer', '192.0.2.20'],
  [prefixe + 'temperature_cpu_inactive', '120', { disabled_by: 'user' }],
  [prefixe + 'temperature_cpu_autre', '130', { platform: 'autre' }],
];

async function baseHa(t, lignes) {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-freebox-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const env = { HOME_ASSISTANT_DB: join(dossier, 'ha.db'), HOME_ASSISTANT_ENTITY_REGISTRY: join(dossier, 'registre.json') };
  await writeFile(env.HOME_ASSISTANT_ENTITY_REGISTRY, JSON.stringify({ data: { entities: lignes.map(([entity_id, , { anciens, ...config } = {}]) =>
    ({ platform: 'freebox', entity_id, ...config })) } }));
  const db = new DatabaseSync(env.HOME_ASSISTANT_DB);
  try {
    db.exec('CREATE TABLE states_meta (metadata_id INTEGER PRIMARY KEY, entity_id TEXT); CREATE TABLE states (state_id INTEGER PRIMARY KEY, metadata_id INTEGER, state TEXT, last_updated_ts REAL);');
    const meta = db.prepare('INSERT INTO states_meta VALUES (?, ?)');
    const inserer = db.prepare('INSERT INTO states (metadata_id, state, last_updated_ts) VALUES (?, ?, ?)');
    lignes.forEach(([id, etat, { anciens = [] } = {}], index) => {
      meta.run(index + 1, id);
      for (const [minutes, valeur] of [...anciens, [0, etat]]) inserer.run(index + 1, valeur, (date + minutes * 60_000) / 1000);
    });
  } finally { db.close(); }
  return env;
}

test('la Boutique et la disposition proposent Grand uniquement pour la Freebox', async (t) => {
  const env = await baseHa(t, []);
  const boutique = creerBoutique({ dossier: join(env.HOME_ASSISTANT_DB, '..'), env });
  const freebox = (await boutique.lister()).find(({ id }) => id === 'freebox');
  assert.deepEqual(freebox.tailles, [[2, 2], [4, 2], [4, 4]]);
  assert.equal(freebox.nature, 'materiel');
  assert.ok(freebox.apercuRiche.valeurs.some(({ libelle }) => libelle === 'Wi-Fi'));
  const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url)));
  d.pages.push({ id: 'test-fbx', prive: true, elements: [{ type: 'widget', id: 'test-fbx', col: 0, lig: 0, w: 4, h: 4 }] });
  d.widgets['test-fbx'] = { type: 'prive-conteneur', label: 'Freebox', config: { service: 'freebox', conteneur: 'freebox' } };
  const v = valider(d);
  assert.equal(v.ok, true, JSON.stringify(v.erreurs));
  assert.deepEqual(v.disposition.widgets['test-fbx'].config, { appareil: 'freebox' });
  assert.doesNotMatch(JSON.stringify(projectionPublique(v.disposition)), /test-fbx/);
  d.widgets['test-fbx'].config.service = 'imprimante';
  assert.equal(valider(d).ok, false);
});

test('Freebox OS : la carte expose le même jeu de mesures avec un jeton déjà autorisé', async () => {
  const { creerLecteurFreeboxNatif } = await import('../server/prive/sources/freebox-native.js');
  const reponses = {
    'login/': { challenge: 'fictif' }, 'login/session/': { session_token: 'session-fictive' },
    'connection/': { state: 'up', rate_down: 3_700_000, rate_up: 42_000 },
    'lan/browser/pub/': [{ active: true, primary_name: 'telephone_personnel' }],
    'system/': { sensors: [{ id: 'temp_cpum', value: 76 }, { id: 'temp_hdd', value: 44 }], fans: [{ speed: 0 }, { speed: 1240 }] },
    'storage/disk/': [{ partitions: [{ total_bytes: 200, free_bytes: 57 }] }],
    'call/log/': [],
    'wifi/config/': { enabled: false },
  };
  const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: 'https://box.invalid', FREEBOX_APP_TOKEN: 'fictif' }, async (url, { method }) => {
    const chemin = url.pathname.slice('/api/v8/'.length);
    assert.equal(method, chemin === 'login/session/' ? 'POST' : 'GET');
    assert.ok(Object.hasOwn(reponses, chemin), chemin);
    return Response.json({ success: true, result: reponses[chemin] });
  });
  const lignes = await lecteur.valeurs();
  assert.deepEqual(lignes, [
    ['État', 'En ligne'], ['Appareils', 1], ['Débit ↓', 3_700_000, 'o/s'], ['Débit ↑', 42_000, 'o/s'],
    ['Processeur', 76, '°C'], ['Wi-Fi', 'Éteint'], ['Ventilo 1', 0, 'tr/min'], ['Ventilo 2', 1240, 'tr/min'],
    ['Disque dur', 44, '°C'], ['Libre', 28.5, '%'], ['Manqués', 0],
    ['Appareils actifs', [{ nom: 'telephone_personnel' }]],
  ]);
});
