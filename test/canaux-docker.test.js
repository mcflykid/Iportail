import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

async function depot(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-compose-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  for (const nom of ['outils', 'bin', 'deploiement/developpement']) await mkdir(join(dossier, nom), { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: dossier, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'tests@example.test');
  git('config', 'user.name', 'Tests Iportail');
  await writeFile(join(dossier, 'package.json'), '{\n  "version": "0.2.36"\n}\n');
  await writeFile(join(dossier, 'source.txt'), 'contenu versionné');
  await writeFile(join(dossier, 'Dockerfile'), 'FROM scratch\n');
  await writeFile(join(dossier, '.dockerignore'), '**/auth[._-]*.json*\n');
  git('add', '.');
  git('commit', '-qm', 'Fixture de release');
  const revision = git('rev-parse', 'HEAD');
  git('tag', 'v0.2.36');
  git('tag', 'v0.2.35');
  git('update-ref', 'refs/remotes/origin/main', revision);
  for (const fichier of ['outils/iportail-compose.sh', 'compose.yaml', 'deploiement/developpement/canaux.yaml']) {
    await copyFile(new URL('../' + fichier, import.meta.url), join(dossier, fichier));
  }
  await writeFile(join(dossier, 'source.txt'), 'modification locale');
  await writeFile(join(dossier, 'fichier-local.txt'), 'fixture hors Git');
  await writeFile(join(dossier, 'bin/docker'), `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$JOURNAL"
if [ "$1" = compose ]; then
  while [ "$1" != build ] && [ "$1" != up ] && [ "$1" != down ] && [ "$1" != config ] && [ "$1" != ps ] && [ "$1" != exec ]; do shift; done
  case "$1" in
    build)
      test "$(cat "$IPORTAIL_CONTEXTE/source.txt")" = 'contenu versionné'
      test ! -f "$IPORTAIL_CONTEXTE/fichier-local.txt"
      grep -Fx '**/auth.*.json*' "$IPORTAIL_CONTEXTE/.dockerignore" >/dev/null
      grep -Fx '**/auth_*.json*' "$IPORTAIL_CONTEXTE/.dockerignore" >/dev/null
      grep -Fx '**/auth-*.json*' "$IPORTAIL_CONTEXTE/.dockerignore" >/dev/null
      printf '%s\\n' "$IPORTAIL_CANAL $IPORTAIL_REVISION $IPORTAIL_VERSION" > "$JOURNAL.image"
      ;;
    config) printf '%s\\n' "$IPORTAIL_CANAL $PORTAIL_PORT_ADMIN $IPORTAIL_HOTE_ADMIN $IPORTAIL_IMAGE";;
    ps) printf '%s\\n' conteneur-fictif;;
  esac
elif [ "$1 $2" = 'image inspect' ]; then
  test -f "$JOURNAL.image" || exit 1
  case "$*" in *'{{.Id}}'*) printf 'sha256:%064d\\n' 0;; *) cat "$JOURNAL.image";; esac
elif [ "$1" = inspect ]; then
  printf 'sha256:%064d\\n' 0
else
  exit 1
fi
`);
  await chmod(join(dossier, 'bin/docker'), 0o700);
  const journal = join(dossier, 'docker.log');
  const lancer = (...args) => spawnSync('sh', ['outils/iportail-compose.sh', ...args], {
    cwd: dossier, encoding: 'utf8', env: { ...process.env, PATH: join(dossier, 'bin') + ':' + process.env.PATH,
      JOURNAL: journal, PORTAIL_PORT_ADMIN: '' },
  });
  return {
    lancer, git, revision, appels: () => readFile(journal, 'utf8'),
    substituerImage: valeur => writeFile(journal + '.image', valeur),
  };
}

test('stable construit le tag vérifié puis démarre sans recréer le volume', async t => {
  const f = await depot(t);
  const r = f.lancer('stable', 'v0.2.36');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(f.revision));
  assert.match(r.stdout, /http:\/\/127\.0\.0\.1:8081\/admin\//);
  assert.match(await f.appels(), /-p iportail-stable build portail/);
  assert.match(await f.appels(), /up -d --no-build --pull never --wait portail/);
  assert.equal(f.lancer('stable', 'v0.2.36', 'diagnostic').status, 0);
  assert.match(await f.appels(), /exec -T portail node outils\/diagnostic-installation.mjs unique/);
  assert.equal(f.lancer('stable', 'v0.2.36', 'build').status, 0);
  assert.equal((await f.appels()).match(/-p iportail-stable build portail/g).length, 1);
});

test('développement résout une référence explicite et utilise un projet et un port distincts', async t => {
  const f = await depot(t);
  const r = f.lancer('developpement', 'HEAD', 'config');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'developpement 8082 localhost iportail:developpement-' + f.revision);
  assert.match(await f.appels(), /-p iportail-developpement config/);
  assert.equal(f.lancer('developpement', f.revision, 'down').status, 0);
  assert.match(await f.appels(), /-p iportail-developpement down\n/);
  assert.doesNotMatch(await f.appels(), /down.*(--volumes|-v)/);
});

