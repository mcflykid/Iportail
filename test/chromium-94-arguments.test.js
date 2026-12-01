// Le lanceur DevTools commun ne doit pas forcer le mode processus unique de Chromium :
// avec Runtime actif, ce mode bloque Emulation.setDeviceMetricsOverride (« Délai Chromium »).
import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { avecChromium } from './chromium-94.mjs';

async function argumentsTransmis(t, env) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-chromium-94-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  // Faux navigateur : note ses arguments puis attend d'être arrêté, sans jamais répondre sur le tube.
  const faux = join(dossier, 'faux-chromium.sh');
  await writeFile(faux, '#!/bin/sh\nprintf "%s\\n" "$@" > "' + join(dossier, 'arguments.txt') + '"\nexec sleep 5\n');
  await chmod(faux, 0o700);
  const avant = process.env.CHROMIUM_PROCESSUS_UNIQUE;
  if (env === undefined) delete process.env.CHROMIUM_PROCESSUS_UNIQUE; else process.env.CHROMIUM_PROCESSUS_UNIQUE = env;
  try {
    await assert.rejects(avecChromium(faux, join(dossier, 'profil'), async () => {}, 300), /Délai Chromium/);
  } finally {
    if (avant === undefined) delete process.env.CHROMIUM_PROCESSUS_UNIQUE; else process.env.CHROMIUM_PROCESSUS_UNIQUE = avant;
  }
  return (await readFile(join(dossier, 'arguments.txt'), 'utf8')).split('\n');
}

test('le lanceur DevTools n’active pas le mode processus unique par défaut', async (t) => {
  const args = await argumentsTransmis(t);
  assert.ok(args.includes('--remote-debugging-pipe'));
  assert.ok(!args.includes('--single-process'), args.join(' '));
});

test('le mode processus unique reste disponible sur demande pour un bac à sable', async (t) => {
  assert.ok((await argumentsTransmis(t, '1')).includes('--single-process'));
});
