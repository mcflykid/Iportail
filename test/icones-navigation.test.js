import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { cheminIconeApp, cheminSecoursApp } from '../web/public/icones-apps.js';

const racine = new URL('../assets/icons-v2/', import.meta.url);
const groupes = {
  divers: ['tv', 'portail', 'hue', 'imprimante', 'prive-camera'],
  systeme: ['reglages', 'bibliotheque'],
  familles: ['appareils', 'automatisation', 'maison', 'medias', 'serveur', 'utilitaires'],
  dossiers: ['bleu', 'gris', 'jaune', 'orange', 'rose', 'rouge', 'vert', 'violet'],
};

test('les anciennes images de dossier et de famille suivent le thème par leur chemin', () => {
  for (const dossier of ['familles', 'dossiers']) {
    for (const id of groupes[dossier]) {
      const chemin = `/assets/icons-v2/${dossier}/${id}`;
      assert.equal(cheminIconeApp(chemin + '.svg', false), chemin + '-180.png');
      assert.equal(cheminIconeApp(chemin + '.svg', true), chemin + '-sombre-180.png');
      assert.equal(cheminSecoursApp(chemin + '-sombre-180.png'), chemin + '.svg');
    }
  }
  assert.equal(cheminIconeApp('/assets/icons/imprimante.png', true), '/assets/icons-v2/divers/imprimante-sombre-180.png');
  assert.equal(cheminIconeApp('/assets/icons-v2/dossiers/enfants.svg', true), '/assets/icons-v2/dossiers/enfants.svg');
});

test('la navigation livre les quatre variantes et garde les sept pictogrammes de widgets', () => {
  for (const [dossier, ids] of Object.entries(groupes)) for (const id of ids) for (const ton of ['', '-sombre']) {
    for (const taille of [180, 1024]) {
      const chemin = `${dossier}/${id}${ton}${taille === 180 ? '-180' : ''}.png`;
      const png = readFileSync(new URL(chemin, racine));
      assert.equal(png.toString('ascii', 12, 16), 'IHDR', chemin);
      assert.equal(png.readUInt32BE(16), taille, chemin);
      assert.equal(png.readUInt32BE(20), taille, chemin);
      assert.equal(png[25], 2, chemin + ' opaque');
      assert.ok(png.length <= (taille === 180 ? 64 : 1024) * 1024, chemin);
    }
  }
  const index = JSON.parse(readFileSync(new URL('pictos/index.json', racine)));
  assert.deepEqual(Object.values(index).sort(), readdirSync(new URL('pictos/', racine)).filter(nom => nom.endsWith('.svg')).sort());
});
