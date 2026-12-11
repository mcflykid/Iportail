// App Musique (#887) : vue « Titres », lecture aléatoire et derniers albums ajoutés — routes en lecture seule, bornées,
// sur un faux serveur Plex (données fictives).
import assert from 'node:assert/strict';
import test from 'node:test';
import { demarrerPlexFictif, JETON } from './plex-fictif.mjs';
import { lireJson, montage } from './montage.mjs';
import { creerModule } from '../module.mjs';

const API = '/admin/api/prive/musique/';
const PUB = '/api/musique/';
const OPAQUE = /^[A-Za-z0-9_-]{22}$/;
const noms = (r) => r.json.titres.map((t) => t.titre);

function fictif(titres, { autres = [], artistesPrincipaux, pistesDisponibles = () => true, vide = () => false, requetes = [], repondre } = {}) {
  const artistes = [[101, 'Les Lucioles Fictives'], [102, 'Ensemble Témoin'], [103, 'Soliste Fictif'], [104, 'Artiste Vide']]
    .map(([ratingKey, title]) => ({ ratingKey, type: 'artist', title }));
  const album = { ratingKey: 201, type: 'album', title: 'Lumière d’essai' };
  const pistes = titres.map((titre, i) => ({ ratingKey: 300 + i, type: 'track', ...titre }));
  const sections = [{ key: '3', type: 'artist', artistes: artistesPrincipaux ?? artistes, pistes,
    enfants: { 101: [album], 102: [], 103: [], 104: [], 201: pistes.filter(t => t.parentRatingKey === 201) } }, ...autres];
  const module = creerModule({ lireAccesPlex: () => ({ url: 'http://plex.test', jeton: JETON }), transport: () => async (adresse, { headers, signal }) => {
    assert.equal(headers['X-Plex-Token'], JETON);
    const url = new URL(adresse);
    assert.equal(url.origin, 'http://plex.test');
    if (url.pathname === '/library/sections') return Response.json({ MediaContainer: { Directory: sections.map(({ key, type }) => ({ key, type })) } });
    const sectionListe = /^\/library\/sections\/(\d+)\/all$/.exec(url.pathname)?.[1];
    const parent = /^\/library\/metadata\/(\d+)\/children$/.exec(url.pathname)?.[1];
    const section = sections.find(s => s.key === sectionListe || (parent && Object.hasOwn(s.enfants, parent)));
    if (!section) return new Response(null, { status: 404 });
    requetes.push(url);
    const reponse = await repondre?.(url, signal);
    if (reponse) return reponse;
    let conteneur;
    if (sectionListe) {
      const type = url.searchParams.get('type');
      assert.ok(['8', '10'].includes(type));
      if (type === '10' && !pistesDisponibles()) return new Response(null, { status: 503 });
      const liste = vide() ? [] : (type === '8' ? section.artistes : section.pistes);
      const debut = Number(url.searchParams.get('X-Plex-Container-Start'));
      const taille = Number(url.searchParams.get('X-Plex-Container-Size'));
      conteneur = { Metadata: liste.slice(debut, debut + taille), totalSize: liste.length };
    } else conteneur = { Metadata: section.enfants[parent] };
    return Response.json({ MediaContainer: { librarySectionID: Number(section.key), ...conteneur } });
  } });
  return async (chemin, headers = {}) => {
    const url = new URL(chemin, 'http://portail.test');
    const req = { method: 'GET', headers };
    let statut, json;
    const res = { writeHead(code) { statut = code; }, end(corps) { json = JSON.parse(corps); } };
    await (chemin.startsWith(PUB) ? module.servirPublic(req, res, url) : module.servir(req, res, url));
    return { statut, json };
  };
}

const artisteFictif = (ratingKey, title) => ({ ratingKey, type: 'artist', title });
const compilation = { ratingKey: 701, type: 'album', title: 'Compilation fictive' };
const pisteCreditee = { ratingKey: 702, type: 'track', title: 'Piste de compilation', originalTitle: 'Soliste Fictif',
  parentRatingKey: compilation.ratingKey, parentTitle: compilation.title, grandparentRatingKey: 703, grandparentTitle: 'Artistes variés' };
const seconde = (artistes = []) => ({ key: '4', type: 'artist', artistes, pistes: [pisteCreditee],
  enfants: { 701: [pisteCreditee], 704: [] } });

