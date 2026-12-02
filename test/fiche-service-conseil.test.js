import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fiche from '../web/public/fiche-service.js';

test('la fiche propose une première vérification selon la cause normalisée', () => {
  for (const [etat, texte] of [
    ['non-configure', /configur/],
    ['injoignable', /démarr/],
    ['refuse', /accès/],
    ['perime', /collecte/],
  ]) assert.match(fiche.conseilFicheService(etat).texte, texte);
});

test('la fiche ne propose un raccourci de réglages que pour un problème de configuration ou d’accès', () => {
  for (const etat of ['non-configure', 'refuse']) assert.equal(fiche.conseilFicheService(etat).reglages, true);
  for (const etat of ['injoignable', 'perime']) assert.equal(fiche.conseilFicheService(etat).reglages, false);
  for (const etat of ['ok', 'inconnu', '__proto__', null, ['refuse']]) assert.equal(fiche.conseilFicheService(etat), null);
});
