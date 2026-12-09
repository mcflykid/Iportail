// App Musique (#887) : vue « Titres », lecture aléatoire et derniers albums ajoutés — routes en lecture seule, bornées,
// sur un faux serveur Plex (données fictives).
import assert from 'node:assert/strict';
import test from 'node:test';
import { demarrerPlexFictif, JETON } from './plex-fictif.mjs';
import { lireJson, montage } from './montage.mjs';

const API = '/admin/api/prive/musique/';
const PUB = '/api/musique/';
const OPAQUE = /^[A-Za-z0-9_-]{22}$/;
const noms = (r) => r.json.titres.map((t) => t.titre);

async function demarrer(t, options, portail = {}) {
  const plex = await demarrerPlexFictif(options);
  t.after(plex.arreter);
  const m = await montage(t, { plex, ...portail });
  const lire = async (chemin, opts) => lireJson(await m.appeler(chemin, opts));
  return { ...m, plex, lire };
}

test('titres : toutes les bibliothèques musicales, triés par nom, artiste ou date d’ajout', async (t) => {
  const { lire } = await demarrer(t);
  const parNom = await lire(API + 'titres');
  assert.equal(parNom.statut, 200);
  assert.equal(parNom.json.total, 6);
  assert.deepEqual(noms(parNom), ['Coda imaginaire', 'Dernière note', 'Écho fictif', 'Ouverture nocturne', 'Piste réservée', 'Premier signal']);
  assert.deepEqual(noms(await lire(API + 'titres?tri=ajout')),
    ['Piste réservée', 'Coda imaginaire', 'Ouverture nocturne', 'Dernière note', 'Écho fictif', 'Premier signal']);
  assert.equal((await lire(API + 'titres?tri=artiste')).json.titres.at(-1).artiste, 'Voix Réservée');
  const [premier] = parNom.json.titres;
  assert.deepEqual(Object.keys(premier).sort(), ['album', 'albumId', 'artiste', 'artisteId', 'duree', 'id', 'image', 'titre']);
  assert.equal(premier.album, 'Nuit de démonstration');
});

test('titres : recherche sans accents sur le titre, l’artiste et l’album', async (t) => {
  const { lire } = await demarrer(t);
  assert.deepEqual(noms(await lire(API + 'titres?q=' + encodeURIComponent('echo'))), ['Écho fictif']);
  assert.deepEqual(noms(await lire(API + 'titres?q=' + encodeURIComponent('VOIX'))), ['Piste réservée']);
  assert.deepEqual(noms(await lire(API + 'titres?q=' + encodeURIComponent('nuit de'))), ['Coda imaginaire', 'Ouverture nocturne']);
  assert.equal((await lire(API + 'titres?q=introuvable')).json.total, 0);
});

test('titres : pages de 100, et la bibliothèque n’est relue qu’une fois pour les pages suivantes', async (t) => {
  const { lire, plex } = await demarrer(t, { titresNombreux: 2500 });
  const [a, b] = await Promise.all([lire(API + 'titres'), lire(API + 'titres?debut=100')]);
  assert.equal(a.json.total, 2506);
  assert.equal(a.json.titres.length, 100);
  assert.equal(b.json.titres.length, 100);
  assert.equal(new Set([...a.json.titres, ...b.json.titres].map((x) => x.id)).size, 200);
  const lues = () => plex.requetes.filter((r) => /type=10/.test(r.chemin)).length;
  assert.equal(lues(), 4, 'trois paquets pour la première section, un pour la seconde, partagés entre les deux requêtes');
  assert.equal((await lire(API + 'titres?debut=2500')).json.titres.length, 6);
  assert.equal((await lire(API + 'titres?debut=999999')).json.titres.length, 0);
  // « Actualiser » répété ne relit pas Plex à chaque appel.
  await lire(API + 'titres', { headers: { 'cache-control': 'no-cache' } });
  await lire(API + 'titres', { headers: { 'cache-control': 'no-cache' } });
  assert.equal(lues(), 4);
});