test('bibliothèque publique : deux lectures forcées relisent les artistes et les titres', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
  let vide = true;
  const requetes = [];
  const lire = fictif([
    { title: 'Premier signal', grandparentRatingKey: 101 },
    { title: 'Duo fictif', grandparentRatingKey: 102 },
    { title: 'Titre isolé', grandparentRatingKey: 103 },
  ], { vide: () => vide, requetes });
  const frais = { 'cache-control': 'no-cache' };
  const premiere = await lire(PUB + 'bibliotheque', frais);
  assert.equal(premiere.statut, 200);
  assert.deepEqual(premiere.json, { etat: 'pret', artistes: [], tronque: false });
  assert.deepEqual(requetes.map(u => u.searchParams.get('type')).sort(), ['10', '8']);

  vide = false;
  requetes.length = 0;
  const actualisee = await lire(PUB + 'bibliotheque', frais);
  assert.equal(actualisee.statut, 200);
  assert.deepEqual(actualisee.json.artistes.map(a => a.nom), ['Ensemble Témoin', 'Les Lucioles Fictives', 'Soliste Fictif']);
  assert.deepEqual(requetes.map(u => u.searchParams.get('type')).sort(), ['10', '8']);
  requetes.length = 0;
  assert.equal((await lire(PUB + 'titres')).json.total, 3);
  assert.deepEqual((await lire(PUB + 'bibliotheque')).json, actualisee.json);
  assert.deepEqual(requetes, []);
});

test('artistes : une panne du seul index des titres préserve la bibliothèque et les fiches', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
  const titres = [{ title: 'Premier signal', grandparentRatingKey: 101, parentRatingKey: 201 }];
  let disponible = true;
  const requetes = [];
  const options = { pistesDisponibles: () => disponible, requetes };
  const lire = fictif(titres, options);
  const premiere = await lire(API + 'bibliotheque');
  assert.equal(premiere.statut, 200);
  assert.deepEqual(premiere.json.artistes.map(a => a.id), ['101']);
  disponible = false;
  t.mock.timers.tick(31 * 60_000);
  const fraiche = { 'cache-control': 'no-cache' };
  const liste = await lire(API + 'bibliotheque', fraiche);
  assert.equal(liste.statut, 200);
  assert.deepEqual(liste.json.artistes.map(a => a.id), ['104', '102', '101', '103']);
  assert.deepEqual((await lire(API + 'bibliotheque')).json, liste.json);
  const fiche = await lire(API + 'artistes/101');
  assert.equal(fiche.statut, 200);
  assert.deepEqual(fiche.json.albums.map(a => a.id), ['201']);
  assert.deepEqual(noms(fiche), ['Premier signal']);
  assert.equal((await lire(API + 'albums/201')).statut, 200);

  const aFroid = fictif(titres, options);
  assert.equal((await aFroid(API + 'bibliotheque')).statut, 200);
  const sansIndex = await aFroid(API + 'artistes/101');
  assert.equal(sansIndex.statut, 200);
  assert.deepEqual(sansIndex.json.albums.map(a => a.id), ['201']);
  assert.deepEqual(noms(sansIndex), []);
  assert.equal(sansIndex.json.tronque, true);

  disponible = true;
  const lecturesIndex = () => requetes.filter(u => u.searchParams.get('type') === '10').length;
  const avant = lecturesIndex();
  t.mock.timers.tick(59_999);
  assert.deepEqual((await lire(API + 'bibliotheque', fraiche)).json, liste.json);
  assert.equal(lecturesIndex(), avant);
  t.mock.timers.tick(1);
  assert.deepEqual((await lire(API + 'bibliotheque', fraiche)).json, premiere.json);
  assert.equal(lecturesIndex(), avant + 1);
});

