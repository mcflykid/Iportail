// Historique des notifications : 7 jours exactement, tout est gardé, la sécurité ne s’efface pas à la main (issue #513).
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import * as centre from '../server/supervision/centre-notifications.js';

const jour = Date.parse('2026-11-25T07:00:00+01:00');
const raid = (date, extra = {}) => ({ type: 'raid', variante: 'incident', gravite: 'critique', date, ...extra });
const refus = (date) => ({ type: 'refus', variante: 'incident', gravite: 'avertissement', date });

function avecDepot(action) {
  const db = new DatabaseSync(':memory:');
  try { return action(centre.creerCentreNotifications(db), db); } finally { db.close(); }
}

test('une notification reste 7 jours exactement', () => avecDepot((depot) => {
  assert.equal(centre.RETENTION_CENTRE, 7 * 86_400_000);
  depot.ajouter(raid(jour));
  assert.equal(depot.lire(jour + centre.RETENTION_CENTRE - 1).length, 1);
  assert.equal(depot.lire(jour + centre.RETENTION_CENTRE).length, 0);
}));

test('la base garde plus de 200 notifications, jusqu’au plafond disque', () => avecDepot((depot, db) => {
  assert.equal(centre.PLAFOND_CENTRE, 10_000);
  for (let i = 0; i < 250; i++) depot.ajouter(raid(jour + i));
  assert.equal(db.prepare('SELECT count(*) AS n FROM centre_notifications').get().n, 250);
  // Le volet ne lit que les 200 plus récentes.
  assert.equal(depot.lire(jour + 250).length, 200);
}));

test('une notification coupée est gardée mais masquée du volet', () => avecDepot((depot, db) => {
  const visible = depot.ajouter(raid(jour));
  const masquee = depot.ajouter(raid(jour + 1, { masquee: true }));
  assert.deepEqual(depot.lire(jour + 2).map((e) => e.id), [visible]);
  assert.equal(db.prepare('SELECT masquee FROM centre_notifications WHERE id=?').get(masquee).masquee, 1);
}));

test('les alertes de sécurité ne s’effacent pas à la main', () => avecDepot((depot) => {
  const securite = depot.ajouter(refus(jour));
  const ordinaire = depot.ajouter(raid(jour + 1));
  depot.effacerSelection([securite, ordinaire]);
  assert.deepEqual(depot.lire(jour + 2).map((e) => e.id), [securite]);
  const autre = depot.ajouter(raid(jour + 3));
  depot.effacer(autre);   // « Tout effacer » : tout jusqu’à cet identifiant
  assert.deepEqual(depot.lire(jour + 4).map((e) => e.id), [securite]);
  // Seule la purge des 7 jours les retire.
  assert.equal(depot.lire(jour + centre.RETENTION_CENTRE).length, 0);
}));

test('une base existante gagne la colonne des entrées masquées sans perte', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE centre_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, variante TEXT NOT NULL,
      gravite TEXT NOT NULL, date INTEGER NOT NULL, banniere INTEGER NOT NULL, lu INTEGER NOT NULL DEFAULT 0, nom_appareil TEXT
    ) STRICT;
    CREATE TRIGGER centre_notifications_borner AFTER INSERT ON centre_notifications BEGIN
      DELETE FROM centre_notifications WHERE id IN (SELECT id FROM centre_notifications ORDER BY date DESC, id DESC LIMIT -1 OFFSET 200);
    END;
    INSERT INTO centre_notifications (type, variante, gravite, date, banniere) VALUES ('raid', 'incident', 'critique', ${jour}, 0);`);
    const depot = centre.creerCentreNotifications(db);
    assert.equal(depot.lire(jour + 1).length, 1);
    for (let i = 0; i < 210; i++) depot.ajouter(raid(jour + 2 + i));
    assert.equal(db.prepare('SELECT count(*) AS n FROM centre_notifications').get().n, 211);
  } finally { db.close(); }
});
