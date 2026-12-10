// Régression #510 : grille des caméras de Maison adaptée au nombre de caméras et ordre des filtres stable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dispositionCameras, dispositionCamerasAjustee, ordonnerCameras } from '../modules/maison/portail/maison-pieces.js';

test('deux caméras en paysage : côte à côte, les tuiles occupent la hauteur disponible', () => {
  const d = dispositionCameras({ nombre: 2, largeur: 1110, hauteur: 560 });
  assert.equal(d.colonnes, 2);
  assert.equal(d.lignes, 1);
  // 16:9 borné par la largeur de colonne : (1110 - 16) / 2.
  assert.equal(Math.round(d.largeur), 547);
  // La tuile s'allonge jusqu'au 4:3 pour ne pas laisser une grande bande vide dessous.
  assert.equal(Math.round(d.hauteur), Math.round(547 * 3 / 4));
});

test('deux caméras en portrait : l’une sous l’autre, plus grandes qu’en colonnes', () => {
  const d = dispositionCameras({ nombre: 2, largeur: 700, hauteur: 900 });
  assert.deepEqual([d.colonnes, d.lignes], [1, 2]);
  assert.equal(Math.round(d.largeur), 700);
});

test('une caméra seule occupe tout l’espace en gardant 16:9', () => {
  const d = dispositionCameras({ nombre: 1, largeur: 1110, hauteur: 500 });
  assert.deepEqual([d.colonnes, d.lignes], [1, 1]);
  assert.equal(Math.round(d.largeur), Math.round(500 * 16 / 9));
  assert.equal(Math.round(d.hauteur), 500);
});

test('trois et quatre caméras tiennent sans défilement', () => {
  for (const nombre of [3, 4, 5]) {
    const { colonnes, lignes, largeur, hauteur } = dispositionCameras({ nombre, largeur: 1110, hauteur: 560 });
    assert.ok(colonnes * lignes >= nombre);
    assert.ok(hauteur >= largeur * 9 / 16 - 0.5 && hauteur <= largeur * 3 / 4 + 0.5, 'Format hors de 16:9 à 4:3');
    assert.ok(lignes * hauteur + (lignes - 1) * 16 <= 560 + 0.5, `${nombre} caméras dépassent la hauteur`);
    assert.ok(colonnes * largeur + (colonnes - 1) * 16 <= 1110 + 0.5);
  }
});

test('mesures absentes ou nulles : une colonne, sans largeur imposée', () => {
  assert.deepEqual(dispositionCameras({ nombre: 2, largeur: 0, hauteur: 0 }), { colonnes: 1, lignes: 2, largeur: null, hauteur: null });
  assert.deepEqual(dispositionCameras({ nombre: 0, largeur: 800, hauteur: 600 }), { colonnes: 1, lignes: 0, largeur: null, hauteur: null });
});

test('huit caméras tiennent dans la grille ajustée de la tablette et gardent le repli sur téléphone', () => {
  const mesures = { nombre: 8, largeur: 706, hauteur: 320, largeurEcran: 768 };
  const grille = dispositionCamerasAjustee(mesures);
  assert.ok(grille, 'La grille de la tablette doit rester ajustée sous 200 px par tuile');
  const { colonnes, lignes, largeur, hauteur } = grille;
  assert.deepEqual([colonnes, lignes], [3, 3]);
  assert.ok(largeur < 200);
  assert.ok(colonnes * largeur + (colonnes - 1) * 16 <= mesures.largeur);
  assert.ok(lignes * hauteur + (lignes - 1) * 16 <= mesures.hauteur);
  assert.equal(dispositionCamerasAjustee({ ...mesures, largeur: 356, largeurEcran: 390 }), null);
  assert.equal(dispositionCamerasAjustee({ ...mesures, nombre: 0 }), null);
});

test('l’imprimante suit toujours la chambre, quel que soit l’ordre d’arrivée', () => {
  const imprimante = Symbol('imprimante');
  assert.deepEqual(ordonnerCameras(['chambre', 'bureau'], imprimante), ['chambre', imprimante, 'bureau']);
  assert.deepEqual(ordonnerCameras(['bureau'], imprimante), ['bureau', imprimante]);
  assert.deepEqual(ordonnerCameras([], imprimante), [imprimante]);
  assert.deepEqual(ordonnerCameras(['chambre', 'bureau'], null), ['chambre', 'bureau']);
});
