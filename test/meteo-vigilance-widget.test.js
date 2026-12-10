import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const lire = (fichier) => readFile(new URL('../modules/meteo/portail/' + fichier, import.meta.url), 'utf8');

test('la vigilance ne prend pas de place dans la tuile météo mais reste dans son détail', async () => {
  const [widgets, detail, css, socle] = await Promise.all([
    lire('widgets/meteo.js'), lire('meteo-detail.js'), lire('meteo.css'), readFile(new URL('../web/public/style.css', import.meta.url), 'utf8'),
  ]);
  assert.equal(/bandeauVigilance\(alerte,\s*true\)/.test(widgets), false, 'la tuile ne doit pas afficher le bandeau');
  assert.equal(/classList\.toggle\('avec-vigilance'/.test(widgets), false, 'la vigilance ne doit pas compacter le contenu');
  assert.equal(/alertes\.map\(\(a\) => bandeauVigilance\(a\)\)/.test(detail), true, 'le détail doit conserver les alertes');
  assert.equal(/\.meteo\.avec-vigilance/.test(css + socle), false, 'la feuille ne doit plus rétrécir la tuile selon l’alerte');
});
