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

const piste = (id) => ({ id });
const ids = (file, n) => Array.from({ length: n }, () => file.suivant()?.id ?? null);
const SIX = ['a', 'b', 'c', 'd', 'e', 'f'].map(piste);

test('lecture aléatoire : le titre choisi d’abord, puis tous les autres une seule fois', () => {
  const file = creerFile({ hasard: () => 0 });
  file.aleatoire(true);
  file.remplir(SIX, 'c');
  assert.equal(file.courant().id, 'c');
  const suite = ids(file, 5);
  assert.deepEqual([...suite].sort(), ['a', 'b', 'd', 'e', 'f']);
  assert.notDeepEqual(suite, ['a', 'b', 'd', 'e', 'f'], 'l’ordre est mélangé');
  assert.equal(file.suivant(), null);
});

test('aléatoire activé ou coupé en cours d’écoute : le titre en cours continue', () => {
  const file = creerFile({ hasard: () => 0 });
  file.remplir(SIX, 'c');
  file.aleatoire(true);
  assert.equal(file.courant().id, 'c');
  assert.equal(file.estAleatoire(), true);
  assert.equal(file.aPrecedent(), false);
  file.aleatoire(false);
  assert.equal(file.courant().id, 'c');
  assert.deepEqual(ids(file, 4), ['d', 'e', 'f', null]);
});

test('sans titre de départ, la lecture aléatoire commence au hasard', () => {
  const file = creerFile({ hasard: () => 0 });
  file.aleatoire(true);
  assert.notEqual(file.remplir(SIX).id, 'a');
});

test('répéter tout : la file reprend au début, aussi après le dernier titre', () => {
  const file = creerFile();
  file.remplir(SIX.slice(0, 2), 'b');
  assert.equal(file.aSuivant(), false);
  file.repetition('tout');
  assert.equal(file.aSuivant(), true);
  assert.equal(file.suivant().id, 'a');
  assert.equal(file.fin().id, 'b');
  assert.equal(file.fin().id, 'a');
});

test('répéter un titre : la fin rejoue le même, le bouton « suivant » passe au titre d’après', () => {
  const file = creerFile();
  file.repetition('un');
  file.remplir(SIX.slice(0, 2), 'a');
  assert.equal(file.fin().id, 'a');
  assert.equal(file.suivant().id, 'b');
  assert.equal(file.suivant().id, 'a');
});

test('répétition : non, tout, un titre, puis retour ; un mode inconnu est ignoré', () => {
  const file = creerFile();
  assert.equal(file.repetition(), 'non');
  assert.deepEqual([file.repeterSuivant(), file.repeterSuivant(), file.repeterSuivant()], ['tout', 'un', 'non']);
  assert.equal(file.repetition('boucle'), 'non');
});

test('la suite d’une liste paginée s’ajoute à la file, mélangée si l’aléatoire est actif', () => {
  const file = creerFile({ hasard: () => 0 });
  file.remplir(SIX.slice(0, 2), 'a');
  assert.equal(file.restants(), 1);
  file.ajouter(SIX.slice(2, 4));
  assert.deepEqual(ids(file, 4), ['b', 'c', 'd', null]);
  file.aleatoire(true);
  file.ajouter(SIX.slice(4));
  assert.deepEqual(ids(file, 5).sort(), ['a', 'b', 'c', 'e', 'f']);
  assert.equal(file.suivant(), null);
});

test('les pages qui se recouvrent gardent le premier exemplaire de chaque titre', () => {
  const file = creerFile();
  file.remplir(['a', 'a', 'b'].map(piste));
  file.ajouter(['b', 'c', 'c', 'd'].map(piste));
  assert.deepEqual(ids(file, 4), ['b', 'c', 'd', null]);
});
