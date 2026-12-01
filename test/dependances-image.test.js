import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';

const lire = nom => readFile(new URL('../' + nom, import.meta.url), 'utf8');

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
});
