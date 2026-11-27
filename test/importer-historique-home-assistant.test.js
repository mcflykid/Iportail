import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ouvrirStockage, PAS } from '../server/supervision/stockage.js';
import { importerHistorique } from '../outils/home-assistant/importer-historique.mjs';

function bases(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'import-historique-ha-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const source = join(dossier, 'recorder.sqlite'), cible = join(dossier, 'supervision.sqlite');
  const db = new DatabaseSync(source);
  db.exec('CREATE TABLE states_meta (metadata_id INTEGER PRIMARY KEY, entity_id TEXT UNIQUE);' +
    'CREATE TABLE states (metadata_id INTEGER, state TEXT, last_updated_ts REAL);' +
    'CREATE TABLE statistics_meta (id INTEGER PRIMARY KEY, statistic_id TEXT UNIQUE);' +
    'CREATE TABLE statistics (metadata_id INTEGER, start_ts REAL, mean REAL);');
  const noms = [
    'sensor.kobra_s1_temperature_buse', 'sensor.kobra_s1_temperature_plateau',
    'sensor.ace_2_pro_humidite', 'sensor.ace_2_pro_temperature',
  ];
  noms.forEach((nom, index) => db.prepare('INSERT INTO states_meta VALUES (?, ?)').run(index + 1, nom));
  t.after(() => db.close());
  return { dossier, source, cible, db };
}

const NOW = Date.UTC(2026, 10, 27);
const BASE = NOW / 1000 - 4 * 86400;
const slot = instant => Math.floor(instant / PAS) * PAS;

function ajouter(db, index, valeur, date) {
  db.prepare('INSERT INTO states VALUES (?, ?, ?)').run(index, valeur, date);
}

test('simulation extrait la dernière observation réelle par créneau et ignore les statistiques', (t) => {
  const { source, cible, db } = bases(t);
  const pas = slot(BASE * 1000);
  db.prepare('INSERT INTO statistics_meta VALUES (?, ?)').run(1, 'sensor.kobra_s1_temperature_buse');
  db.prepare('INSERT INTO statistics VALUES (1, ?, ?)').run(pas / 1000, 215);
  ajouter(db, 1, '201', pas / 1000 + 30);
  ajouter(db, 1, '0', pas / 1000 + 200);
  ajouter(db, 2, '54', pas / 1000 + 240);
  ajouter(db, 3, 'unavailable', pas / 1000 + 250);
  ajouter(db, 4, '31', NOW / 1000); // créneau en cours
  ajouter(db, 1, '230', NOW / 1000 + 300); // donnée future
  const resultat = importerHistorique({ source, maintenant: NOW, simulation: true });
  assert.equal(resultat.releves, 1);
  assert.equal(resultat.valeurs, 2);
  assert.equal(resultat.fin, NOW);
  assert.equal(existsSync(cible), false);
  const lecteur = new DatabaseSync(source, { readOnly: true });
  assert.throws(() => lecteur.exec("INSERT INTO states VALUES (1, '220', 0)"), /readonly/i);
  lecteur.close();
});

test('importe dans le vrai stockage par créneaux, garde zéro et les champs existants sans déplacer la fenêtre 288', (t) => {
  const { source, cible, db } = bases(t);
  const ancienSlot = slot(BASE * 1000);
  const mesureSlot = ancienSlot + PAS;
  db.prepare('INSERT INTO statistics_meta VALUES (?, ?)').run(1, 'sensor.kobra_s1_temperature_buse');
  db.prepare('INSERT INTO statistics VALUES (?, ?, ?)').run(1, mesureSlot / 1000, 999);
  ajouter(db, 1, '201', mesureSlot / 1000 + 20);
  ajouter(db, 1, '210', mesureSlot / 1000 + 220);
  ajouter(db, 2, '0', mesureSlot / 1000 + 40);
  ajouter(db, 3, '28', mesureSlot / 1000 + 50);
  ajouter(db, 4, 'unavailable', mesureSlot / 1000 + 60);
  ajouter(db, 4, '44', NOW / 1000); // créneau courant non importé
  ajouter(db, 3, '12', NOW / 1000 - 31 * 86400); // hors période

  const stockage = ouvrirStockage(cible);
  for (let i = 288; i >= 1; i -= 1) stockage.ajouter(NOW - i * PAS, { cpu: i });
  stockage.ajouter(ancienSlot, { cpu: 99, kobra_buse: 222 });
  stockage.fermer();

  const resultat = importerHistorique({ source, cible, maintenant: NOW });
  assert.equal(resultat.releves, 1);
  const verification = new DatabaseSync(cible, { readOnly: true });
  const mesures = JSON.parse(verification.prepare('SELECT valeurs FROM mesures WHERE date=?').get(ancienSlot).valeurs);
  assert.deepEqual(mesures, { cpu: 99, kobra_buse: 222 });
  const ajoutes = JSON.parse(verification.prepare('SELECT valeurs FROM mesures WHERE date=?').get(mesureSlot).valeurs);
  assert.deepEqual(ajoutes, { ace_humidite: 28, kobra_buse: 210, kobra_plateau: 0 });
  const stockageFinal = ouvrirStockage(cible);
  assert.equal(stockageFinal.historique(0).length, 288);
  stockageFinal.fermer();
  verification.close();

  const seconde = importerHistorique({ source, cible, maintenant: NOW });
  assert.equal(seconde.ajoutees, 0);
  assert.equal(seconde.enrichies, 0);
  assert.equal(seconde.ignorees, 1);
});

test('refuse une base cible absente et interdit la source comme cible', (t) => {
  const { source, cible } = bases(t);
  assert.throws(() => importerHistorique({ source, cible, maintenant: NOW }), /cible.*exister/i);
  assert.equal(existsSync(cible), false);
  assert.throws(() => importerHistorique({ source, cible: source, simulation: true, maintenant: NOW }), /différentes/i);
});

test('la transaction cible restaure les écritures si une opération échoue', (t) => {
  const { source, cible, db } = bases(t);
  const date = NOW / 1000 - 60;
  ajouter(db, 1, '205', date);
  const stockage = ouvrirStockage(cible);
  stockage.fermer();
  const target = new DatabaseSync(cible);
  target.exec("CREATE TRIGGER stop_insert BEFORE INSERT ON mesures BEGIN SELECT RAISE(ABORT, 'test'); END;");
  target.close();
  assert.throws(() => importerHistorique({ source, cible, maintenant: NOW }), /test/);
  const verification = new DatabaseSync(cible, { readOnly: true });
  assert.equal(verification.prepare('SELECT count(*) AS n FROM mesures').get().n, 0);
  verification.close();
});
