// Régressions d’affichage de l’Atelier 3D (#807), sur données fictives.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  assert.match(seul.textContent, /Buse.*200 °C.*Plateau.*60 °C/);
  const partiel = carteThermique([[1_800_000_000, null, 0, 200, null]]);
  assert.match(partiel.textContent, /Buse.*mesure inconnue.*consigne 200 °C.*Plateau.*0 °C/);
  assert.equal(carteThermique([[1_800_000_000, 200, 60, 200, 60], [1_800_000_060, 201, 60, 200, 60]]).tous('svg').length, 2);
});

test('une impression sans nom est titrée avec sa date', () => {
  assert.deepEqual(titreImpression('Impression sans nom', ' du 01/01 10:00'), ['Impression sans nom du 01/01 10:00', '']);
  assert.deepEqual(titreImpression('cube.gcode', ' du 01/01 10:00'), ['cube.gcode', ' du 01/01 10:00']);
});

test('les relevés isolés restent visibles et la courbe ne comble pas les minutes manquantes', () => {
  const debut = 1_800_000_000;
  const buse = carteThermique([[debut, 190, 60, 200, 60], [debut + 60, 192, 60, 200, 60],
    [debut + 180, null, 60, 200, 60], [debut + 240, 197, 60, 200, 60]]).tous('figure')[0];
  const mesure = buse.tous('path').find(chemin => chemin.getAttribute('data-serie') === 'mesure');
  assert.match(mesure.getAttribute('d'), /^M[\d,]+ L[\d,]+ M[\d,]+$/);
  const point = buse.tous('circle').find(repere => repere.getAttribute('cx') === '388');
  assert.ok(point);
  assert.equal(point.getAttribute('r'), '3');
});

test('Échap garde le chemin de fermeture du dialogue du socle depuis chaque rubrique', () => {
  const lire = chemin => readFileSync(new URL(chemin, import.meta.url), 'utf8');
  assert.match(lire('../portail/fenetre-atelier.js'), /equiperFenetre\(dialogue, barre,/);
  for (const chemin of ['../portail/atelier3d.js', '../portail/fenetre-atelier.js']) {
    assert.doesNotMatch(lire(chemin), /Escape|addEventListener\(['"]cancel/);
  }
  assert.match(lire('../../../web/public/fenetres.js'), /addEventListener\('cancel',.*?void finir\(false\)/s);
});

test('le bouton Commandes résume seulement les relevés présents', async () => {
  const { resumerCommandes } = await import('../portail/maintenant.js');
  const mesure = valeur => ({ valeur });
  assert.equal(resumerCommandes({ ventilateur_piece_pct: mesure(99.6), eclairage: mesure('allume'), mode_vitesse_libelle: mesure('Standard') }),
    'Ventilation 100 % · Éclairage allumé · Vitesse standard');
  assert.equal(resumerCommandes({ eclairage: mesure('inconnu'), ventilateur_piece_pct: mesure(Number.NaN) }), 'Ventilation, éclairage et vitesse');
  assert.equal(resumerCommandes(), 'Ventilation, éclairage et vitesse');
});

test('pendant une impression, la sentinelle HTTP laisse la bobine chargée non confirmée', async () => {
  const { carteAce } = await import('../portail/cartes-suivi.js');
  const carte = carteAce({ boitiers: [{ numero: 1,
    mesures: { emplacement_charge: { valeur: 0, source: 'cloud_http', horodatage: '2026-11-30T12:15:00Z' } },
    emplacements: [{ numero: 1, mesures: {} }],
  }] }, {}, true);
  assert.match(carte.textContent, /Filament chargéEmplacement non confirmé/);
  assert.equal(carte.tous('.atelier3d-badge-chargee').length, 0);
});

test('la feuille de l’Atelier ne contient plus le badge de la file supprimée', () => {
  const css = readFileSync(new URL('../portail/atelier3d.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.atelier3d-badge-suivante\b/);
});
