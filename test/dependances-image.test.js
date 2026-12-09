import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';

const lire = nom => readFile(new URL('../' + nom, import.meta.url), 'utf8');

test('la sélection garde tous les modules par défaut et retire seulement les modules Python omis', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-modules-image-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const script = join(dossier, 'selection.sh');
  await writeFile(script, await lire('outils/selectionner-modules-image.sh'));
  const modules = join(dossier, 'modules');
  const attendus = ['appletv', 'atelier3d', 'horloge', 'playstation'];
  await Promise.all(attendus.map(nom => mkdir(join(modules, nom), { recursive: true })));
  const selectionner = (...options) => spawnSync('sh', [script, ...options], { cwd: modules, encoding: 'utf8' });
  assert.notEqual(selectionner('0', 'invalide', '0').status, 0);
  assert.deepEqual((await readdir(modules)).sort(), attendus);
  assert.equal(selectionner('1', '1', '1').status, 0);
  assert.deepEqual((await readdir(modules)).sort(), attendus);
  assert.equal(selectionner('0', '1', '0').status, 0);
  assert.deepEqual((await readdir(modules)).sort(), ['atelier3d', 'horloge']);
});

test('la cible sans go2rtc précède les compilations et la cible intégrale reste la dernière', async () => {
  const dockerfile = await lire('Dockerfile');
  const cibles = [...dockerfile.matchAll(/^FROM \S+ AS (\S+)$/gm)].map(([, nom]) => nom);
  assert.deepEqual(cibles, ['selection-modules', 'sans-go2rtc', 'sources-go2rtc', 'compilation-go2rtc', 'complet']);
  const commun = dockerfile.split(' AS sans-go2rtc\n')[1].split(' AS sources-go2rtc')[0];
  assert.match(commun, /^COPY --from=selection-modules .* \.\/modules$/m);
  assert.match(commun, /for script in modules\/\*\/installer-image\.sh/);
  assert.doesNotMatch(commun, /COPY --from=compilation-go2rtc/);
  const complet = dockerfile.split('FROM sans-go2rtc AS complet\n')[1];
  assert.match(complet, /^COPY --from=compilation-go2rtc \/go2rtc-portail /m);
  assert.match(complet, /^COPY --from=compilation-go2rtc \/licences-go2rtc\//m);
  assert.match(complet, /^RUN sh \.\/outils\/installer-apk-image\.sh camera$/m);
  assert.match(complet, /^COPY licences\/ffmpeg\/COPYING\.GPLv2 licences\/ffmpeg\/COPYING\.LGPLv2\.1 \/usr\/share\/licenses\/ffmpeg\/$/m);
  assert.match(complet, /USER 0\nRUN sh \.\/outils\/installer-apk-image\.sh camera[\s\S]*?USER 1000:1000/);
});

test('la construction vérifie les empreintes des roues Python de chaque module', async () => {
  for (const module of ['playstation', 'appletv', 'atelier3d']) {
    const script = await lire(`modules/${module}/installer-image.sh`);
    assert.match(script, /--require-hashes/, module);
    for (const architecture of ['x86_64', 'aarch64']) {
      const verrou = await lire(`modules/${module}/requirements-${architecture}.lock`);
      assert.match(verrou, /==[^\s]+\s+\\\n\s+--hash=sha256:[0-9a-f]{64}/);
    }
  }
});

test('ffmpeg et ses dépendances sont verrouillés pour les deux architectures', async () => {
  const generateur = await lire('outils/regenerer-verrous-alpine.py');
  assert.match(generateur, /'camera': \('ffmpeg', 'openssl'\)/);
  for (const architecture of ['x86_64', 'aarch64']) {
    const lignes = (await lire(`outils/verrous/alpine-${architecture}.lock`)).split(/\r?\n/);
    assert.ok(lignes.some(ligne => /^([0-9a-f]{64}) community ffmpeg-[^ ]+\.apk camera$/.test(ligne)), architecture);
    assert.ok(lignes.filter(ligne => ligne.endsWith('camera') || ligne.includes(',camera')).every(ligne => /^[0-9a-f]{64} (?:main|community) [^ ]+\.apk /.test(ligne)), architecture);
  }
});

test('la vérification arrête l’installation d’un APK fictif altéré', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-apk-fictif-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, 'verrous'));
  const script = join(dossier, 'installer.sh');
  await writeFile(script, await lire('outils/installer-apk-image.sh'));
  await writeFile(join(dossier, 'apk'), `#!/bin/sh
if [ "$1" = --print-arch ]; then echo x86_64; else echo 'installation demandée'; fi
`, { mode: 0o700 });
  await writeFile(join(dossier, 'wget'), `#!/bin/sh
[ "$CONTENU_APK_FICTIF" != 'paquet absent fictif' ] || exit 1
printf '%s' "$CONTENU_APK_FICTIF" > "$5"
`, { mode: 0o700 });
  const attendu = 'fixture vérifiée';
  const empreinte = createHash('sha256').update(attendu).digest('hex');
  await writeFile(join(dossier, 'verrous', 'alpine-x86_64.lock'), `${empreinte} main exemple.apk playstation\n`);
  const installer = contenu => spawnSync('sh', [script, 'playstation'], {
    env: { ...process.env, PATH: dossier + delimiter + process.env.PATH, CONTENU_APK_FICTIF: contenu },
    encoding: 'utf8', timeout: 5000,
  });
  const refuse = installer('fixture altérée');
  assert.equal(refuse.status, 1);
  assert.equal(refuse.stdout, '');
  const absent = installer('paquet absent fictif');
  assert.equal(absent.status, 1);
  assert.match(absent.stderr, /python3 outils\/regenerer-verrous-alpine.py/);
  const accepte = installer(attendu);
  assert.equal(accepte.status, 0, accepte.stderr);
  assert.match(accepte.stdout, /installation demandée/);
  const verrouCamera = join(dossier, 'verrous', 'alpine-x86_64.lock');
  await writeFile(verrouCamera, `${empreinte} main ffmpeg-fictif.apk camera\n`);
  const camera = spawnSync('sh', [script, 'camera'], {
    env: { ...process.env, PATH: dossier + delimiter + process.env.PATH, CONTENU_APK_FICTIF: attendu },
    encoding: 'utf8', timeout: 5000,
  });
  assert.equal(camera.status, 0, camera.stderr);
});

