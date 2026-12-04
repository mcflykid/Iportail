import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { composePresent, lancerCompose } from '../outils/banc/compose.mjs';

const outil = new URL('../outils/compose-release.mjs', import.meta.url);
const racine = new URL('../', import.meta.url);
const image = 'ghcr.io/exemple/iportail';
const digest = 'sha256:' + 'a'.repeat(64);

const sauterCompose = composePresent || process.env.IPORTAIL_EXIGER_COMPOSE === '1' ? false : 'Docker Compose requis.';

test('la release fournit le Compose standard et le raccordement optionnel Fichiers', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compose-release-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const produire = (...args) => spawnSync(process.execPath, [outil.pathname, image, digest, ...args], { encoding: 'utf8' });
  const lot = produire('--bundle', dossier);
  assert.equal(lot.status, 0, lot.stderr);
  assert.deepEqual(await readdir(dossier), ['compose.fichiers.yaml', 'compose.yaml', 'iportail.env.exemple']);
  const compose = await readFile(join(dossier, 'compose.yaml'), 'utf8');
  const standard = produire();
  assert.equal(standard.status, 0, standard.stderr);
  assert.equal(standard.stdout, compose);
  assert.equal(compose.split(image + '@' + digest).length - 1, 2);
  assert.doesNotMatch(compose, /IPORTAIL_IMAGE|^\s*build:/m);
  assert.match(compose, /^      IPORTAIL_CANAL: stable$/m);
  const fragment = await readFile(join(dossier, 'compose.fichiers.yaml'), 'utf8');
  assert.match(fragment, /FICHIERS_RACINE: \/fichiers/);
  assert.match(fragment, /source: \$\{IPORTAIL_DOSSIER_FICHIERS:\?/);
  assert.match(fragment, /create_host_path: false/);
  assert.doesNotMatch(fragment, /\/Users\/|\/home\/|\/Volumes\//);
  const env = await readFile(join(dossier, 'iportail.env.exemple'), 'utf8');
  assert.match(env, /^IPORTAIL_DOSSIER_FICHIERS=\s*$/m);
  assert.match(env, /^COMPOSE_PATH_SEPARATOR=:\s*$/m);
  assert.match(env, /^COMPOSE_FILE=compose\.yaml\$\{IPORTAIL_DOSSIER_FICHIERS:\+\:compose\.fichiers\.yaml\}$/m);
});

test('les deux compositions de supervision lisent le réseau de l’hôte', async t => {
  const resultat = spawnSync(process.execPath, [outil.pathname, image, digest], { encoding: 'utf8' });
  assert.equal(resultat.status, 0, resultat.stderr);
  const compose = resultat.stdout;
  const supervision = await readFile(new URL('../compose.supervision-hote.yaml', import.meta.url), 'utf8');
  assert.match(compose, /^# HOTE\s+- \/proc\/1\/net\/dev:\/lecture\/supervision\/proc\/net\/dev:ro$/m);
  assert.match(supervision, /^\s+- \/proc\/1\/net\/dev:\/lecture\/supervision\/proc\/net\/dev:ro$/m);
  assert.doesNotMatch(compose, /\/proc\/net\/dev:\/lecture\/supervision\/proc\/net\/dev:/);
  assert.doesNotMatch(supervision, /\/proc\/net\/dev:\/lecture\/supervision\/proc\/net\/dev:/);
});

test('le fichier unique garde les capacités et les restrictions de chaque combinaison de surcharges', {
  skip: sauterCompose,
}, async t => {
  assert.ok(composePresent, 'Installer Docker Compose ou renseigner COMPOSE_BIN.');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compose-options-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'compose.yaml');
  const options = [['HTTPS', 'domaine'], ['MEDIA', 'reseau-media'], ['DOCKER', 'docker'], ['HOTE', 'supervision-hote']];
  const produit = spawnSync(process.execPath, [outil.pathname, image, digest], { encoding: 'utf8' });
  assert.equal(produit.status, 0, produit.stderr);
  function config(fichiers, variables) {
    const resultat = lancerCompose(['--env-file', '/dev/null', '-p', 'recette', ...fichiers.flatMap(f => ['-f', f]),
      'config', '--format', 'json'], { cwd: racine, encoding: 'utf8', env: { PATH: process.env.PATH, ...variables } });
    assert.equal(resultat.status, 0, resultat.stderr);
    return JSON.parse(resultat.stdout);
  }
  for (let masque = 0; masque < 1 << options.length; masque++) {
    const choix = options.filter((_, indice) => masque & (1 << indice));
    const variables = {};
    let texte = produit.stdout;
    for (const [option] of choix) {
      texte = texte.replaceAll(new RegExp('^# ' + option + ' ', 'gm'), '');
      if (option === 'HTTPS') variables.IPORTAIL_DOMAINE = 'portail.example.test';
      if (option === 'MEDIA') variables.IPORTAIL_RESEAU_MEDIA = 'reseau-recette';
      if (option === 'DOCKER') variables.DOCKER_SOCKET_GID = '42';
    }
    await writeFile(fichier, texte);
    const actuel = config([fichier], variables);
    const sources = ['compose.image.yaml', ...choix.map(([, nom]) => 'compose.' + nom + '.yaml')];
    const attendu = config(sources, { ...variables, IPORTAIL_IMAGE: image + '@' + digest });
    // Le proxy du dépôt est construit localement, la release réutilise l’image épinglée du portail.
    if (attendu.services['proxy-docker']) {
      delete attendu.services['proxy-docker'].build;
      attendu.services['proxy-docker'].image = image + '@' + digest;
    }
    attendu.services.portail.environment.IPORTAIL_CANAL = 'stable';
    assert.deepEqual(actuel, attendu, choix.map(([nom]) => nom).join(', ') || 'standard');
  }
});

test('le modèle sélectionne le fragment Fichiers seulement quand un dossier est configuré', {
  skip: sauterCompose,
}, async t => {
  assert.ok(composePresent, 'Installer Docker Compose ou renseigner COMPOSE_BIN.');
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compose-fichiers-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const produit = spawnSync(process.execPath, [outil.pathname, image, digest, '--bundle', dossier], { encoding: 'utf8' });
  assert.equal(produit.status, 0, produit.stderr);

  assert.match(await readFile(join(dossier, 'compose.fichiers.yaml'), 'utf8'), /create_host_path:\s*false/);

  async function config(chemin) {
    const env = (await readFile(join(dossier, 'iportail.env.exemple'), 'utf8'))
      .replace('IPORTAIL_DOSSIER_FICHIERS=', `IPORTAIL_DOSSIER_FICHIERS=${chemin}`);
    await writeFile(join(dossier, '.env'), env);
    const resultat = lancerCompose(['config', '--format', 'json'], {
      cwd: dossier,
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
    });
    assert.equal(resultat.status, 0, resultat.stderr);
    return JSON.parse(resultat.stdout);
  }

  const sansPartage = await config('');
  assert.equal(sansPartage.services.portail.environment.FICHIERS_RACINE, undefined);
  assert.deepEqual(sansPartage.services.portail.volumes.map(({ target }) => target), ['/donnees']);

  const partage = join(dossier, 'partage');
  await mkdir(partage);
  const valide = await config(partage);
  assert.equal(valide.services.portail.environment.FICHIERS_RACINE, '/fichiers');
  assert.deepEqual(valide.services.portail.volumes.map(({ target }) => target), ['/donnees', '/fichiers']);
  assert.equal(valide.services.portail.volumes[1].source, partage);
  assert.equal(valide.services.portail.volumes[1].bind?.create_host_path ?? false, false);

  const cheminAbsent = join(dossier, 'chemin-inexistant');
  const absent = await config(cheminAbsent);
  assert.equal(absent.services.portail.volumes[1].source, cheminAbsent);
  assert.equal(absent.services.portail.volumes[1].bind?.create_host_path ?? false, false);
  await assert.rejects(access(cheminAbsent));
});
