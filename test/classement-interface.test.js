import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { actualiserSelectionAnnuelle, moisAnneePortail } from '../web/public/classement-interface.js';

test('le pied du classement réserve une marge avant la durée', () => {
  const styles = readFileSync(new URL('../web/public/style.css', import.meta.url), 'utf8');
  assert.match(styles, /\.carte\.classement\s*>\s*time\.widget-releve\s*\{[^}]*margin-block-start:\s*6px\s*;/);
});

test('le mois courant du classement suit l’heure de Paris', () => {
  assert.deepEqual(moisAnneePortail(new Date('2026-12-31T22:30:00Z')), { mois: 12, annee: 2026 });
  assert.deepEqual(moisAnneePortail(new Date('2026-12-31T23:30:00Z')), { mois: 1, annee: 2027 });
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

test('le mois du portail bascule à minuit dans le fuseau régional', async () => {
  const { definirRegion, jourCivil, formaterHeure } = await import('../web/public/region.js');
  try {
    definirRegion({ region: { fuseau: 'Asia/Tokyo' } });
    const fin = new Date('2026-11-30T14:59:59Z'), debut = new Date('2026-11-30T15:00:00Z');
    assert.equal(jourCivil(fin), '2026-11-30');
    assert.equal(jourCivil(debut), '2026-12-01');
    assert.deepEqual(moisAnneePortail(debut), { mois: 12, annee: 2026 });
    definirRegion({ region: { fuseau: 'America/New_York' } });
    const avant = new Date('2026-03-08T06:59:00Z'), apres = new Date('2026-03-08T07:00:00Z');
    assert.deepEqual([formaterHeure(avant), formaterHeure(apres)], ['01:59', '03:00']);
    assert.equal(jourCivil(debut), '2026-11-30');
    definirRegion({ region: { fuseau: 'Fictif/Invalide' } });
    assert.equal(jourCivil(debut), '2026-11-30');
  } finally {
    definirRegion({});
  }
});
