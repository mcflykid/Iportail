// Convention des widgets : CPU, RAM, RX et TX du conteneur sont toujours sur la première ligne, avant les valeurs du service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const fichier of ['web/public/widgets.js', 'web/public/widgets-services.js']) {
  test(`${fichier} : la grille de métriques du conteneur précède les valeurs du service`, () => {
    const lignes = readFileSync(new URL('../' + fichier, import.meta.url), 'utf8').split('\n');
    for (const ligne of lignes) {
      const i = ligne.indexOf('docker?.grille');
      if (i < 0) continue;
      const avant = ligne.slice(0, i);
      assert.ok(!/\b(extra|corps|valeursAPI)\s*,/.test(avant), `grille après le contenu du service : ${ligne.trim()}`);
    }
  });
}
