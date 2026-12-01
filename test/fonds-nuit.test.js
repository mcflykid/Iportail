import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { varianteNuit } from '../web/public/affichage.js';
import { FONDS_LIVRES } from '../web/public/fonds-livres.js';

test('les deux chemins historiques du fond privé ont un JPEG nuit', () => {
  for (const nom of ['prive.jpg', 'prive.svg']) {
    const url = varianteNuit('/assets/fond/' + nom);
    assert.match(url, /^\/assets\/fonds\/[a-z-]+-nuit\.jpg$/);
    const jpeg = readFileSync(new URL('..' + url, import.meta.url));
    assert.equal(jpeg.readUInt16BE(0), 0xffd8, nom);
    assert.ok(jpeg.length < 300_000, nom);
  }
});

test('les fonds personnels conservent leur image et utilisent le filtre de nuit', () => {
  assert.equal(varianteNuit('/assets/fond/prive.jpg?v=12b5f81f'), '/assets/fonds/prive-nuit.jpg?v=54e6b2be');
  assert.equal(varianteNuit('/fonds/0123456789abcdef.jpg'), null);
  assert.equal(varianteNuit('/assets/fond/inconnu.jpg'), null);
  assert.equal(varianteNuit('https://exemple.invalid/assets/fond/fond.jpg'), null);
});

test('les fonds de la galerie sans variante nuit gardent leur image (voile de lisibilité seulement)', () => {
  for (const fond of FONDS_LIVRES) {
    assert.equal(varianteNuit(fond.chemin), null, fond.id);
  }
  assert.equal(varianteNuit('/assets/prive/fond-prive.webp'), null);
});
