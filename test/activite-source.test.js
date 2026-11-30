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

test('la configuration ignore les anciennes sources Kobra et ACE avec les appareils valides', () => {
  const source = creerActivite({ env: { ACTIVITE_APPAREILS: JSON.stringify([
    { categorie: 'appareils', nom: 'Ancienne Kobra', entite: 'sensor.kobra', actifs: ['on'], source: 'kobra' },
    { categorie: 'appareils', nom: 'Ancien ACE', entite: 'sensor.ace', actifs: ['on'], source: 'ace' },
    { categorie: 'appareils', nom: 'Console', entite: 'media_player.console', actifs: ['playing'], source: 'playstation' },
  ]) } });
  assert.deepEqual(source.lire('jour').appareils.map(({ nom }) => nom), ['Console']);
  source.fermer();
  assert.throws(() => creerActivite({ env: { ACTIVITE_APPAREILS: JSON.stringify([
    { categorie: 'appareils', nom: 'Inconnue', entite: 'sensor.inconnue', actifs: ['on'], source: 'libre' },
  ]) } }), /Configuration Activité invalide/);
});

test('sans appareil configuré, la source ne crée ni n’ouvre de stockage', () => {
  const source = creerActivite({ env: {}, fichierSupervision: '/chemin-inexistant/supervision.sqlite' });
  assert.deepEqual(source.lire('jour').appareils, []);
  source.fermer();
});