test('chaque verrou de roues suit son requirements.txt avec une seule empreinte par paquet', async () => {
  const sources = { appletv: 'appletv', atelier3d: 'atelier3d/serveur', playstation: 'playstation' };
  for (const [module, dossier] of Object.entries(sources)) {
    const epingles = (await lire(`modules/${dossier}/requirements.txt`)).match(/^[a-z0-9._-]+==\S+$/gm) ?? [];
    for (const architecture of ['x86_64', 'aarch64']) {
      const [entete, ...lignes] = (await lire(`modules/${module}/requirements-${architecture}.lock`)).trimEnd().split('\n');
      assert.equal(entete, `# Roues PyPI pour CPython 3.14 sur Alpine 3.24 (${architecture}).`);
      assert.equal(lignes.length % 2, 0, module);
      const paquets = [];
      for (let i = 0; i < lignes.length; i += 2) {
        assert.match(lignes[i], /^[a-z0-9._-]+==\S+ \\$/, `${module} ${architecture}`);
        assert.match(lignes[i + 1], /^ {4}--hash=sha256:[0-9a-f]{64}$/, `${module} ${architecture}`);
        paquets.push(lignes[i].slice(0, -2));
      }
      assert.deepEqual(paquets, [...paquets].sort(), `${module} ${architecture}`);
      for (const epingle of epingles) {
        assert.ok(paquets.includes(epingle), `${epingle} absent du verrou ${module} (${architecture}) : lancer python3 outils/regenerer-verrous-python.py`);
      }
    }
  }
});
