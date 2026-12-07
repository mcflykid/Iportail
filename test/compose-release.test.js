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

const FICHIERS_RELEASE = ['compose.domaine.yaml', 'compose.fichiers.yaml', 'compose.reseau-media.yaml',
  'compose.supervision-hote.yaml', 'compose.yaml', 'iportail.env.exemple'];
// Chaque option s’active par une variable du .env, qui ajoute son fichier complémentaire à COMPOSE_FILE.
const OPTIONS = [
  ['IPORTAIL_DOMAINE', 'portail.example.test', 'compose.domaine.yaml'],
  ['IPORTAIL_RESEAU_MEDIA', 'reseau-recette', 'compose.reseau-media.yaml'],
  ['IPORTAIL_MESURES_HOTE', '1', 'compose.supervision-hote.yaml'],
  ['IPORTAIL_DOSSIER_FICHIERS', '/srv/partage-fictif', 'compose.fichiers.yaml'],
];

async function produireLot(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compose-release-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const lot = spawnSync(process.execPath, [outil.pathname, image, digest, '--bundle', dossier], { encoding: 'utf8' });
  assert.equal(lot.status, 0, lot.stderr);
  return dossier;
}

test('la release fournit le Compose standard et un fichier complémentaire par option', async t => {
  const dossier = await produireLot(t);
  assert.deepEqual((await readdir(dossier)).sort(), FICHIERS_RELEASE);
  const compose = await readFile(join(dossier, 'compose.yaml'), 'utf8');
  const standard = spawnSync(process.execPath, [outil.pathname, image, digest], { encoding: 'utf8' });
  assert.equal(standard.status, 0, standard.stderr);
  assert.equal(standard.stdout, compose);
  // Le portail et le gardien Docker, actif par défaut, partagent l’image épinglée.
  assert.equal(compose.split(image + '@' + digest).length - 1, 2);
  assert.match(compose, /^  proxy-docker:$/m);
  assert.match(compose, /^      IPORTAIL_CANAL: stable$/m);
  // Plus aucune option à décommenter : le fichier de base reste intact d’une version à l’autre.
  assert.doesNotMatch(compose, /^# (DOCKER|HTTPS|MEDIA|HOTE) /m);
  const fragment = await readFile(join(dossier, 'compose.fichiers.yaml'), 'utf8');
  assert.match(fragment, /FICHIERS_RACINE: \/fichiers/);
  assert.match(fragment, /source: \$\{IPORTAIL_DOSSIER_FICHIERS:\?/);
  assert.match(fragment, /create_host_path: false/);
  const env = await readFile(join(dossier, 'iportail.env.exemple'), 'utf8');
  assert.match(env, /^COMPOSE_PATH_SEPARATOR=:\s*$/m);
  const composeFile = env.match(/^COMPOSE_FILE=(.*)$/m)?.[1];
  assert.equal(composeFile, 'compose.yaml' + OPTIONS.map(([variable, , fichier]) => `\${${variable}:+:${fichier}}`).join(''));
  // Compose n’interpole que les variables déjà lues : COMPOSE_FILE doit suivre toutes les variables d’option.
  const lignes = env.split('\n');
  const rang = (motif) => lignes.findIndex((ligne) => motif.test(ligne));
  for (const [variable] of OPTIONS) {
    assert.ok(rang(new RegExp(`^${variable}=\\s*$`)) >= 0, variable + ' vide par défaut');
    assert.ok(rang(new RegExp(`^${variable}=`)) < rang(/^COMPOSE_FILE=/), variable + ' avant COMPOSE_FILE');
  }
});

test('les fichiers publiés n’ont ni construction, ni image retirée, ni chemin réel', async t => {
  const dossier = await produireLot(t);
  for (const nom of FICHIERS_RELEASE) {
    const texte = await readFile(join(dossier, nom), 'utf8');
    assert.doesNotMatch(texte, /^\s*build:/m, nom);
    assert.doesNotMatch(texte, /iportail-release|IMAGE_IPORTAIL|DOCKER_SOCKET_GID/, nom);
    assert.doesNotMatch(texte, /\/Users\/|\/home\/|\/Volumes\/|\/volume\d/, nom);
    for (const [, reference] of texte.matchAll(/^\s*image: "?([^"\s]+)"?$/gm)) {
      // Toute image publiée est épinglée par digest : celle du portail ou Caddy.
      assert.match(reference, /@sha256:[a-f0-9]{64}$/, nom);
    }
  }
});

const blocProxy = (texte) => texte.slice(texte.indexOf('  proxy-docker:\n'), texte.search(/^volumes:$/m));

test('le gardien Docker publié garde exactement le durcissement du dépôt', async t => {
  const dossier = await produireLot(t);
  const publie = await readFile(join(dossier, 'compose.yaml'), 'utf8');
  const depot = await readFile(new URL('../compose.docker.yaml', import.meta.url), 'utf8');
  const proxy = blocProxy(publie);
  assert.equal(proxy, blocProxy(depot).replace(/^    build: \.$/m, `    image: "${image}@${digest}"`));
  for (const ligne of [
    /^    network_mode: none$/m, /^    read_only: true$/m, /^    cap_drop:\n      - ALL$/m,
    /^    cap_add:\n      - SETUID\n      - SETGID\n    security_opt:$/m,
    /^    security_opt:\n      - no-new-privileges:true$/m, /^    user: "0:0"$/m, /^    restart: unless-stopped$/m,
    /^      - type: bind\n        source: \/var\/run\/docker\.sock\n        target: \/docker-moteur\/docker\.sock\n        read_only: true\n        bind:\n          create_host_path: false$/m,
  ]) assert.match(proxy, ligne);
  // Le contrôle de santé quitte root avant d’agir, comme le processus principal.
  assert.match(proxy, /if \(process\.getuid\(\) === 0\) \{ process\.setgroups\(\[\]\); process\.setgid\(1000\); process\.setuid\(1000\) \}/);
  assert.doesNotMatch(proxy, /^    (ports|networks|privileged|group_add|devices|pid|ipc):/m);
  assert.deepEqual(proxy.match(/^    cap_add:\n((?: {6}- .+\n)+)/m)?.[1].split('\n').filter(Boolean).map((l) => l.trim()),
    ['- SETUID', '- SETGID'], 'aucune autre capacité');
  // La socket du moteur n’est montée que dans le gardien ; le portail ne reçoit que la socket filtrée, en lecture seule.
  assert.equal(publie.split('\n').filter((ligne) => ligne.includes('docker.sock')).length, 2);
  const portail = publie.slice(0, publie.indexOf('  proxy-docker:\n'));
  assert.doesNotMatch(portail, /docker\.sock|privileged|cap_add/);
  assert.match(portail, /^      - docker-lecture:\/docker-lecture:ro$/m);
  assert.match(portail, /DOCKER_SOCKET: \/docker-lecture\/proxy\.sock/);
});

test('le bloc du README est le compose.yaml publié, épinglé sur la version du paquet', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  // Le bloc est en retrait dans la liste numérotée de l’installation.
  const bloc = readme.match(/^( *)```yaml\n([\s\S]*?)^ *```$/m)?.slice(1).reduce((retrait, texte) =>
    texte.split('\n').map((ligne) => ligne.startsWith(retrait) ? ligne.slice(retrait.length) : ligne).join('\n'));
  assert.ok(bloc, 'bloc yaml du README');
  const distribution = await readFile(new URL('../outils/compose-distribution.yaml', import.meta.url), 'utf8');
  const sansCommentaires = (texte) => texte.split('\n').filter((ligne) => !/^#/.test(ligne)).join('\n').trim();
  assert.equal(sansCommentaires(bloc),
    sansCommentaires(distribution.replaceAll('image: IMAGE_IPORTAIL', `image: ghcr.io/mcflykid/iportail:${version}`)));
});

test('les deux compositions de supervision lisent le réseau de l’hôte', async t => {
  const dossier = await produireLot(t);
  const supervision = await readFile(join(dossier, 'compose.supervision-hote.yaml'), 'utf8');
  assert.match(supervision, /^\s+- \/proc\/1\/net\/dev:\/lecture\/supervision\/proc\/net\/dev:ro$/m);
  assert.doesNotMatch(supervision, /\/proc\/net\/dev:\/lecture\/supervision\/proc\/net\/dev:/);
});

test('chaque combinaison d’options du .env donne la configuration du dépôt', {
  skip: sauterCompose,
}, async t => {
  assert.ok(composePresent, 'Installer Docker Compose ou renseigner COMPOSE_BIN.');
  const dossier = await produireLot(t);
  const modele = await readFile(join(dossier, 'iportail.env.exemple'), 'utf8');
  function config(fichiers, variables, cwd) {
    // Sans fichier désigné, Compose lit le .env du dossier ; sinon, un .env éventuel du clone est ignoré.
    const envFile = fichiers.length ? ['--env-file', '/dev/null'] : [];
    const resultat = lancerCompose([...envFile, '-p', 'recette', ...fichiers.flatMap(f => ['-f', f]), 'config', '--format', 'json'],
      { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, ...variables } });
    assert.equal(resultat.status, 0, resultat.stderr);
    return JSON.parse(resultat.stdout);
  }
  for (let masque = 0; masque < 1 << OPTIONS.length; masque++) {
    const choix = OPTIONS.filter((_, indice) => masque & (1 << indice));
    let env = modele;
    for (const [variable, valeur] of choix) env = env.replace(new RegExp(`^${variable}=$`, 'm'), `${variable}=${valeur}`);
    await writeFile(join(dossier, '.env'), env);
    // Parcours du README : aucune option en ligne de commande, le .env choisit les fichiers.
    const actuel = config([], {}, dossier);
    const variables = Object.fromEntries(choix.map(([variable, valeur]) => [variable, valeur]));
    const attendu = config(['compose.image.yaml', 'compose.docker.yaml', ...choix.map(([, , fichier]) => fichier)],
      { ...variables, IPORTAIL_IMAGE: image + '@' + digest }, racine);
    if (attendu.services['proxy-docker']) {
      delete attendu.services['proxy-docker'].build;
      attendu.services['proxy-docker'].image = image + '@' + digest;
    }
    attendu.services.portail.environment.IPORTAIL_CANAL = 'stable';
    for (const c of [actuel, attendu]) delete c.services.portail.env_file;
    assert.deepEqual(actuel, attendu, choix.map(([variable]) => variable).join(', ') || 'standard');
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
