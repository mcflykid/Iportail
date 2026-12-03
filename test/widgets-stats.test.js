import assert from 'node:assert/strict';
import test from 'node:test';
import { lignesBulleStats, placerBulleStats } from '../web/public/widgets.js';

test('l’infobulle trie les séries et affiche les débits de chaque disque', () => {
  const series = ['Disque A', 'Disque B', 'Disque C'].map((nom) => ({ nom, unite: 'o/s' }));
  const lignes = lignesBulleStats({
    valeurs: [1200, 3_000_000, null], details: [{ lecture: 1000, ecriture: 200 }, { lecture: 1_200_000, ecriture: 1_800_000 }, null],
  }, series);
  assert.deepEqual(lignes.map(({ i, nom }) => [i, nom]), [[1, 'Disque B'], [0, 'Disque A'], [2, 'Disque C']]);
  assert.equal(lignes[0].texte, 'lecture 1,2 Mo/s · écriture 1,8 Mo/s');
  assert.equal(lignes[2].texte, 'Indisponible');
});

test('les séries réseau affichent les débits en unités lisibles dans l’infobulle', () => {
  const series = [
    { nom: 'Réception', unite: 'o/s' },
    { nom: 'Émission', unite: 'o/s' },
  ];
  const lignes = lignesBulleStats({ valeurs: [3_712_830.2, 42_000] }, series);
  assert.equal(lignes[0].texte, '3,7 Mo/s');
  assert.equal(lignes[1].texte, '42 Ko/s');
});

test('la position de l’infobulle se replie et reste dans la fenêtre', () => {
  assert.deepEqual(placerBulleStats(30, 140, 300, 200, 100, 400, 500), { x: 8, y: 32 });
  assert.deepEqual(placerBulleStats(395, 40, 140, 200, 90, 400, 500), { x: 192, y: 148 });
  assert.deepEqual(placerBulleStats(200, 30, 320, 200, 390, 400, 500), { x: 100, y: 102 });
});
