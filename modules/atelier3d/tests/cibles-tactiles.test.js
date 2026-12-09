// Cibles tactiles de l’Atelier 3D (#863) : sous un zoom de page, 2,75rem mesure moins de 44 points à l’écran.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('aucune cible de l’Atelier 3D ne reste à 2,75rem sans --cible-tactile', () => {
  const css = readFileSync(new URL('../portail/atelier3d.css', import.meta.url), 'utf8');
  const fautes = css.split('\n').filter((ligne) => /(?:min-)?(?:block|inline)-size:\s*2\.75rem/.test(ligne));
  assert.deepEqual(fautes, []);
});