test('artistes : un crédit interbibliothèques unique garde la section du titre et écarte les homonymes', async () => {
  const homonyme = artisteFictif(704, 'Soliste Fictif');
  const lire = fictif([], { autres: [seconde()] });
  for (const base of [API, PUB]) {
    const liste = await lire(base + 'bibliotheque');
    assert.deepEqual(liste.json.artistes.map(a => a.nom), ['Soliste Fictif']);
    const fiche = await lire(base + 'artistes/' + liste.json.artistes[0].id);
    assert.deepEqual(noms(fiche), [pisteCreditee.title]);
    assert.deepEqual(fiche.json.apparitions.map(a => a.titre), [compilation.title]);
    assert.equal(fiche.json.titres[0].albumId, fiche.json.apparitions[0].id);
    const album = await lire(base + 'albums/' + fiche.json.apparitions[0].id);
    assert.equal(album.statut, 200);
    assert.equal(album.json.titres[0].id, fiche.json.titres[0].id);
  }
  const ambigu = fictif([], { autres: [seconde([homonyme])] });
  const liste = await ambigu(API + 'bibliotheque');
  assert.equal(liste.json.artistes.some(a => a.id === '103'), false);
});

test('artistes : une fiche cherche dans sa section si les 30 000 premiers titres viennent d’ailleurs', async () => {
  const nombreux = Array.from({ length: 30_001 }, (_, i) => ({ ratingKey: 10_000 + i, title: 'Piste fictive' }));
  const requetes = [];
  const lire = fictif(nombreux, { autres: [seconde([artisteFictif(704, 'Soliste Fictif')])], requetes });
  assert.equal((await lire(API + 'titres')).json.tronque, true);
  assert.equal((await lire(API + 'bibliotheque')).statut, 200);
  assert.equal(requetes.some(u => u.pathname.endsWith('/4/all') && u.searchParams.get('type') === '10'), false);
  const fiche = await lire(API + 'artistes/704');
  assert.equal(fiche.statut, 200);
  assert.deepEqual(noms(fiche), [pisteCreditee.title]);
  assert.deepEqual(fiche.json.apparitions.map(a => a.titre), [compilation.title]);
  assert.equal(requetes.filter(u => u.pathname.endsWith('/4/all') && u.searchParams.get('type') === '10').length, 1);
});

test('artistes : le parcours s’arrête à onze pages même si aucune entrée n’est affichée', async () => {
  const requetes = [];
  const artistesPrincipaux = Array.from({ length: 10_000 }, (_, i) => artisteFictif(1000 + i, 'Artiste fictif ' + i));
  const lire = fictif([], { artistesPrincipaux, requetes });
  const liste = await lire(API + 'bibliotheque');
  assert.equal(liste.statut, 200);
  assert.deepEqual(liste.json.artistes, []);
  assert.equal(requetes.filter(u => u.searchParams.get('type') === '8').length, 11);
  assert.equal(liste.json.tronque, true);
});

test('artistes : compilation par le crédit du titre, titres isolés et albums propres', async () => {
  const album = { grandparentRatingKey: 101, grandparentTitle: 'Les Lucioles Fictives', parentRatingKey: 201, parentTitle: 'Lumière d’essai' };
  const lire = fictif([
    { title: 'Premier signal', ...album },
    { title: 'Duo fictif', originalTitle: 'Ensemble Témoin', ...album },
    { title: 'Reprise fictive', originalTitle: 'Ensemble Témoin', ...album },
    { title: 'Titre isolé', originalTitle: 'Soliste Fictif' },
  ]);
  for (const base of [API, PUB]) {
    const bibliotheque = await lire(base + 'bibliotheque');
    assert.equal(bibliotheque.statut, 200);
    const artistes = Object.fromEntries(bibliotheque.json.artistes.map(a => [a.nom, a.id]));
    const ensemble = await lire(base + 'artistes/' + artistes['Ensemble Témoin']);
    assert.equal(ensemble.statut, 200);
    assert.deepEqual(ensemble.json.albums, []);
    assert.deepEqual(ensemble.json.apparitions?.map(a => a.titre), ['Lumière d’essai']);
    assert.deepEqual(noms(ensemble), ['Duo fictif', 'Reprise fictive']);
    assert.equal(ensemble.json.totalTitres, 2);
    assert.equal((await lire(base + 'albums/' + ensemble.json.apparitions[0].id)).statut, 200);
    const soliste = await lire(base + 'artistes/' + artistes['Soliste Fictif']);
    assert.deepEqual(soliste.json.albums, []);
    assert.deepEqual(soliste.json.apparitions, []);
    assert.deepEqual(noms(soliste), ['Titre isolé']);
    const lucioles = await lire(base + 'artistes/' + artistes['Les Lucioles Fictives']);
    assert.deepEqual(lucioles.json.albums.map(a => a.titre), ['Lumière d’essai']);
    assert.deepEqual(lucioles.json.apparitions, []);
    assert.deepEqual(noms(lucioles), ['Premier signal']);
    assert.equal(artistes['Artiste Vide'], undefined);
    if (base === PUB) assert.ok(ensemble.json.titres.every(titre => OPAQUE.test(titre.id)));
  }
});

