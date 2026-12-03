// Garde-fou : une accolade perdue lors d'une fusion rend toutes les règles suivantes dépendantes d'un @media (bug du 24 novembre 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dossiers = ['web/public', 'web/admin'];
for (const dossier of dossiers) {
  for (const f of readdirSync(new URL('../' + dossier + '/', import.meta.url)).filter((n) => n.endsWith('.css'))) {
    test(`${dossier}/${f} : accolades équilibrées`, () => {
      const css = readFileSync(new URL(`../${dossier}/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
      let profondeur = 0;
      for (const c of css) { if (c === '{') profondeur++; else if (c === '}') { profondeur--; assert.ok(profondeur >= 0, 'accolade fermante en trop'); } }
      assert.equal(profondeur, 0, 'accolade ouvrante non fermée');
    });
  }
}
