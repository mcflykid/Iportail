import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculerDurees, creerActivite, creerTranches } from '../server/prive/sources/activite.js';

const heure = (jour, h = 0) => Date.UTC(2026, 10, jour, h);

test('les durées actives suivent les changements qui traversent minuit', () => {
  const debut = heure(24), fin = heure(25);
  const resultat = calculerDurees([
    { date: heure(23, 23), etat: 'off' },
    { date: heure(24, 1), etat: 'on' },
    { date: heure(24, 3), etat: 'off' },
  ], [{ debut, fin }], ['on']);

  assert.deepEqual(resultat, { active: 2 * 60 * 60 * 1000, inconnu: 0, tranches: [
    { debut, fin, active: 2 * 60 * 60 * 1000, inconnu: 0 },
  ] });
});

test('un état inconnu reste inconnu jusqu’au prochain changement connu', () => {
  const debut = heure(24), fin = heure(24, 3);
  const resultat = calculerDurees([
    { date: debut, etat: 'unknown' },
    { date: heure(24, 1), etat: 'playing' },
  ], [{ debut, fin }], ['playing']);

  assert.equal(resultat.active, 2 * 60 * 60 * 1000);
  assert.equal(resultat.inconnu, 60 * 60 * 1000);
});

test('sans historique, aucune durée n’est inventée comme active', () => {
  const debut = heure(24), fin = heure(24, 4);
  const resultat = calculerDurees([], [{ debut, fin }], ['on']);

  assert.equal(resultat.active, 0);
  assert.equal(resultat.inconnu, 4 * 60 * 60 * 1000);
  assert.equal(resultat.tranches[0].active, 0);
});

test('les tranches du jour suivent les heures de Paris', () => {
  const maintenant = Date.UTC(2026, 10, 24, 12);
  const resultat = creerTranches('jour', maintenant);
  assert.equal(resultat.tranches.at(-1).fin, maintenant);
  assert.equal(resultat.tranches.length, 13);
  assert.equal(resultat.tranches[0].libelle, '00 h');
});

test('les jours de changement d’heure contiennent 23 ou 25 tranches horaires', () => {
  const printemps = creerTranches('jour', Date.parse('2026-03-29T21:59:59Z'));
  const automne = creerTranches('jour', Date.parse('2026-10-25T22:59:59Z'));
  assert.equal(printemps.tranches.length, 23);
  assert.equal(automne.tranches.length, 25);
});

test('la semaine affiche sept dates civiles consécutives à Paris', () => {
  const resultat = creerTranches('semaine', Date.UTC(2026, 10, 24, 12));
  assert.deepEqual(resultat.tranches.map((t) => t.libelle), ['18/11', '19/11', '20/11', '21/11', '22/11', '23/11', '24/11']);
});

test('la liste des appareils est fermée et rejette les catégories inconnues', () => {
  assert.throws(() => creerActivite({ env: { ACTIVITE_APPAREILS: JSON.stringify([
    { categorie: 'autre', nom: 'Appareil', entite: 'sensor.test', actifs: ['on'] },
  ]) } }), /Configuration Activité invalide/);
  assert.throws(() => creerActivite({ env: { ACTIVITE_APPAREILS: JSON.stringify([
    { categorie: 'atelier', nom: 'Appareil', entite: 'sensor.test', actifs: ['on'], source: 'libre' },
  ]) } }), /Configuration Activité invalide/);
});

test('sans appareil configuré, la source ne crée ni n’ouvre de stockage', () => {
  const source = creerActivite({ env: {}, fichierSupervision: '/chemin-inexistant/supervision.sqlite' });
  assert.deepEqual(source.lire('jour').appareils, []);
  source.fermer();
});

