// Logique pure de l’app Musique : durées, recherche sans accents, file de lecture.
import assert from 'node:assert/strict';
import test from 'node:test';
import { creerFile, duree, dureeParlee, filtrerArtistes, numero } from '../portail/musique-modele.js';

test('durées affichées et lues', () => {
  assert.equal(duree(7), '0:07');
  assert.equal(duree(225.9), '3:45');
  assert.equal(duree(3723), '1:02:03');
  assert.equal(duree(NaN), '–:––');
  assert.equal(duree(-1), '–:––');
  assert.equal(dureeParlee(65), '1 minute 5 secondes');
  assert.equal(dureeParlee(120), '2 minutes');
  assert.equal(dureeParlee(0), '0 seconde');
  assert.equal(dureeParlee(Infinity), 'durée inconnue');
});

test('la recherche ignore accents et casse', () => {
  const artistes = [{ nom: 'Écho Fictif' }, { nom: 'Les Lucioles' }];
  assert.deepEqual(filtrerArtistes(artistes, 'echo'), [{ nom: 'Écho Fictif' }]);
  assert.deepEqual(filtrerArtistes(artistes, '  LUC '), [{ nom: 'Les Lucioles' }]);
  assert.equal(filtrerArtistes(artistes, '').length, 2);
});

test('file de lecture : suivant, précédent et retour au début du titre', () => {
  const file = creerFile();
  const titres = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(file.remplir(titres, 'b'), { id: 'b' });
  assert.ok(file.aPrecedent() && file.aSuivant());
  assert.deepEqual(file.precedent(10), { titre: { id: 'b' }, recommencer: true });
  assert.deepEqual(file.precedent(1), { titre: { id: 'a' }, recommencer: false });
  assert.deepEqual(file.precedent(0), { titre: { id: 'a' }, recommencer: true });
  assert.deepEqual(file.suivant(), { id: 'b' });
  assert.deepEqual(file.suivant(), { id: 'c' });
  assert.equal(file.suivant(), null);
  assert.deepEqual(file.courant(), { id: 'c' });
  assert.deepEqual(creerFile().precedent(), { titre: null, recommencer: true });
});

test('numéro de piste, avec le disque quand l’album en a plusieurs', () => {
  assert.equal(numero({ numero: 3, disque: 2 }, false), '3');
  assert.equal(numero({ numero: 3, disque: 2 }, true), '2-3');
  assert.equal(numero({ numero: null }, true), '');
});
