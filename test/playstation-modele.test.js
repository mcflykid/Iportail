import test from 'node:test';
import assert from 'node:assert/strict';
import { modelePlayStation, dureeJeu } from '../modules/playstation/portail/playstation-modele.js';

const v = (paires) => paires.map(([libelle, valeur]) => ({ libelle, valeur }));
const COMPLET = v([['Niveau', 309], ['Progression', 64], ['Statut', 'En jeu'], ['Présence compte', 'En ligne'],
  ['Statut console', 'En ligne'], ['Plateforme', 'PS5'], ['Accès présence', 'Accessible'],
  ['Platine', 2], ['Or', 184], ['Argent', 537], ['Bronze', 2320], ['Total', 3043], ['En cours', 'Jeu fictif'],
  ['Jeux récents', [{ titre: 'Circuit nocturne', minutes: 66, progression: 42, imageId: 'a'.repeat(24) }, { titre: '' }]],
  ['Réalisations récentes', [{ titre: 'Premier podium', date: '2026-11-24T17:20:00Z' }]]]);

test('PlayStation : le profil complet alimente accueil, jeux et trophées', () => {
  const m = modelePlayStation({ demo: false, pseudo: 'PortailDemo', imageId: 'b'.repeat(24), valeurs: COMPLET });
  assert.deepEqual(m.vues, ['accueil', 'jeux', 'trophees']);
  assert.equal(m.jeux.length, 1);
  assert.equal(m.jeux[0].imageId, 'a'.repeat(24));
  assert.equal(m.trophees.total, 3043);
  assert.equal(m.jeuActuel, 'Jeu fictif');
  assert.deepEqual(m.partiel, []);
});

test('PlayStation : compte hors ligne et console en ligne restent deux états distincts', () => {
  const m = modelePlayStation({ valeurs: v([['Statut', 'Hors ligne'], ['Présence compte', 'Hors ligne'], ['Statut console', 'En ligne'], ['Accès présence', 'Accessible']]) });
  assert.equal(m.compte.etat, 'hors-ligne');
  assert.equal(m.console.etat, 'en-ligne');
  assert.match(m.ecart, /Apparaître hors ligne/);
  assert.equal(m.jeuActuel, null);
});

test('PlayStation : sans état de console, la console n’hérite pas de l’état du compte', () => {
  const m = modelePlayStation({ valeurs: v([['Présence compte', 'En ligne']]) });
  assert.equal(m.console.etat, 'inconnu');
  assert.equal(m.console.libelle, 'Non communiqué');
});

test('PlayStation : données partielles sans jeux ni trophées ne créent que l’accueil', () => {
  const m = modelePlayStation({ valeurs: v([['Statut', 'Présence du compte inconnue']]) });
  assert.deepEqual(m.vues, ['accueil']);
  assert.deepEqual(m.partiel, ['niveau', 'présence', 'trophées', 'pseudo']);
});

test('PlayStation : présence refusée ou inaccessible produit une alerte', () => {
  assert.match(modelePlayStation({ valeurs: v([['Accès présence', 'Refusé']]) }).alerte, /refusé/);
  assert.match(modelePlayStation({ valeurs: v([['Accès présence', 'Inaccessible']]) }).alerte, /lue/);
});

test('PlayStation : l’aperçu sans compte utilise des jeux d’essai et ignore les identifiants d’image invalides', () => {
  const m = modelePlayStation({ demo: true, imageId: '../x', valeurs: v([['Niveau', 12]]) });
  assert.equal(m.imageId, null);
  assert.equal(m.jeux.length, 3);
  assert.ok(m.vues.includes('jeux'));
});

test('PlayStation : un format inattendu ne casse pas le modèle', () => {
  const m = modelePlayStation({ valeurs: [{ libelle: 'Jeux récents', valeur: 'x' }, { libelle: 'Niveau', valeur: -3 }] });
  assert.equal(m.niveau, null);
  assert.deepEqual(m.jeux, []);
  assert.doesNotThrow(() => modelePlayStation(null));
});

test('dureeJeu formate les minutes', () => {
  assert.equal(dureeJeu(45), '45 min');
  assert.equal(dureeJeu(125), '2 h 05');
  assert.equal(dureeJeu(null), null);
});

test('PlayStation : un seul compteur de trophées ouvre la rubrique Trophées', () => {
  const m = modelePlayStation({ valeurs: v([['Or', 4]]) });
  assert.deepEqual(m.vues, ['accueil', 'trophees']);
  assert.equal(m.trophees.or, 4);
  assert.equal(m.trophees.total, null);
});
