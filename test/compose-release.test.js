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

const FICHIERS_RELEASE = ['compose.docker-amont.yaml', 'compose.domaine.yaml', 'compose.fichiers.yaml', 'compose.homekit.yaml',
  'compose.reseau-media.yaml', 'compose.smart.yaml', 'compose.supervision-hote.yaml', 'compose.yaml', 'iportail.env.exemple'];
// Chaque option s’active par une variable du .env, qui ajoute son fichier complémentaire à COMPOSE_FILE.
const OPTIONS = [
  // En premier : l’option remplace la liste des montages, que les options suivantes complètent.
  ['IPORTAIL_DOCKER_AMONT', 'tcp://socket-proxy:2375', 'compose.docker-amont.yaml', { IPORTAIL_DOCKER_RESEAU: 'reseau-socket-proxy' }],
  ['IPORTAIL_DOMAINE', 'portail.example.test', 'compose.domaine.yaml'],
  ['IPORTAIL_RESEAU_MEDIA', 'reseau-recette', 'compose.reseau-media.yaml'],
  ['IPORTAIL_MESURES_HOTE', '1', 'compose.supervision-hote.yaml'],
  ['IPORTAIL_SMART', '1', 'compose.smart.yaml'],
  ['IPORTAIL_DOSSIER_FICHIERS', '/srv/partage-fictif', 'compose.fichiers.yaml'],
  // HomeKit exige aussi le réseau de la maison : variables complémentaires renseignées avec l’option.
  ['IPORTAIL_HOMEKIT_ADRESSE', '192.168.42.60', 'compose.homekit.yaml', { IPORTAIL_HOMEKIT_SOUS_RESEAU: '192.168.42.0/24' }],
];

async function produireLot(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compose-release-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const lot = spawnSync(process.execPath, [outil.pathname, image, digest, '--bundle', dossier], { encoding: 'utf8' });
  assert.equal(lot.status, 0, lot.stderr);
  return dossier;
}

test('compose-release attend au plus 60 secondes que le brouillon créé soit visible', async () => {
  const workflow = await readFile(new URL('.github/workflows/release.yml', racine), 'utf8');
  const preparation = workflow.match(/^  compose-release:\n[\s\S]*?(?=^  \S)/m)?.[0] ?? '';
  const creation = preparation.match(/^ {12}gh release create .* --draft\b/m);
  const controle = preparation.match(/^ {10}test .* --json isDraft --jq \.isDraft\)" = true$/m);
  assert.ok(creation && controle && creation.index < controle.index, 'création puis contrôle du brouillon');
  const attente = preparation.slice(creation.index, controle.index)
    .match(/^ {12}for essai in ((?:[1-9] )+[1-9]); do\n([\s\S]*?)^ {12}done$/m);
  assert.ok(attente, 'essais bornés après la création et avant le contrôle du brouillon');
  const [, listeEssais, boucle] = attente;
  const lecture = boucle.match(/^ {14}if timeout --kill-after=([1-9]\d*)s ([1-9]\d*)s gh release view "\$GITHUB_REF_NAME" --repo "\$GITHUB_REPOSITORY" >\/dev\/null 2>&1; then\n {16}break\n {14}fi$/m);
  const echec = boucle.match(/^ {14}if \[ "\$essai" = ([1-9]) \]; then\n(?: {16}.*\n)*? {16}exit 1\n {14}fi\n {14}sleep ([1-9]\d*)$/m);
  assert.ok(lecture && echec, 'lecture du tag bornée, pause entre les essais et arrêt au dernier échec');
  const essais = listeEssais.split(' ');
  assert.equal(essais.indexOf(echec[1]), essais.length - 1);
  const dureeMax = essais.length * (Number(lecture[1]) + Number(lecture[2])) + (essais.length - 1) * Number(echec[2]);
  assert.ok(dureeMax <= 60, `budget maximal de ${dureeMax} secondes`);
});