test('les lecteurs natifs peuvent enregistrer des états dans le stockage supervisé', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dossier = await mkdtemp(join(tmpdir(), 'activite-native-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const maintenant = Date.UTC(2026, 10, 24, 11);
  const source = creerActivite({ env: { ACTIVITE_APPAREILS: JSON.stringify([
    { categorie: 'atelier', nom: 'Kobra S1', entite: 'sensor.kobra', actifs: ['printing'], source: 'kobra' },
  ]) }, fichierSupervision: join(dossier, 'supervision.sqlite'), horloge: () => maintenant });
  t.after(() => source.fermer());
  source.enregistrerEtat('sensor.kobra', 'printing', Date.UTC(2026, 10, 24, 8));
  source.enregistrerEtat('sensor.kobra', 'printing', Date.UTC(2026, 10, 24, 9));
  source.enregistrerEtat('sensor.kobra', 'idle', Date.UTC(2026, 10, 24, 10));

  const resume = source.lire('jour');
  assert.equal(resume.appareils[0].etat, 'Au repos');
  assert.equal(resume.appareils[0].duree, 2 * 60 * 60 * 1000);
  assert.equal(source.lireAppareil(resume.appareils[0].id, 'jour').changements.length, 2);
});

test('un relevé natif lit une fois chaque source et conserve les états reconnus', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dossier = await mkdtemp(join(tmpdir(), 'activite-releve-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const maintenant = Date.UTC(2026, 10, 24, 11);
  const source = creerActivite({ env: { ACTIVITE_APPAREILS: JSON.stringify([
    { categorie: 'atelier', nom: 'Kobra S1', entite: 'sensor.kobra', actifs: ['printing'], source: 'kobra' },
    { categorie: 'atelier', nom: 'ACE 2 Pro', entite: 'sensor.ace', actifs: ['on'], source: 'ace' },
  ]) }, fichierSupervision: join(dossier, 'supervision.sqlite'), horloge: () => maintenant });
  t.after(() => source.fermer());
  const appels = [];
  const nombre = await source.relever(async (id) => { appels.push(id); return id === 'kobra' ? 'printing' : 'on'; }, maintenant);
  const resume = source.lire('jour');
  assert.deepEqual(appels, ['kobra', 'ace']);
  assert.equal(nombre, 2);
  assert.deepEqual(resume.appareils.map((a) => a.actif), [true, true]);
});

test('une ancienne configuration Home Assistant ne fournit pas l’historique d’activité', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dossier = await mkdtemp(join(tmpdir(), 'activite-priorite-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichierHa = join(dossier, 'ha.sqlite');
  const base = new DatabaseSync(fichierHa);
  base.exec('CREATE TABLE states (state_id INTEGER PRIMARY KEY, metadata_id INTEGER, state TEXT, last_changed_ts REAL); CREATE TABLE states_meta (metadata_id INTEGER PRIMARY KEY, entity_id TEXT);');
  base.prepare('INSERT INTO states_meta VALUES (1, ?)').run('sensor.kobra');
  const maintenant = Date.UTC(2026, 10, 24, 11);
  base.prepare('INSERT INTO states (metadata_id, state, last_changed_ts) VALUES (1, ?, ?)').run('printing', (maintenant - 3 * 60 * 60 * 1000) / 1000);
  base.close();
  const source = creerActivite({ env: { HOME_ASSISTANT_DB: fichierHa, ACTIVITE_APPAREILS: JSON.stringify([
    { categorie: 'atelier', nom: 'Kobra S1', entite: 'sensor.kobra', actifs: ['printing'], source: 'kobra' },
  ]) }, fichierSupervision: join(dossier, 'supervision.sqlite'), horloge: () => maintenant });
  t.after(() => source.fermer());
  await source.relever(async () => null, maintenant - 60 * 60 * 1000);
  let resume = source.lire('jour');
  assert.equal(resume.appareils[0].etat, 'Inconnu');
  assert.equal(resume.appareils[0].duree, 0);
  source.enregistrerEtat('sensor.kobra', 'idle', maintenant - 60 * 60 * 1000);
  resume = source.lire('jour');
  assert.equal(resume.appareils[0].etat, 'Au repos');
  assert.equal(resume.appareils[0].duree, 0);
  await source.relever(async () => null, maintenant);
  resume = source.lire('jour');
  assert.equal(resume.appareils[0].etat, 'Inconnu');
  assert.equal(resume.appareils[0].actif, false);
});
