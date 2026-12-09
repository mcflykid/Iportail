// Santé SMART (#753) : smartctl vient d’un APK officiel verrouillé, sa licence est livrée, l’option Compose reste minimale.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const lire = (chemin) => readFile(new URL('../' + chemin, import.meta.url), 'utf8');

test('image : smartmontools verrouillé pour les deux architectures, licence GPL et crédits Scrutiny livrés', async () => {
  const dockerfile = await lire('Dockerfile');
  const commun = dockerfile.split(' AS sans-go2rtc\n')[1].split(' AS sources-go2rtc')[0];
  assert.match(commun, /^RUN sh \.\/outils\/installer-apk-image\.sh smart$/m);
  assert.match(commun, /^COPY licences\/smartmontools\/COPYING \/usr\/share\/licenses\/smartmontools\/COPYING$/m);
  // Installé avant le passage au compte sans privilège.
  assert.ok(commun.indexOf('installer-apk-image.sh smart') < commun.indexOf('USER 1000:1000'));
  assert.match(await lire('outils/regenerer-verrous-alpine.py'), /'smart': \('smartmontools',\)/);
  for (const architecture of ['x86_64', 'aarch64']) {
    const verrou = await lire(`outils/verrous/alpine-${architecture}.lock`);
    assert.match(verrou, /^[0-9a-f]{64} main smartmontools-[^ ]+\.apk smart$/m, architecture);
  }
  assert.match(await lire('licences/smartmontools/COPYING'), /GNU GENERAL PUBLIC LICENSE\s+Version 2/);
  assert.match(await lire('server/smart/LICENSE-scrutiny.txt'), /^MIT License\n\nCopyright \(c\) 2020 Jason Kulatunga/);
  assert.match(await lire('server/smart/seuils.js'), /Scrutiny[\s\S]*MIT[\s\S]*LICENSE-scrutiny\.txt[\s\S]*Backblaze/);
});

test('option Compose : SYS_RAWIO seul actif, disques en lecture seule, SYS_ADMIN laissé en commentaire', async () => {
  const option = await lire('deploiement/options/compose.smart.yaml');
  const actives = option.split('\n').filter((ligne) => !/^\s*(#|$)/.test(ligne));
  assert.deepEqual(actives.map((l) => l.trim()), ['services:', 'portail:', 'cap_add:', '- SYS_RAWIO', 'environment:', 'IPORTAIL_SMART: "1"']);
  for (const ligne of option.split('\n').filter((l) => /^\s*#\s+- \/dev\//.test(l))) assert.match(ligne, /:r$/);
  assert.match(option, /# - SYS_ADMIN/);
  assert.doesNotMatch(option, /^\s*privileged:/m);
});