test('artistes : un parent Plex de titres crédités ailleurs doit avoir un album pour rester listé', async () => {
  const requetes = [];
  const lire = fictif([
    { title: 'Piste fictive de compilation', originalTitle: 'Ensemble Témoin',
      grandparentRatingKey: 101, grandparentTitle: 'Les Lucioles Fictives', parentRatingKey: 201, parentTitle: 'Lumière d’essai' },
    { title: 'Piste fictive orpheline', originalTitle: 'Ensemble Témoin',
      grandparentRatingKey: 104, grandparentTitle: 'Artiste Vide', parentRatingKey: 209, parentTitle: 'Album fictif orphelin' },
  ], { requetes });

  const liste = await lire(API + 'bibliotheque');
  assert.equal(liste.statut, 200);
  assert.deepEqual(liste.json.artistes.map(a => a.id), ['102', '101']);
  assert.deepEqual(requetes.filter(u => u.pathname.endsWith('/children')).map(u => u.pathname), [
    '/library/metadata/101/children', '/library/metadata/104/children',
  ]);
  const compilationPropre = await lire(API + 'artistes/101');
  assert.deepEqual(compilationPropre.json.albums.map(a => a.id), ['201']);
  assert.deepEqual(noms(compilationPropre), []);
  const interprete = await lire(API + 'artistes/102');
  assert.deepEqual(noms(interprete), ['Piste fictive de compilation', 'Piste fictive orpheline']);
  const ficheVide = await lire(API + 'artistes/104');
  assert.equal(ficheVide.statut, 200);
  assert.deepEqual([ficheVide.json.albums, ficheVide.json.apparitions, ficheVide.json.titres], [[], [], []]);

  requetes.length = 0;
  for (const base of [API, PUB]) {
    const bibliotheque = await lire(base + 'bibliotheque');
    assert.deepEqual(bibliotheque.json.artistes.map(a => a.nom), liste.json.artistes.map(a => a.nom));
  }
  assert.deepEqual(requetes, []);
});

test('artistes : les vérifications d’albums laissent une réponse avant les 15 s du navigateur', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    const controle = new AbortController();
    setTimeout(() => controle.abort(), ms);
    return controle.signal;
  });
  const attendre = (ms, signal) => new Promise((resoudre, rejeter) => {
    const minuteur = setTimeout(resoudre, ms);
    signal.addEventListener('abort', () => { clearTimeout(minuteur); rejeter(signal.reason); }, { once: true });
  });
  const pistes = [101, 102, 103, 104].map(grandparentRatingKey => ({ title: 'Piste fictive',
    grandparentRatingKey, grandparentTitle: 'Collectif fictif', originalTitle: 'Autre interprète fictif' }));
  const lire = fictif(pistes, { async repondre(url, signal) {
    if (url.searchParams.get('type') === '10') await attendre(3000, signal);
    if (url.pathname.endsWith('/children')) {
      await attendre(4000, signal);
      return Response.json({ MediaContainer: { Metadata: [] } });
    }
  } });
  let reponse;
  const lecture = lire(API + 'bibliotheque').then(resultat => { reponse = resultat; });
  for (const ms of [3000, 4000, 4000, 3999]) {
    await new Promise(setImmediate);
    t.mock.timers.tick(ms);
  }
  await new Promise(setImmediate);
  const avantAbandon = reponse;
  for (const ms of [1, 4000, 4000]) {
    t.mock.timers.tick(ms);
    await new Promise(setImmediate);
  }
  await lecture;
  assert.equal(avantAbandon?.statut, 200);
  assert.deepEqual(avantAbandon.json.artistes.map(a => a.id), ['104', '103']);
});

const pisteOrpheline = { title: 'Piste fictive orpheline', originalTitle: 'Ensemble Témoin',
  grandparentRatingKey: 104, grandparentTitle: 'Artiste Vide' };

