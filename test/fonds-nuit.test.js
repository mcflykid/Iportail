import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { varianteNuit } from '../web/public/affichage.js';
import { FONDS_LIVRES } from '../web/public/fonds-livres.js';

test('chaque fond fourni a un JPEG nuit distribué hors de la liste des fonds de jour', () => {
  const dossier = new URL('../assets/fond/', import.meta.url);
  // Les fonds ajoutés avec la galerie (catalogue) n'ont pas de JPEG nuit : le mode sombre leur applique un voile.
  const galerie = new Set(FONDS_LIVRES.map((fond) => fond.chemin.split('/').at(-1)));
  const fonds = readdirSync(dossier).filter((nom) => /\.(jpg|webp|svg)$/.test(nom) && !(galerie.has(nom) && !['fond.webp', 'accueil.jpg'].includes(nom)));
  assert.ok(fonds.length > 0);
  for (const nom of fonds) {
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
  for (const fond of FONDS_LIVRES.filter((f) => !['classique', 'horizon'].includes(f.id))) {
    assert.equal(varianteNuit(fond.chemin), null, fond.id);
  }
  assert.equal(varianteNuit('/assets/prive/fond-prive.webp'), null);
});
