// Régressions d’affichage de l’Atelier 3D (#807), sur données fictives.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { installerDom } from '../../../test/dom-minimal.mjs';
import { titreImpression } from '../portail/historique.js';

installerDom();
registerHooks({ resolve: (id, contexte, suite) => id.startsWith('/app/')
  ? { url: new URL('../../../web/public/' + id.slice(5), import.meta.url).href, shortCircuit: true } : suite(id, contexte) });
const { carteThermique } = await import('../portail/thermique.js');

test('un seul relevé annonce l’attente au lieu de tracer des courbes', () => {
  const seul = carteThermique([[1_800_000_000, 200, 60, 200, 60]]);
  assert.equal(seul.tous('svg').length, 0);
  assert.match(seul.textContent, /Un seul relevé reçu/);
  assert.equal(carteThermique([[1_800_000_000, 200, 60, 200, 60], [1_800_000_060, 201, 60, 200, 60]]).tous('svg').length, 2);
});

test('une impression sans nom est titrée avec sa date', () => {
  assert.deepEqual(titreImpression('Impression sans nom', ' du 01/01 10:00'), ['Impression sans nom du 01/01 10:00', '']);
  assert.deepEqual(titreImpression('cube.gcode', ' du 01/01 10:00'), ['cube.gcode', ' du 01/01 10:00']);
});

test('le bouton Commandes résume seulement les relevés présents', async () => {
  const { resumerCommandes } = await import('../portail/maintenant.js');
  const mesure = valeur => ({ valeur });
  assert.equal(resumerCommandes({ ventilateur_piece_pct: mesure(99.6), eclairage: mesure('allume'), mode_vitesse_libelle: mesure('Standard') }),
    'Ventilation 100 % · Éclairage allumé · Vitesse standard');
  assert.equal(resumerCommandes({ eclairage: mesure('inconnu'), ventilateur_piece_pct: mesure(Number.NaN) }), 'Ventilation, éclairage et vitesse');
  assert.equal(resumerCommandes(), 'Ventilation, éclairage et vitesse');
});
