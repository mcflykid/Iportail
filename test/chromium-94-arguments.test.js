// Le lanceur DevTools commun ne doit pas forcer le mode processus unique de Chromium :
// avec Runtime actif, ce mode bloque Emulation.setDeviceMetricsOverride (« Délai Chromium »).
// Test pur : il vérifie la liste d’arguments, sans lancer de processus ni lire de fichier.
import assert from 'node:assert/strict';
import test from 'node:test';
import { argumentsLancement } from './chromium-94.mjs';

function avecVariable(valeur, faire) {
  const avant = process.env.CHROMIUM_PROCESSUS_UNIQUE;
  if (valeur === undefined) delete process.env.CHROMIUM_PROCESSUS_UNIQUE; else process.env.CHROMIUM_PROCESSUS_UNIQUE = valeur;
  try { return faire(); } finally {
    if (avant === undefined) delete process.env.CHROMIUM_PROCESSUS_UNIQUE; else process.env.CHROMIUM_PROCESSUS_UNIQUE = avant;
  }
}

test('le lanceur DevTools n’active pas le mode processus unique par défaut', () => {
  const args = avecVariable(undefined, () => argumentsLancement('/profil-fictif'));
  assert.ok(args.includes('--remote-debugging-pipe'));
  assert.ok(args.includes('--user-data-dir=/profil-fictif'));
  assert.ok(!args.includes('--single-process'), args.join(' '));
});

test('le mode processus unique reste disponible sur demande pour un bac à sable', () => {
  assert.ok(avecVariable('1', () => argumentsLancement('/profil-fictif')).includes('--single-process'));
});
