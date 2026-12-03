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

test('les fonds JPEG livrés ne contiennent ni EXIF ni XMP', () => {
  for (const chemin of [
    'assets/fond/accueil.jpg', 'assets/fond/prive.jpg',
    'assets/fonds/prive-nuit.jpg', 'assets/fonds/prive-svg-nuit.jpg',
  ]) {
    const jpeg = readFileSync(new URL('../' + chemin, import.meta.url));
    assert.equal(jpeg.readUInt16BE(0), 0xffd8, chemin);
    assert.equal(jpeg.includes(Buffer.from([69, 120, 105, 102, 0, 0])), false, chemin);
    assert.equal(jpeg.includes('http://ns.adobe.com/xap'), false, chemin);
  }
});

test('les fonds personnels conservent leur image et utilisent le filtre de nuit', () => {
  assert.equal(varianteNuit('/assets/fond/prive.jpg?v=6518a582'), '/assets/fonds/prive-nuit.jpg?v=4abe9840');
  assert.equal(varianteNuit('/assets/fond/prive.jpg?v=00000000'), '/assets/fonds/prive-nuit.jpg?v=4abe9840');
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
