import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { choixNotification, creerCentreNotifications, decrireThemesNotifications, RETENTION_CENTRE } from '../server/supervision/centre-notifications.js';

test('le Centre importe des événements Anycubic typés, sans doublons après lecture ou effacement local', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const maintenant = Date.UTC(2026, 11, 3);
    const date = maintenant - 60_000;
    const entree = { cle: 'a'.repeat(64), resultat: 'echec', date: new Date(date).toISOString(),
      nom: 'Projet privé', imprimante: 'Numéro de série fictif', raison: 'Détail privé' };
    const centre = creerCentreNotifications(db);
    const importer = (depot) => depot.importerAnycubic([
      entree,
      { ...entree, cle: 'b'.repeat(64), resultat: 'mutation-compte' },
      { ...entree, cle: 'c'.repeat(64), date: new Date(maintenant - RETENTION_CENTRE).toISOString() },
      { ...entree, cle: 'd'.repeat(64), date: new Date(maintenant + 60_000).toISOString() },
    ], maintenant, {});
    importer(centre);
    const [avis] = centre.historique(maintenant);
    assert.equal(centre.historique(maintenant).length, 1);
    assert.equal(avis.source, 'impressions-3d');
    assert.equal(avis.gravite, 'avertissement');
    assert.equal(avis.date, date);
    assert.equal(avis.discord, null);
    assert.equal(avis.discordDisponible, false);
    assert.doesNotMatch(JSON.stringify(avis), /Projet privé|Numéro de série|Détail privé|a{64}/);
    centre.marquerSelection([avis.id]);
    const rouvert = creerCentreNotifications(db);
    importer(rouvert);
    assert.equal(rouvert.historique(maintenant).length, 1);
    assert.equal(rouvert.historique(maintenant)[0].lu, true);
    rouvert.effacerSelection([avis.id]);
    importer(rouvert);
    assert.deepEqual(rouvert.historique(maintenant), []);
  } finally { db.close(); }
});

test('le thème Anycubic est décrit et acheminé uniquement dans Iportail', () => {
  const theme = decrireThemesNotifications().find(({ id }) => id === 'impressions-3d');
  assert.equal(theme.discordDisponible, false);
  assert.deepEqual(theme.salons, []);
  const reglages = { alertesPortail: { themes: { 'impressions-3d': { discord: true, alias: 'fictif' } } } };
  const choix = choixNotification(reglages, 'anycubic-echec', { fictif: {} }, { gravite: 'avertissement', date: Date.now() });
  assert.equal(choix.centre, true);
  assert.equal(choix.alias, null);
});
