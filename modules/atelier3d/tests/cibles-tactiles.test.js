// Cibles tactiles de l’Atelier 3D (#863) : sous un zoom de page, 2,75rem mesure moins de 44 points à l’écran.
// Toute valeur 2,75rem doit donc passer par max(2.75rem, var(--cible-tactile, 44px)).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const FEUILLES = ['atelier3d.css', 'disposition-atelier.css', 'disposition-resume.css', 'disposition-rubriques.css', 'maintenant.css'];
const CONFORME = /max\(\s*2\.75rem\s*,\s*var\(--cible-tactile\s*,\s*44px\)\s*\)/;

test('aucune cible de l’Atelier 3D ne reste à 2,75rem sans --cible-tactile', () => {
  for (const feuille of FEUILLES) {
    const css = readFileSync(new URL('../portail/' + feuille, import.meta.url), 'utf8');
    const fautes = css.split('\n').filter((ligne) => /2\.75rem/.test(ligne) && !CONFORME.test(ligne));
    assert.deepEqual(fautes, [], feuille);
  }
});

test('l’inventaire refuse un min-block-size: 2.75rem nu', () => {
  for (const nu of ['a { min-block-size: 2.75rem; }', 'a { block-size: 2.75rem }', 'a { min-block-size: max(2.75rem, 40px); }']) {
    assert.ok(/2\.75rem/.test(nu) && !CONFORME.test(nu), nu);
  }
  assert.ok(CONFORME.test('a { min-block-size: max(2.75rem, var(--cible-tactile, 44px)); }'));
});