test('les références de version ambiguës ou incohérentes sont refusées avant Docker', async t => {
  const f = await depot(t);
  assert.notEqual(f.lancer('developpement').status, 0);
  assert.notEqual(f.lancer('developpement', '--help').status, 0);
  // Dépôt public (#640) : les refus indiquent comment trouver la référence, sans renvoyer à un « dépôt privé ».
  const tagInvalide = f.lancer('stable', 'main');
  assert.notEqual(tagInvalide.status, 0);
  assert.match(tagInvalide.stderr, /git tag --list "v\*"/);
  assert.notEqual(f.lancer('stable', 'v0.2.35').status, 0);
  const tagAbsent = f.lancer('stable', 'v9.9.9');
  assert.notEqual(tagAbsent.status, 0);
  assert.match(tagAbsent.stderr, /git fetch --tags origin/);
  for (const r of [tagInvalide, tagAbsent]) assert.doesNotMatch(r.stderr, /privé/);
  f.git('update-ref', '-d', 'refs/remotes/origin/main');
  assert.notEqual(f.lancer('stable', 'v0.2.36').status, 0);
  await assert.rejects(f.appels(), { code: 'ENOENT' });
});

test('un tag local portant des labels différents bloque le démarrage', async t => {
  const f = await depot(t);
  await f.substituerImage('stable autre-revision 0.2.36\n');
  const r = f.lancer('stable', 'v0.2.36');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /labels/);
  assert.doesNotMatch(await f.appels(), /-p iportail-stable (up|build)/);
});

test('le plan croise les canaux, architectures natives et locales sans appeler Docker', async t => {
  const f = await depot(t);
  f.git('commit', '--allow-empty', '-qm', 'Fixture de développement');
  const candidat = f.git('rev-parse', 'HEAD');
  const resultat = f.lancer('plan', 'v0.2.36', candidat);
  assert.equal(resultat.status, 0, resultat.stderr);
  const lignes = resultat.stdout.trim().split('\n').map(ligne => JSON.parse(ligne));
  const canaux = [
    { canal: 'stable', reference: 'v0.2.36', sha: f.revision, image: 'iportail:stable-v0.2.36-' + f.revision },
    { canal: 'developpement', reference: candidat, sha: candidat, image: 'iportail:developpement-' + candidat },
  ];
  assert.deepEqual(lignes, canaux.flatMap(canal =>
    ['amd64', 'arm64'].flatMap(architecture => [
      { ...canal, architecture, locale: 'fr-FR', fuseau: 'Europe/Paris', resultat: 'inconnu' },
      { ...canal, architecture, locale: 'en-US', fuseau: 'America/New_York', resultat: 'inconnu' },
    ]),
  ));
  assert.equal(f.lancer('plan', 'v0.2.36', candidat).stdout, resultat.stdout);
  assert.notEqual(f.lancer('plan', 'v0.2.36', 'HEAD').status, 0);
  const invalide = f.lancer('plan', 'v0.2.36', 'inexistant');
  assert.notEqual(invalide.status, 0);
  assert.equal(invalide.stdout, '');
  await assert.rejects(f.appels(), { code: 'ENOENT' });
});

test('le contexte du dépôt garde les sept familles privées avec des motifs classiques explicites', async () => {
  const ignore = await readFile(new URL('../.dockerignore', import.meta.url), 'utf8');
  const lignes = ignore.split('\n');
  const familles = ['auth', 'sessions', 'coffre', 'sans-mot-de-passe',
    'fichiers-partages', 'fichiers-reglages', 'modules-catalogue'];
  assert.doesNotMatch(ignore, /\[\._-\]/);
  for (const famille of familles) {
    for (const separateur of ['.', '_', '-']) {
      assert.ok(lignes.includes(`**/${famille}${separateur}*.json*`));
    }
  }
});

test('la superposition de retour monte explicitement la destination restaurée sans la créer', async () => {
  const retour = await readFile(new URL('../deploiement/maintenance/restauration.yaml', import.meta.url), 'utf8');
  assert.match(retour, /type: bind\s+source: "\$\{PORTAIL_VOLUME_RESTAURE:\?[^}]+\}"\s+target: \/donnees\s+bind:\s+create_host_path: false/);
  assert.doesNotMatch(retour, /ports:|image:|build:/);
});
