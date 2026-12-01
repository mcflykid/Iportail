import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('le serveur ne lit les polices de rapports qu’au premier usage de chaque variante', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-polices-'));
  const lire = fs.readFileSync;
  const lectures = new Map();
  t.mock.method(fs, 'readFileSync', (fichier, ...options) => {
    const corps = lire(fichier, ...options);
    const nom = String(fichier).match(/\/assets\/polices\/(DejaVuSans[\w-]*\.ttf)$/)?.[1];
    if (nom) lectures.set(nom, (lectures.get(nom) ?? 0) + corps.length);
    return corps;
  });
  syncBuiltinESMExports();

  try {
    const { creerApplication } = await import('../server/index.js');
    for (const role of ['public', 'unique']) {
      creerApplication({ role, dossierDonnees, env: {}, sources: {}, sourcesPrivees: {}, journal() {} });
      assert.equal(lectures.size, 0,
        `démarrage ${role} : ${[...lectures.values()].reduce((somme, taille) => somme + taille, 0)} octets TTF lus`);
    }

    const { ajusterTexteRapport } = await import('../server/supervision/rapport-png.js');
    for (const [mono, gras, fichier] of [
      [false, false, 'DejaVuSans.ttf'],
      [false, true, 'DejaVuSans-Bold.ttf'],
      [true, false, 'DejaVuSansMono.ttf'],
      [true, true, 'DejaVuSansMono-Bold.ttf'],
    ]) {
      const taille = fs.statSync(new URL('../assets/polices/' + fichier, import.meta.url)).size;
      assert.equal(lectures.has(fichier), false);
      for (let fois = 0; fois < 2; fois++) {
        assert.equal(ajusterTexteRapport('Échantillon', 1000, 14, { mono, gras }), 'Échantillon');
        assert.equal(lectures.get(fichier), taille);
      }
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await rm(dossierDonnees, { recursive: true, force: true });
  }
});
