import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { stderrSansAvertissementSqlite } from './fixtures/stderr-node.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerAcces, ACCES } from '../server/prive/acces.js';

const appairage = ['a1'.repeat(32), 'b2'.repeat(32), '414243', '444546'].join(':');
const adresse = '192.168.99.42', identifiant = 'identifiant-fictif-unique';
const cible = { domain: 'apple_tv', title: 'Apple TV du salon', unique_id: identifiant,
  data: { address: adresse, identifiers: [identifiant, 'identifiant-secondaire'], credentials: { 3: appairage, 4: appairage, 5: appairage } } };
const autre = { domain: 'apple_tv', title: 'Séjour (Apple TV 4K gen 3)', data: {} };

test('l’import réel sur un faux fichier sélectionne une entrée, chiffre et masque les accès', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'appletv-import-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const entree = join(dossier, 'config.json');
  const contenu = JSON.stringify({ data: { entries: [cible, autre] } });
  await writeFile(entree, contenu, { mode: 0o400 });
  const env = { DATA_DIR: dossier, APPLETV_COMPANION_PORT: '49152' };
  const variablesAutorisees = ACCES.appletv.map((c) => c.variable);
  creerCoffre({ dossier }).ecrire('PLEX_TOKEN', 'jeton-fictif');
  const r = spawnSync(process.execPath, ['outils/importer-appletv-ha.mjs', entree], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const v of [appairage, adresse, identifiant]) assert.ok(!r.stdout.includes(v) && !r.stderr.includes(v));
  assert.equal(await readFile(entree, 'utf8'), contenu);
  const coffre = creerCoffre({ dossier, variablesAutorisees, lectureStricte: true });
  assert.equal(coffre.lire('APPLETV_COMPANION_CREDENTIALS'), appairage);
  assert.equal(coffre.lire('APPLETV_AIRPLAY_CREDENTIALS'), appairage);
  assert.equal(coffre.lire('APPLETV_RAOP_CREDENTIALS'), appairage);
  assert.equal(coffre.lire('APPLETV_ADRESSE'), adresse);
  assert.equal(coffre.lire('APPLETV_IDENTIFIANT'), identifiant);
  assert.equal(coffre.lire('APPLETV_IDENTIFIANTS'), JSON.stringify(cible.data.identifiers));
  assert.equal(coffre.lire('APPLETV_COMPANION_PORT'), '49152');
  assert.equal(coffre.lire('PLEX_TOKEN'), 'jeton-fictif');
  const sorties = [await readFile(join(dossier, 'coffre.json'), 'utf8'), JSON.stringify(creerAcces({ coffre }).etat())];
  for (const sortie of sorties) for (const v of [appairage, adresse, identifiant, '49152']) assert.ok(!sortie.includes(v));
});

test('un doublon, un lien symbolique et un Companion invalide laissent le coffre intact', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'appletv-import-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const entree = join(dossier, 'config.json');
  const cheminCoffre = join(dossier, 'coffre.json');
  creerCoffre({ dossier }).ecrire('PLEX_TOKEN', 'jeton-fictif');
  const avant = await readFile(cheminCoffre, 'utf8');
  const env = { DATA_DIR: dossier };
  const lancer = (chemin) => spawnSync(process.execPath, ['outils/importer-appletv-ha.mjs', chemin], { env, encoding: 'utf8' });
  const invalide = { ...cible, data: { ...cible.data, credentials: { 4: 'secret-fictif-incorrect' } } };
  for (const entries of [[cible, cible], [invalide], [autre]]) {
    await writeFile(entree, JSON.stringify({ data: { entries } }));
    const r = lancer(entree);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(stderrSansAvertissementSqlite(r), 'Import Apple TV refusé.\n');
    assert.equal(await readFile(cheminCoffre, 'utf8'), avant);
  }
  await writeFile(entree, JSON.stringify({ data: { entries: [cible, autre] } }));
  const lien = join(dossier, 'lien.json');
  await symlink(entree, lien);
  assert.equal(lancer(lien).status, 1);
  assert.equal(await readFile(cheminCoffre, 'utf8'), avant);
  assert.equal(lancer(entree).status, 0, 'le port peut être renseigné dans le coffre après l’import');
});