test('la release fournit le Compose standard et un fichier complémentaire par option', async t => {
  const dossier = await produireLot(t);
  assert.deepEqual((await readdir(dossier)).sort(), FICHIERS_RELEASE);
  const compose = await readFile(join(dossier, 'compose.yaml'), 'utf8');
  const standard = spawnSync(process.execPath, [outil.pathname, image, digest], { encoding: 'utf8' });
  assert.equal(standard.status, 0, standard.stderr);
  assert.equal(standard.stdout, compose);
  // Un seul service, sur l’image épinglée.
  assert.equal(compose.split(image + '@' + digest).length - 1, 1);
  assert.deepEqual([...compose.matchAll(/^  ([a-z][a-z0-9-]*):$/gm)].map(([, nom]) => nom), ['portail', 'donnees-portail']);
  // Le canal est gravé dans l’image publiée : le Compose ne le force pas.
  assert.doesNotMatch(compose, /IPORTAIL_CANAL/);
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

test('le conteneur unique garde le durcissement et ne monte la socket du moteur qu’à son emplacement protégé', async t => {
  const dossier = await produireLot(t);
  const publie = await readFile(join(dossier, 'compose.yaml'), 'utf8');
  const depot = await readFile(new URL('../compose.yaml', import.meta.url), 'utf8');
  assert.equal(publie, depot.replace(/^    image: ghcr\.io\/mcflykid\/iportail:.+$/m, `    image: "${image}@${digest}"`));
  for (const ligne of [
    /^    init: true$/m, /^    user: "0:0"$/m, /^    read_only: true$/m, /^    cap_drop:\n      - ALL$/m,
    /^    cap_add:\n      - SETUID\n      - SETGID\n    security_opt:$/m,
    /^    security_opt:\n      - no-new-privileges:true$/m, /^    restart: unless-stopped$/m,
    /^      - \/run\/iportail-docker:size=1m,uid=1001,gid=1002,mode=0750$/m,
    /^      - type: bind\n        source: \/var\/run\/docker\.sock\n        target: \/iportail-moteur\/docker\.sock\n        read_only: true\n        bind:\n          create_host_path: false$/m,
  ]) assert.match(publie, ligne);
  assert.doesNotMatch(publie, /^    (privileged|group_add|devices|pid|ipc|network_mode):/m);
  assert.deepEqual(publie.match(/^    cap_add:\n((?: {6}- .+\n)+)/m)?.[1].split('\n').filter(Boolean).map((l) => l.trim()),
    ['- SETUID', '- SETGID'], 'aucune autre capacité');
  // Le superviseur décide seul de DOCKER_SOCKET : le Compose ne le fixe pas.
  assert.doesNotMatch(publie, /DOCKER_SOCKET|proxy-docker|docker-lecture/);
  assert.equal(publie.split('\n').filter((ligne) => ligne.includes('docker.sock')).length, 2);
});

test('le bloc du README est le compose.yaml du dépôt, épinglé sur la version du paquet', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  // Le bloc est en retrait dans la liste numérotée de l’installation.
  const bloc = readme.match(/^( *)```yaml\n([\s\S]*?)^ *```$/m)?.slice(1).reduce((retrait, texte) =>
    texte.split('\n').map((ligne) => ligne.startsWith(retrait) ? ligne.slice(retrait.length) : ligne).join('\n'));
  assert.ok(bloc, 'bloc yaml du README');
  const depot = await readFile(new URL('../compose.yaml', import.meta.url), 'utf8');
  const sansCommentaires = (texte) => texte.split('\n').filter((ligne) => !/^\s*(#|$)/.test(ligne)).join('\n').trim();
  assert.equal(sansCommentaires(bloc), sansCommentaires(depot));
  // Le portail désigne la version du paquet : à mettre à jour à chaque version.
  assert.equal(depot.split(`image: ghcr.io/mcflykid/iportail:${version}\n`).length - 1, 1);
});

test('les deux compositions de supervision lisent le réseau de l’hôte', async t => {
  const dossier = await produireLot(t);
  const supervision = await readFile(join(dossier, 'compose.supervision-hote.yaml'), 'utf8');
  // Le réseau est lu dans /sys/devices : les noyaux récents refusent le montage de /proc/1/net/dev (#956).
  assert.match(supervision, /^\s+- \/sys\/devices:\/lecture\/sys\/devices:ro$/m);
  assert.doesNotMatch(supervision, /^\s+- \/proc\/(1\/)?net/m);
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
    const renseignees = choix.flatMap(([variable, valeur, , autres = {}]) => [[variable, valeur], ...Object.entries(autres)]);
    for (const [variable, valeur] of renseignees) env = env.replace(new RegExp(`^${variable}=$`, 'm'), `${variable}=${valeur}`);
    await writeFile(join(dossier, '.env'), env);
    // Parcours du README : aucune option en ligne de commande, le .env choisit les fichiers.
    const actuel = config([], {}, dossier);
    const variables = Object.fromEntries(renseignees);
    const attendu = config(['compose.yaml', ...choix.map(([, , fichier]) => 'deploiement/options/' + fichier)], variables, racine);
    attendu.services.portail.image = image + '@' + digest;
    for (const c of [actuel, attendu]) delete c.services.portail.env_file;
    assert.deepEqual(actuel, attendu, choix.map(([variable]) => variable).join(', ') || 'standard');
    // Proxy de socket amont : plus de socket du moteur, mais les montages des autres options restent.
    const cibles = actuel.services.portail.volumes.map(({ target }) => target);
    const avec = (variable) => choix.some(([nom]) => nom === variable);
    assert.equal(cibles.includes('/iportail-moteur/docker.sock'), !avec('IPORTAIL_DOCKER_AMONT'), 'socket du moteur');
    assert.ok(cibles.includes('/donnees'));
    if (avec('IPORTAIL_DOSSIER_FICHIERS')) assert.ok(cibles.includes('/fichiers'));
    if (avec('IPORTAIL_MESURES_HOTE')) assert.ok(cibles.includes('/lecture/sys/block'));
    // SMART : une seule capacité ajoutée, en plus de celles du compose.yaml.
    assert.deepEqual([...actuel.services.portail.cap_add].sort(), avec('IPORTAIL_SMART') ? ['SETGID', 'SETUID', 'SYS_RAWIO'] : ['SETGID', 'SETUID']);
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
  const cibles = (c) => c.services.portail.volumes.map(({ target }) => target).sort();
  const montage = (c, cible) => c.services.portail.volumes.find(({ target }) => target === cible);
  assert.deepEqual(cibles(sansPartage), ['/donnees', '/iportail-moteur/docker.sock']);

  const partage = join(dossier, 'partage');
  await mkdir(partage);
  const valide = await config(partage);
  assert.equal(valide.services.portail.environment.FICHIERS_RACINE, '/fichiers');
  assert.deepEqual(cibles(valide), ['/donnees', '/fichiers', '/iportail-moteur/docker.sock']);
  assert.equal(montage(valide, '/fichiers').source, partage);
  assert.equal(montage(valide, '/fichiers').bind?.create_host_path ?? false, false);

  const cheminAbsent = join(dossier, 'chemin-inexistant');
  const absent = await config(cheminAbsent);
  assert.equal(montage(absent, '/fichiers').source, cheminAbsent);
  assert.equal(montage(absent, '/fichiers').bind?.create_host_path ?? false, false);
  await assert.rejects(access(cheminAbsent));
});

test('l’option proxy de socket existant retire la socket du moteur et ajoute seulement le réseau du proxy', async () => {
  const texte = await readFile(new URL('deploiement/options/compose.docker-amont.yaml', racine), 'utf8');
  const code = texte.replace(/^[ \t]*#.*\n/gm, '');
  // Montages remplacés par la seule donnée du portail : aucune socket Docker dans le conteneur.
  assert.match(code, /^    volumes: !override\n      - donnees-portail:\/donnees\n\n/m);
  assert.doesNotMatch(code, /docker\.sock|\/iportail-moteur|\/var\/run|DOCKER_SOCKET/);
  // Réseau habituel conservé, réseau existant du proxy ajouté, sans le créer.
  assert.match(code, /^    networks:\n      default: \{\}\n      docker-amont: \{\}$/m);
  assert.match(code, /^  docker-amont:\n    external: true\n    name: \$\{IPORTAIL_DOCKER_RESEAU:\?[^}]+\}$/m);
  assert.match(code, /^      IPORTAIL_DOCKER_AMONT: \$\{IPORTAIL_DOCKER_AMONT:\?[^}]+\}$/m);
  // Aucun service ajouté, aucun droit supplémentaire, aucune adresse réelle.
  assert.deepEqual([...code.matchAll(/^  ([a-z][a-z0-9-]*):$/gm)].map(([, nom]) => nom), ['portail', 'docker-amont']);
  assert.doesNotMatch(code, /^    (image|build|privileged|cap_add|group_add|devices|user|ports):/m);
  assert.doesNotMatch(texte, /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
  // Même style commenté que les autres options, et conseil d’un réseau interne réservé au proxy.
  assert.match(texte, /^  # Rôle :$/m);
  assert.match(texte, /^  # Remarques :$/m);
  assert.match(texte, /internal: true/);
  // Le fichier suit directement compose.yaml, pour que les montages des autres options s’ajoutent après lui.
  const env = await readFile(new URL('iportail.env.exemple', racine), 'utf8');
  assert.match(env, /^COMPOSE_FILE=compose\.yaml\$\{IPORTAIL_DOCKER_AMONT:\+:compose\.docker-amont\.yaml\}\$\{/m);
});

test('l’option HomeKit donne au portail une adresse propre sans gw_priority ni adresse réelle', async () => {
  const texte = await readFile(new URL('deploiement/options/compose.homekit.yaml', racine), 'utf8');
  assert.match(texte, /^  homekit:\n    driver: macvlan$/m);
  assert.match(texte, /^      parent: \$\{IPORTAIL_HOMEKIT_INTERFACE:-eth0\}$/m);
  assert.match(texte, /^        - subnet: \$\{IPORTAIL_HOMEKIT_SOUS_RESEAU:\?[^}]+\}$/m);
  assert.match(texte, /^      HOMEKIT_ADRESSE: \$\{IPORTAIL_HOMEKIT_ADRESSE:\?[^}]+\}$/m);
  assert.match(texte, /^        ipv4_address: \$\{IPORTAIL_HOMEKIT_ADRESSE:\?[^}]+\}$/m);
  assert.match(texte, /^      HOMEKIT_PORT: \$\{IPORTAIL_HOMEKIT_PORT:-51826\}$/m);
  assert.match(texte, /^      HOMEKIT_PORT_SRTP: \$\{IPORTAIL_HOMEKIT_PORT_SRTP:-51827\}$/m);
  // La route par défaut reste sur le réseau Docker habituel.
  assert.match(texte, /^    networks:\n      default: \{\}\n      homekit:$/m);
  assert.doesNotMatch(texte.replace(/^\s*#.*$/gm, ''), /gw_priority/);
  // Aucune adresse ni interface réelle dans le fichier publié, et aucun service ajouté.
  assert.doesNotMatch(texte, /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
  assert.deepEqual([...texte.matchAll(/^  ([a-z][a-z0-9-]*):$/gm)].map(([, nom]) => nom), ['portail', 'homekit']);
});
