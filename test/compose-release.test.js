import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const outil = new URL('../outils/compose-release.mjs', import.meta.url);
const image = 'ghcr.io/exemple/iportail';
const digest = 'sha256:' + 'a'.repeat(64);

test('la release garde le Compose historique sur stdout quand aucun bundle est demandé', () => {
  const resultat = spawnSync(process.execPath, [outil.pathname, image, digest], { encoding: 'utf8' });
  assert.equal(resultat.status, 0, resultat.stderr);
  assert.match(resultat.stdout, new RegExp(`image: "${image}\\@${digest}"`));
});

test('le bundle publie les overlays réseau et proxy avec la même image épinglée', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compose-release-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const resultat = spawnSync(process.execPath, [outil.pathname, image, digest, '--bundle', dossier], { encoding: 'utf8' });
  assert.equal(resultat.status, 0, resultat.stderr);

  const compose = await readFile(join(dossier, 'compose.yaml'), 'utf8');
  const domaine = await readFile(join(dossier, 'compose.domaine.yaml'), 'utf8');
  assert.equal(domaine, await readFile(new URL('../compose.domaine.yaml', import.meta.url), 'utf8'));
  const reseau = await readFile(join(dossier, 'compose.reseau-media.yaml'), 'utf8');
  const proxy = await readFile(join(dossier, 'compose.docker.yaml'), 'utf8');
  assert.match(compose, new RegExp(`image: "${image}\\@${digest}"`));
  assert.match(reseau, /default: \{\}/);
  assert.match(reseau, /external: true/);
  assert.match(reseau, /\$\{IPORTAIL_RESEAU_MEDIA:\?/);
  assert.match(proxy, new RegExp(`image: "${image}\\@${digest}"`));
  assert.doesNotMatch(proxy, /^\s*build:/m);
  assert.match(proxy, /network_mode: none/);
  assert.match(proxy, /docker-lecture:\/docker-lecture:ro/);
  assert.match(proxy, /healthcheck:[\s\S]+connect\('\/docker-lecture\/proxy\.sock'\)/);
  const supervision = await readFile(join(dossier, 'compose.supervision-hote.yaml'), 'utf8');
  assert.match(supervision, /SUPERVISION_ACTIVE: "1"/);
  assert.match(supervision, /\/proc\/net\/dev:\/lecture\/supervision\/proc\/net\/dev:ro/);
  assert.match(supervision, /\/sys\/devices:\/lecture\/sys\/devices:ro/);
});