test('titres : paramètres inconnus, répétés ou hors bornes refusés', async (t) => {
  const { lire } = await demarrer(t);
  for (const requete of ['titres?tri=prix', 'titres?debut=-1', 'titres?debut=1234567', 'titres?taille=5000', 'titres?q=a&q=b',
    'titres?q=' + 'a'.repeat(101), 'aleatoire?n=9999', 'recents?n=9999']) {
    for (const base of [API, PUB]) assert.equal((await lire(base + requete)).statut, 404, base + requete);
  }
});

test('aléatoire : au plus 500 titres, tirés de toute la bibliothèque, tous différents', async (t) => {
  const { lire } = await demarrer(t, { titresNombreux: 700 });
  const un = await lire(API + 'aleatoire');
  assert.equal(un.statut, 200);
  assert.equal(un.json.titres.length, 500);
  assert.equal(new Set(un.json.titres.map((x) => x.id)).size, 500);
  const deux = await lire(API + 'aleatoire');
  assert.notDeepEqual(noms(deux), noms(un));
});

test('derniers albums ajoutés : du plus récent au plus ancien, avec l’âge du relevé', async (t) => {
  const { lire } = await demarrer(t);
  const r = await lire(API + 'recents');
  assert.equal(r.statut, 200);
  assert.deepEqual(r.json.albums.map((a) => a.titre), ['Album réservé', 'Nuit de démonstration', 'Lumière d’essai']);
  assert.deepEqual(Object.keys(r.json.albums[0]).sort(), ['annee', 'artiste', 'artisteId', 'id', 'image', 'titre']);
  assert.match(r.entetes.get('x-releve-age') ?? '', /^\d+$/);
  assert.ok(Number(r.entetes.get('x-releve-cycle')) > 0);
});

test('visiteur : identifiants opaques, album et jaquette ouvrables, titre lisible, jeton jamais transmis', async (t) => {
  const { lire, appeler, plex } = await demarrer(t);
  const sans = { avecSession: false };
  const recents = await lire(PUB + 'recents', sans);
  assert.equal(recents.statut, 200);
  const album = recents.json.albums[1];
  assert.match(album.id, OPAQUE);
  assert.match(album.artisteId, OPAQUE);
  assert.equal((await appeler(PUB + 'images/' + album.id + '/petite', sans)).status, 200);
  assert.equal((await lire(PUB + 'albums/' + album.id, sans)).json.titres.length, 2);
  const liste = await lire(PUB + 'titres', sans);
  const piste = liste.json.titres[0];
  assert.match(piste.id, OPAQUE);
  assert.match(piste.albumId, OPAQUE);
  assert.equal((await appeler(PUB + 'titres/' + piste.id + '/flux', { ...sans, headers: { range: 'bytes=0-99' } })).status, 206);
  assert.match((await lire(PUB + 'aleatoire', sans)).json.titres[0].id, OPAQUE);
  assert.ok(![recents, liste].some((x) => JSON.stringify(x.json).includes(JETON)));
  assert.ok(plex.requetes.every((r) => !r.chemin.includes(JETON)));
});

test('nouvelles routes : GET et HEAD seulement, rien sans session ni module désactivé', async (t) => {
  const { appeler, origine, csrf, plex } = await demarrer(t);
  for (const route of ['titres', 'aleatoire', 'recents']) {
    assert.equal((await appeler(API + route, { method: 'HEAD' })).status, 200, route);
    assert.equal((await appeler(API + route, { avecSession: false })).status, 401, route);
    assert.equal((await appeler(API + route, { method: 'DELETE', headers: { origin: origine, 'x-csrf': csrf } })).status, 405, route);
    for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await appeler(PUB + route, { method, avecSession: false })).status, 405, route);
  }
  const desactive = await montage(t, { plex, env: { MODULES_DESACTIVES: 'musique' } });
  for (const route of ['titres', 'aleatoire', 'recents']) {
    assert.equal((await desactive.appeler(API + route)).status, 404, route);
    assert.equal((await desactive.appeler(PUB + route)).status, 404, route);
  }
});

test('Plex non configuré : le privé le dit, le public ne contacte rien', async (t) => {
  const { appeler } = await montage(t, {});
  assert.deepEqual(await (await appeler(API + 'recents')).json(), { etat: 'non-configure' });
  assert.equal((await appeler(PUB + 'recents', { avecSession: false })).status, 404);
});
