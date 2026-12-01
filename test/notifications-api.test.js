// App Notifications : historique complet, sort Discord, lecture groupée et pauses par source (PR 2a).
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import * as centre from '../server/supervision/centre-notifications.js';

const jour = Date.parse('2026-11-25T07:00:00+01:00');
const raid = (date, extra = {}) => ({ type: 'raid', variante: 'incident', gravite: 'critique', date, banniere: true, ...extra });

function avecDepot(action) {
  const db = new DatabaseSync(':memory:');
  try { return action(centre.creerCentreNotifications(db), db); } finally { db.close(); }
}

test('l’historique rend tout, masquées et sécurité comprises, avec leur source', () => avecDepot((depot) => {
  const visible = depot.ajouter(raid(jour, { discord: 'nexus' }));
  const masquee = depot.ajouter(raid(jour + 1, { masquee: true, discord: 'aucun' }));
  const securite = depot.ajouter({ type: 'refus', variante: 'incident', gravite: 'avertissement', date: jour + 2 });
  const lignes = depot.historique(jour + 3);
  assert.deepEqual(lignes.map((e) => e.id), [securite, masquee, visible]);
  const [s, m, v] = lignes;
  assert.deepEqual([s.source, s.securite, s.masquee, s.discord], ['securite', true, false, null]);
  assert.deepEqual([m.source, m.masquee, m.discord], ['serveur', true, 'aucun']);
  assert.deepEqual([v.lu, v.discord, typeof v.titre, typeof v.texte], [false, 'nexus', 'string', 'string']);
  assert.equal(depot.historique(jour + 2 + centre.RETENTION_CENTRE).length, 0);
}));

test('le sort Discord n’accepte qu’un alias de salon ou une raison connue', () => avecDepot((depot) => {
  for (const sort of ['https://discord.com/api/webhooks/1/x', 'Nexus', '#nexus', 'a'.repeat(80)]) {
    const id = depot.ajouter(raid(jour, { discord: sort }));
    assert.equal(depot.historique(jour + 1).find((e) => e.id === id).discord, null, sort);
  }
  for (const sort of ['nexus-logs', 'pause', 'silence', 'aucun']) {
    const id = depot.ajouter(raid(jour + 1, { discord: sort }));
    assert.equal(depot.historique(jour + 2).find((e) => e.id === id).discord, sort);
  }
}));

test('le sort Discord se note après coup sur l’entrée du même type et de la même date', () => avecDepot((depot) => {
  const id = depot.ajouter(raid(jour));
  const autre = depot.ajouter(raid(jour + 1));
  depot.noterDiscord('raid', jour, 'pause');
  depot.noterDiscord('raid', jour, 'nexus');   // déjà noté : inchangé
  const lignes = depot.historique(jour + 2);
  assert.equal(lignes.find((e) => e.id === id).discord, 'pause');
  assert.equal(lignes.find((e) => e.id === autre).discord, null);
}));

test('plusieurs notifications se marquent lues d’un coup', () => avecDepot((depot) => {
  const a = depot.ajouter(raid(jour)), b = depot.ajouter(raid(jour + 1)), c = depot.ajouter(raid(jour + 2));
  depot.marquerSelection([a, c, 999]);
  assert.deepEqual(depot.historique(jour + 3).map((e) => [e.id, e.lu]), [[c, true], [b, false], [a, true]]);
}));

test('le choix d’acheminement signale le silence de nuit', () => {
  const reglages = { alertesPortail: { silence: { actif: true, debut: '22:00', fin: '07:00' } } };
  const nuit = Date.parse('2026-11-24T23:00:00+01:00');
  assert.equal(centre.choixNotification(reglages, 'memoire', { nexus: {} }, { gravite: 'avertissement', date: nuit }).silence, true);
  assert.equal(centre.choixNotification(reglages, 'memoire', { nexus: {} }, { gravite: 'avertissement', date: jour + 3_600_000 }).silence, false);
});
