import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireProfil, phrasePresence, urlImage, vueDepuisReponse } from '../modules/xbox/portail/xbox-modele.js';

const IMAGE = 'a'.repeat(24);
const valeurs = (paires) => paires.map(([libelle, valeur]) => ({ libelle, valeur }));

test('Xbox : le profil complet reprend le contrat du serveur', () => {
  const profil = lireProfil({ demo: false, pseudo: 'PortailDemo', imageId: IMAGE, pochetteId: IMAGE, valeurs: valeurs([
    ['Gamerscore', 50880], ['Statut', 'En jeu'], ['En cours', 'Circuit nocturne'], ['Amis', 12], ['Abonnés', 18], ['Abonnem.', 0],
    ['Offre Xbox', 'Gold'], ['Game Pass', 'Actif'], ['Dern. conn', '2026-11-29T21:12:00Z'],
    ['Jeux récents', [{ titre: 'Circuit nocturne', score: 440, imageId: IMAGE, date: '2026-11-29T20:10:00Z' }]],
    ['Réalisations récentes', [{ titre: 'Premier podium', score: 10, date: '2026-11-29T21:12:00Z' }]]]) });
  assert.equal(profil.pseudo, 'PortailDemo');
  assert.deepEqual(profil.statut, { libelle: 'En jeu', ton: 'jeu' });
  assert.equal(profil.gamerscore, 50880);
  assert.equal(profil.abonnements, 0, 'zéro reste une valeur affichable');
  assert.equal(profil.gamePass, true);
  assert.equal(profil.jeux[0].imageId, IMAGE);
  assert.equal(profil.succes[0].imageId, null);
  assert.equal(phrasePresence(profil), 'En jeu · Circuit nocturne');
});

test('Xbox : un résultat partiel ne fabrique aucune donnée', () => {
  const profil = lireProfil({ valeurs: valeurs([['Statut', 'Hors ligne'], ['Profil relevé', '2026-11-29T18:30:00Z']]) });
  assert.equal(profil.gamerscore, null);
  assert.equal(profil.amis, null);
  assert.equal(profil.gamePass, null);
  assert.deepEqual(profil.jeux, []);
  assert.deepEqual(profil.succes, []);
  assert.equal(profil.profilReleve, '2026-11-29T18:30:00.000Z');
  assert.equal(lireProfil({}).statut, null);
  assert.equal(phrasePresence(lireProfil({})), 'Présence indisponible');
});

test('Xbox : les valeurs inattendues sont ignorées', () => {
  const profil = lireProfil({ pseudo: 42, imageId: '../../secret', valeurs: valeurs([
    ['Gamerscore', '50880'], ['Amis', -1], ['Statut', 'Statut inconnu'], ['Game Pass', 'peut-être'], ['Dern. conn', 'hier'],
    ['Jeux récents', [{ titre: '' }, null, { titre: 'Jeu', score: 1.5, date: 'pas une date', imageId: 'x' }]]]) });
  assert.equal(profil.pseudo, null);
  assert.equal(profil.imageId, null);
  assert.equal(profil.gamerscore, null);
  assert.equal(profil.amis, null);
  assert.equal(profil.statut.ton, 'inconnu');
  assert.equal(profil.gamePass, null);
  assert.equal(profil.derniereConnexion, null);
  assert.deepEqual(profil.jeux, [{ titre: 'Jeu', score: null, date: null, imageId: null, type: 'jeu' }]);
  assert.equal(urlImage(IMAGE), '/admin/api/prive/avatar/' + IMAGE);
  assert.equal(urlImage('../x'), null);
});

test('Xbox : la vue dépend de la réponse HTTP', () => {
  assert.equal(vueDepuisReponse({ ok: true, statut: 200, donnees: { demo: false, valeurs: [] } }), 'ok');
  assert.equal(vueDepuisReponse({ ok: true, statut: 200, donnees: { demo: true, valeurs: [] } }), 'a-relier');
  assert.equal(vueDepuisReponse({ ok: false, statut: 503, donnees: { erreur: 'Session Xbox indisponible' } }), 'expiree');
  assert.equal(vueDepuisReponse({ ok: false, statut: 503, donnees: { erreur: 'Indisponible' } }), 'erreur');
  assert.equal(vueDepuisReponse({ ok: false, statut: 401, donnees: null }), 'connexion');
  assert.equal(vueDepuisReponse({ ok: false, statut: 0, donnees: null }), 'erreur');
  assert.equal(vueDepuisReponse({ ok: true, statut: 200, donnees: null }), 'erreur');
});