test('artistes : une actualisation remplace la fiche vide par les albums trouvés', async () => {
  let albumDisponible = false;
  const lire = fictif([pisteOrpheline], { repondre(url) {
    if (albumDisponible && url.pathname === '/library/metadata/104/children') {
      return Response.json({ MediaContainer: { librarySectionID: 3,
        Metadata: [{ ratingKey: 209, type: 'album', title: 'Album fictif retrouvé' }] } });
    }
  } });
  assert.equal((await lire(API + 'titres')).statut, 200);
  const chemin = API + 'artistes/104';
  assert.deepEqual((await lire(chemin)).json.albums, []);

  albumDisponible = true;
  const liste = await lire(PUB + 'bibliotheque', { 'cache-control': 'no-cache' });
  assert.ok(liste.json.artistes.some(a => a.nom === 'Artiste Vide'));
  assert.deepEqual((await lire(chemin)).json.albums.map(a => a.id), ['209']);
});

test('artistes : une vérification d’albums en échec est retentée avant l’expiration du catalogue', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  let enPanne = true;
  const requetes = [];
  const lire = fictif([pisteOrpheline], { requetes, repondre(url) {
    if (enPanne && url.pathname === '/library/metadata/104/children') return new Response(null, { status: 503 });
  } });
  const chemin = API + 'bibliotheque';
  assert.deepEqual((await lire(chemin)).json.artistes.map(a => a.id), ['104', '102']);
  enPanne = false;
  requetes.length = 0;
  assert.deepEqual((await lire(chemin)).json.artistes.map(a => a.id), ['104', '102']);
  assert.deepEqual(requetes, []);
  assert.deepEqual((await lire(API + 'artistes/104')).json.albums, []);

  t.mock.timers.tick(10_000);
  assert.deepEqual((await lire(chemin)).json.artistes.map(a => a.id), ['102']);
  assert.equal(requetes.filter(u => u.searchParams.get('type') === '10').length, 0);
});

test('artistes : titres paginés, artiste vide exclu, position invalide refusée', async () => {
  const lire = fictif(Array.from({ length: 106 }, (_, i) => ({
    title: 'Piste fictive ' + (i + 1), grandparentRatingKey: 101, grandparentTitle: 'Les Lucioles Fictives',
  })));
  const bibliotheque = await lire(API + 'bibliotheque');
  assert.deepEqual(bibliotheque.json.artistes.map(a => a.nom), ['Les Lucioles Fictives']);
  const chemin = API + 'artistes/101';
  const premier = await lire(chemin);
  const suivant = await lire(chemin + '?debut=100');
  assert.equal(premier.json.totalTitres, 106);
  assert.equal(premier.json.suivant, 100);
  assert.equal(premier.json.titres.length, 100);
  assert.equal(suivant.json.precedent, 0);
  assert.equal(suivant.json.suivant, null);
  assert.equal(suivant.json.titres.length, 6);
  assert.equal(new Set([...premier.json.titres, ...suivant.json.titres].map(titre => titre.id)).size, 106);
  assert.equal((await lire(chemin + '?debut=-1')).statut, 404);
});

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

test('grande bibliothèque publique : deux actualisations conservent artistes, pagination et tirage bornés', async () => {
  const nombreux = Array.from({ length: 30_001 }, (_, i) => ({ ratingKey: 10_000 + i,
    title: 'Piste fictive ' + i, grandparentRatingKey: 101, parentRatingKey: 201 }));
  const lire = fictif(nombreux);
  const artistes = async () => (await lire(PUB + 'bibliotheque', { 'cache-control': 'no-cache' })).json.artistes;
  const premiere = await artistes();
  assert.ok(premiere.some(a => a.nom === 'Les Lucioles Fictives'));
  assert.ok(premiere.every(a => OPAQUE.test(a.id)));
  assert.deepEqual(await artistes(), premiere);
  const page = (await lire(PUB + 'titres?debut=29900')).json;
  assert.equal(page.total, 30_000);
  assert.equal(page.tronque, true);
  assert.equal(page.titres.length, 100);
  assert.equal((await lire(PUB + 'titres?debut=30000')).json.titres.length, 0);
  const tirage = (await lire(PUB + 'aleatoire')).json.titres;
  assert.equal(tirage.length, 500);
  assert.equal(new Set(tirage.map(t => t.id)).size, 500);
  assert.ok(tirage.every(t => OPAQUE.test(t.id)));
});
