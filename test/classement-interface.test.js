import test from 'node:test';
import assert from 'node:assert/strict';
import { actualiserSelectionAnnuelle, dateParisMoisAnnee } from '../web/public/classement-interface.js';

test('le mois courant du classement suit l’heure de Paris', () => {
  assert.deepEqual(dateParisMoisAnnee(new Date('2026-12-31T22:30:00Z')), { mois: 12, annee: 2026 });
  assert.deepEqual(dateParisMoisAnnee(new Date('2026-12-31T23:30:00Z')), { mois: 1, annee: 2027 });
});

test('la sélection suit le mois courant quand le mois change', () => {
  assert.deepEqual(actualiserSelectionAnnuelle({
    moisChoisi: 11, anneeSelection: 2026, moisPrecedent: 11, anneePrecedente: 2026,
    moisCourant: 12, anneeCourante: 2026,
  }), { moisChoisi: 12, anneeSelection: 2026 });
});

test('une sélection de l’année écoulée revient à janvier', () => {
  assert.deepEqual(actualiserSelectionAnnuelle({
    moisChoisi: 12, anneeSelection: 2026, moisPrecedent: 12, anneePrecedente: 2026,
    moisCourant: 1, anneeCourante: 2027,
  }), { moisChoisi: 1, anneeSelection: 2027 });
});

test('une sélection dans l’année courante reste sélectionnée au changement de mois', () => {
  assert.deepEqual(actualiserSelectionAnnuelle({
    moisChoisi: 4, anneeSelection: 2026, moisPrecedent: 5, anneePrecedente: 2026,
    moisCourant: 6, anneeCourante: 2026,
  }), { moisChoisi: 4, anneeSelection: 2026 });
});
