import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSondeVpn } from '../server/prive/sources/vpn.js';
import { creerSources, versPublic } from '../server/sources/index.js';
import { DELAIS_TAUTULLI } from '../server/sources/tautulli.js';
import { viaMemoire } from './maison-http-memoire.mjs';

const CLE = 'cle-fictive-pour-tests';
const IMAGE = Buffer.from([255, 216, 255, 217]);

async function dossier(t) {
  const chemin = await mkdtemp(join(tmpdir(), 'nexus-sources-'));
  t.after(() => rm(chemin, { recursive: true, force: true }));
  return chemin;
}

async function fauxService(t, repondre) {
  const fichier = join(await dossier(t), 'cle');
  await writeFile(fichier, CLE);
  const appels = [];
  const serveur = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    appels.push({ url, methode: req.method, entetes: req.headers });
    const donnees = repondre(url, res);
    if (donnees !== undefined) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(donnees));
    }
  });
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  t.after(() => new Promise((resolve) => {
    serveur.close(resolve);
    serveur.closeAllConnections();
  }));
  return { adresse: 'http://127.0.0.1:' + serveur.address().port, fichier, appels };
}

test('la démonstration reste disponible par source et les noms inconnus sont refusés', async () => {
  const sources = creerSources({ env: {} });
  for (const nom of ['lecture', 'sorties', 'disques', 'classement', 'historique']) {
    assert.equal((await sources.lire(nom)).demo, true);
  }
  assert.equal((await sources.lire('historique')).jours.length, 364);
  await assert.rejects(sources.lire('vpn'), { statut: 404 });
  await assert.rejects(sources.lire('constructor'), { statut: 404 });
  assert.equal(await sources.image('f'.repeat(24)), null);
});

test('Lecture Plex relit les accès après leur ajout et oublie le cache après leur retrait', async (t) => {
  const plex = await fauxService(t, () => ({
    MediaContainer: { Metadata: [{ title: 'Lecture fictive', Player: { state: 'playing' } }] },
  }));
  const env = {};
  const sources = creerSources({ env });
  assert.equal((await sources.lireLecturePrivee()).demo, true);
  Object.assign(env, { PLEX_URL: plex.adresse, PLEX_TOKEN_FILE: plex.fichier });
  const lecture = await sources.lireLecturePrivee();
  assert.equal(lecture.demo, false);
  assert.equal(lecture.lectures[0].titre, 'Lecture fictive');
  assert.equal((await sources.lire('lecture')).lectures[0].titre, 'Lecture fictive');
  assert.equal(plex.appels.length, 1);
  delete env.PLEX_URL;
  delete env.PLEX_TOKEN_FILE;
  assert.equal((await sources.lireLecturePrivee()).demo, true);
});

test('une panne DNS est reconnaissable dans le journal sans exposer l’adresse ni le jeton', async (t) => {
  const parasite = 'secret-et-adresse-fictifs';
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError(parasite, { cause: Object.assign(new Error(parasite), { code: 'ENOTFOUND' }) });
  });
  const messages = [];
  const sources = creerSources({ env: { PLEX_URL: 'http://plex.example.test', PLEX_TOKEN: parasite },
    journal: message => messages.push(message) });
  await assert.rejects(sources.lireLecturePrivee(), { statut: 503 });
  await assert.rejects(sources.lireLecturePrivee(), { statut: 503 });
  assert.equal(messages.length, 1);
  assert.match(messages[0], /widget_dns/);
  assert.doesNotMatch(messages[0], /secret-et-adresse-fictifs|example\.test/);
});

test('les diagnostics de certificats distinguent le nom de la chaîne sans divulguer les détails', async () => {
  const { diagnosticPanneWidget } = await import('../server/journal-technique.js');
  const detail = 'jeton-fictif service.example.invalid';
  const cas = [
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'widget_tls_nom'],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'widget_tls_chaine'],
    ['CERT_HAS_EXPIRED', 'widget_tls_expire'],
  ];
  for (const [code, diagnostic] of cas) {
    const erreur = new Error(detail, { cause: Object.assign(new Error(detail), { code }) });
    const ligne = diagnosticPanneWidget(erreur);
    assert.equal(ligne.split(' · ')[0], diagnostic);
    assert.ok(!ligne.includes(detail));
  }
});

test('Plex borne les données publiques et réutilise lectures et miniatures en cache', async (t) => {
  const plex = await fauxService(t, (url, res) => {
    if (url.pathname === '/photo/:/transcode') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(IMAGE);
      return;
    }
    return { MediaContainer: { Metadata: [
      { type: 'episode', title: 'É'.repeat(161), grandparentTitle: 'Série', parentIndex: 2, index: 4, viewOffset: 300, duration: 200,
        Player: { state: 'paused', address: '192.0.2.10' }, thumb: '/library/metadata/41/thumb/42', key: '/interne' },
      { title: 'Film', year: 2024, Player: { state: 'playing' }, thumb: 'http://127.0.0.1/image' },
      { title: CLE, Player: { state: 'playing' } },
      { title: 'Autre', Player: { state: 'stopped' } },
    ] } };
  });
  const sources = creerSources({ env: { PLEX_URL: plex.adresse, PLEX_TOKEN_FILE: plex.fichier } });
  const [resultat, autre] = await Promise.all([sources.lire('lecture'), sources.lire('lecture')]);
  assert.deepEqual(resultat, autre);
  assert.equal(resultat.demo, false);
  assert.equal(resultat.lectures.length, 2);
  const [session, film] = resultat.lectures;
  assert.equal(session.titre.length, 160);
  assert.equal(session.sousTitre, 'S2 · É4');
  assert.equal(session.etat, 'pause');
  assert.equal(session.progression, 100);
  assert.match(session.imageId, /^[a-f0-9]{24}$/);
  assert.deepEqual(film, { titre: 'Film', sousTitre: '', annee: 2024, etat: 'lecture', mode: 'direct', progression: 0, imageId: null });
  assert.equal(await sources.image('f'.repeat(24)), null);
  assert.equal(plex.appels.length, 1);
  const images = await Promise.all([sources.image(session.imageId), sources.image(session.imageId)]);
  assert.deepEqual(images, Array(2).fill({ octets: IMAGE, type: 'image/jpeg' }));
  assert.deepEqual(await sources.image(session.imageId), images[0]);
  assert.equal(plex.appels.length, 2);
  assert.equal(plex.appels[0].url.pathname, '/status/sessions');
  assert.equal(plex.appels[1].url.searchParams.get('url'), '/library/metadata/41/thumb/42');
  assert.ok(plex.appels.every(({ methode, entetes }) => methode === 'GET' && entetes['x-plex-token'] === CLE));
});

test('Plex expose les détails de lecture et partage la même collecte pour le public et le privé', async (t) => {
  const plex = await fauxService(t, (url, res) => {
    if (url.pathname === '/photo/:/transcode') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(IMAGE);
      return;
    }
    return { MediaContainer: { Metadata: [
      { type: 'movie', title: 'Film', year: '2026', duration: 7_200_000, viewOffset: 4_896_000,
        Player: { state: 'playing', title: 'Télévision ' + 'x'.repeat(50), address: '192.0.2.10' },
        User: { title: 'Profil fictif' }, Media: [{ videoResolution: '720', bitrate: 1000 },
          { selected: true, videoResolution: '1080', bitrate: '12000' }],
        art: '/library/metadata/41/art/1' },
      { type: 'episode', title: 'Épisode', grandparentTitle: 'Série', parentIndex: '2', index: 5,
        duration: 3_600_000, viewOffset: 1_200_000, art: '/library/metadata/42/art/2',
        grandparentArt: '/library/metadata/43/art/3', thumb: '/library/metadata/42/thumb/2',
        Media: [{ videoResolution: '4k', bitrate: 18_000 }], TranscodeSession: { height: 720 },
        Session: { bandwidth: 3500 }, User: { title: CLE },
        Player: { state: 'paused', title: 'boitier.maison.internal', product: 'Lecteur de recette' } },
      { type: 'movie', title: 'Autre film', duration: 120_000, viewOffset: 121_000,
        Player: { state: 'buffering' }, height: 2160, bitrate: 2000, art: 'https://plex.internal/image' },
    ] } };
  });
  const sources = creerSources({ env: { PLEX_URL: plex.adresse, PLEX_TOKEN_FILE: plex.fichier } });
  const [publicD, prive] = await Promise.all([sources.lire('lecture'), sources.lireLecturePrivee()]);
  assert.equal(plex.appels.length, 1);
  assert.equal(publicD.flux, 3);
  assert.equal(publicD.debitTotal, 17_500);
  const [direct, episode, sansArt] = prive.lectures;
  assert.deepEqual(direct, {
    titre: 'Film', sousTitre: '', annee: 2026, progression: 68, restant: 39, etat: 'lecture',
    resolution: '1080p', mode: 'direct', debit: 12_000, utilisateur: 'Profil fictif',
    appareil: ('Télévision ' + 'x'.repeat(50)).slice(0, 40), imageId: direct.imageId, fond: direct.fond,
  });
  assert.match(direct.imageId, /^[a-f0-9]{24}$/);
  assert.match(direct.fond, /^[a-f0-9]{24}$/);
  assert.notEqual(direct.imageId, direct.fond, 'une même source peut avoir deux formats d’image');
  assert.deepEqual(episode, {
    titre: 'Série · Épisode', sousTitre: 'S2 · É5', progression: 33, restant: 40,
    etat: 'pause', resolution: '720p', mode: 'transcodage', debit: 3500,
    appareil: 'Lecteur de recette', imageId: episode.imageId, fond: episode.fond,
  });
  assert.deepEqual(sansArt, {
    titre: 'Autre film', sousTitre: '', progression: 100, restant: 0, etat: 'lecture',
    resolution: '4K', mode: 'direct', debit: 2000, imageId: null,
  });
  assert.deepEqual(publicD, versPublic(prive));
  const projection = versPublic({ ...prive, inconnu: plex.adresse,
    lectures: [{ ...direct, futurChampPrive: CLE }] });
  assert.deepEqual(projection, { ...publicD, lectures: [publicD.lectures[0]] });
  assert.doesNotMatch(JSON.stringify(publicD), /appareil|utilisateur|Profil fictif|Télévision|Lecteur de recette/);
  assert.doesNotMatch(JSON.stringify(prive), /cle-fictive|192\.0\.2|\/library\/metadata|\.internal/);

  const images = await Promise.all([sources.image(direct.imageId), sources.image(direct.fond),
    sources.image(episode.fond), sources.image(episode.fond)]);
  assert.deepEqual(images, Array(4).fill({ octets: IMAGE, type: 'image/jpeg' }));
  await sources.image(episode.fond);
  const dimensions = plex.appels.slice(1).map(({ url }) => {
    const { searchParams: p } = url;
    return [p.get('url'), p.get('width'), p.get('height')].join(' ');
  }).sort();
  assert.deepEqual(dimensions, [
    '/library/metadata/41/art/1 320 480', '/library/metadata/41/art/1 960 540', '/library/metadata/43/art/3 960 540',
  ]);
  assert.ok(plex.appels.every(({ entetes, url }) => entetes['x-plex-token'] === CLE && !url.search.includes(CLE)));
});

test('Plex distingue repos, débits inconnus et flux de démonstration', async (t) => {
  const plex = await fauxService(t, () => ({ MediaContainer: { size: 0 } }));
  const reel = creerSources({ env: { PLEX_URL: plex.adresse, PLEX_TOKEN: CLE } });
  assert.deepEqual(await reel.lire('lecture'), { demo: false, flux: 0, debitTotal: 0, lectures: [] });
  const demo = await creerSources({ env: {} }).lire('lecture');
  assert.deepEqual(demo, { demo: true, flux: 1, debitTotal: 12_000, lectures: [{
    titre: 'Film d’exemple', sousTitre: '', annee: 2026, progression: 68, restant: 39,
    etat: 'lecture', resolution: '1080p', mode: 'direct', debit: 12_000, imageId: null,
  }] });
});

test('les fonds Plex partagent les limites d’image et le cache des échecs', async (t) => {
  const plex = await fauxService(t, (url, res) => {
    if (url.pathname === '/photo/:/transcode') {
      if (url.searchParams.get('url').includes('/51/')) {
        res.writeHead(200, { 'Content-Type': 'image/gif' }).end(IMAGE);
      } else {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': 768 * 1024 + 1 });
        res.end(Buffer.alloc(768 * 1024 + 1));
      }
      return;
    }
    return { MediaContainer: { Metadata: [51, 52].map((id) => ({
      title: 'Film ' + id, art: '/library/metadata/' + id + '/art', Player: { state: 'playing' },
    })) } };
  });
  const sources = creerSources({ env: { PLEX_URL: plex.adresse, PLEX_TOKEN: CLE } });
  const { lectures } = await sources.lire('lecture');
  for (const { fond } of lectures) {
    assert.match(fond, /^[a-f0-9]{24}$/);
    assert.equal(await sources.image(fond), null);
    assert.equal(await sources.image(fond), null);
  }
  assert.equal(plex.appels.length, 3);
});

test('Sonarr et Radarr fusionnent les prochaines sorties et filtrent les champs privés', async (t) => {
  const sonarr = await fauxService(t, () => [
    { airDateUtc: '2026-11-25T20:00:00Z', seasonNumber: 1, episodeNumber: 2,
      title: 'https://interne.invalid/episode', series: { title: 'Série de test' } },
    { airDateUtc: '2026-11-25T20:00:00Z', seasonNumber: 1, episodeNumber: 3,
      title: 'Épisode', series: { title: 'Série de test' } },
  ]);
  const radarr = await fauxService(t, () => [
    { title: 'Film de test', inCinemas: '2026-11-24T00:00:00Z', digitalRelease: '2026-11-26' },
    { title: '/mnt/prive/film', inCinemas: '2026-11-24' },
    { title: 'Date ancienne', inCinemas: '2025-11-24' },
    ...Array.from({ length: 8 }, (_, index) => ({ title: 'Film ' + index, inCinemas: '2026-12-01' })),
  ]);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-23T15:00:00Z') });
  const sources = creerSources({ env: { SONARR_URL: sonarr.adresse, SONARR_API_KEY_FILE: sonarr.fichier,
    RADARR_URL: radarr.adresse, RADARR_API_KEY_FILE: radarr.fichier } });
  const resultat = await sources.lire('sorties');
  assert.equal(resultat.demo, false);
  assert.equal(resultat.elements.length, 6);
  assert.deepEqual(resultat.elements.slice(0, 3), [
    { date: '2026-11-24', heure: '', titre: 'Film de test', detail: 'Au cinéma', type: 'film' },
    { date: '2026-11-25', heure: '21 h', titre: 'Série de test', detail: 'S1 · É2–3', type: 'serie' },
    { date: '2026-11-26', heure: '', titre: 'Film de test', detail: 'En numérique', type: 'film' },
  ]);
  assert.equal(sonarr.appels[0].url.searchParams.get('includeSeries'), 'true');
  assert.equal(radarr.appels[0].entetes['x-api-key'], CLE);
});

test('la sonde de supervision lit uniquement l’état Gluetun, y compris en text/plain', async (t) => {
  const appels = [];
  const reponses = ['running', 'stopped', 'starting', null];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    appels.push(new URL(url).pathname);
    assert.equal(new Headers(options.headers).get('x-api-key'), CLE);
    const status = reponses.shift();
    return new Response(JSON.stringify({ status, public_ip: '203.0.113.7' }), {
      headers: { 'content-type': 'text/plain' },
    });
  });
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  assert.equal(creerSondeVpn({}, () => {}), null);
  const lire = creerSondeVpn({ GLUETUN_URL: 'http://service.invalid', GLUETUN_API_KEY: CLE }, () => {});
  for (const etat of ['securise', 'coupe', 'inconnu']) {
    assert.deepEqual(await lire(), { etat });
    t.mock.timers.tick(30_000);
  }
  await assert.rejects(lire(), { statut: 503 });
  assert.deepEqual(appels, Array(4).fill('/v1/vpn/status'));
});

test('la sonde Gluetun bloque les redirections et borne la durée du cache', async (t) => {
  const journal = [];
  const appel = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.redirect, 'error');
    if (appel.mock.callCount() === 0) return new Response(null, { status: 302, headers: { Location: 'http://cible.invalid/' + CLE } });
    return Response.json({ status: 'stopped' });
  });
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const lire = creerSondeVpn({ GLUETUN_URL: 'http://service.invalid', GLUETUN_API_KEY: CLE }, (message) => journal.push(message));
  const resultats = await Promise.allSettled([lire(), lire()]);
  assert.ok(resultats.every((res) => res.status === 'rejected' && res.reason.statut === 503));
  t.mock.timers.tick(29_999);
  await assert.rejects(lire(), { statut: 503 });
  assert.equal(appel.mock.callCount(), 1);
  assert.deepEqual(journal, ['Source Gluetun indisponible']);
  t.mock.timers.tick(1);
  assert.deepEqual(await lire(), { etat: 'coupe' });
  t.mock.timers.tick(29999);
  await lire();
  assert.equal(appel.mock.callCount(), 2);
  t.mock.timers.tick(1);
  await lire();
  assert.equal(appel.mock.callCount(), 3);
});

test('Tautulli parcourt les pages une seule fois pour les deux widgets et agrège les dates à Paris', async (t) => {
  const secondes = (date) => Date.parse(date) / 1000;
  const pages = [
    [{ date: secondes('2026-02-02T16:00:00Z'), duration: 60, media_type: 'movie', title: 'Film', year: 2024 },
      { date: secondes('2026-10-31T22:59:59Z'), duration: 120, media_type: 'episode', grandparent_title: 'Série' }],
    [{ date: secondes('2026-10-31T23:00:00Z'), duration: 180, media_type: 'episode', grandparent_title: 'Série' },
      { date: secondes('2026-11-22T23:30:00Z'), duration: 3660, media_type: 'episode', grandparent_title: 'Série',
        grandparent_rating_key: '75', user: 'utilisateur privé' },
      { date: secondes('2026-11-23T13:00:00Z'), duration: 60, media_type: 'movie', title: CLE }],
  ];
  const tautulli = await fauxService(t, (url, res) => {
    if (url.pathname !== '/api/v2/') { res.writeHead(404).end(); return; }
    return { response: { result: 'success', data: { recordsFiltered: 5, data: pages[Number(url.searchParams.get('start')) / 2] } } };
  });
  const plex = await fauxService(t, (_url, res) => {
    res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(IMAGE);
  });
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-23T15:00:00Z') });
  const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY_FILE: tautulli.fichier,
    PLEX_URL: plex.adresse, PLEX_TOKEN_FILE: plex.fichier } });
  const [classement, historique, fevrier, octobre] = await Promise.all([
    sources.lire('classement'), sources.lire('historique'), sources.lire('classement', '2'), sources.lire('classement', '10'),
  ]);
  assert.equal(classement.mois, 'novembre 2026');
  assert.equal(classement.numero, 11);
  assert.equal(classement.elements.length, 1);
  assert.deepEqual(classement.elements[0], { rang: 1, titre: 'Série', detail: 'Série · 1 h 4 min',
    imageId: classement.elements[0].imageId });
  assert.match(classement.elements[0].imageId, /^[a-f0-9]{24}$/);
  assert.deepEqual(await sources.image(classement.elements[0].imageId), { octets: IMAGE, type: 'image/jpeg' });
  assert.equal(historique.jours.length, 364);
  assert.equal(historique.total, 5);   // la lecture de février entre dans les 12 mois glissants
  assert.deepEqual(historique.jours.at(-1), { date: '2026-11-23', minutes: 62, lectures: 2 });
  assert.deepEqual(historique.jours.at(-2), { date: '2026-11-22', minutes: 0, lectures: 0 });
  assert.deepEqual(fevrier, { demo: false, mois: 'février 2026', numero: 2,
    elements: [{ rang: 1, titre: 'Film', detail: 'Film · 1 min', imageId: null }] });
  assert.deepEqual(octobre, { demo: false, mois: 'octobre 2026', numero: 10,
    elements: [{ rang: 1, titre: 'Série', detail: 'Série · 2 min', imageId: null }] });
  assert.deepEqual(await sources.lire('classement', '1'), { demo: false, mois: 'janvier 2026', numero: 1, elements: [] });
  await assert.rejects(sources.lire('classement', '12'), { statut: 404 });
  assert.doesNotMatch(JSON.stringify({ classement, fevrier, octobre }), new RegExp(CLE + '|utilisateur privé'));
  t.mock.timers.tick(599_999);   // l'historique Tautulli est gardé 10 minutes
  assert.deepEqual(await sources.lire('classement', '2'), fevrier);
  assert.equal(tautulli.appels.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual(await sources.lire('classement', '2'), fevrier);   // réponse immédiate avec la valeur gardée...
  for (let i = 0; i < 100 && tautulli.appels.length < 4; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(tautulli.appels.length, 4);                           // ...pendant que la collecte est renouvelée en arrière-plan
  assert.ok(tautulli.appels.every(({ url, entetes }) => url.searchParams.get('cmd') === 'get_history'
    && !url.searchParams.has('apikey') && entetes['x-api-key'] === CLE));
});

test('le classement et la démonstration passent à janvier à minuit à Paris, même avec un cache chaud', async (t) => {
  const lignes = [
    { date: Date.parse('2026-12-31T22:59:50Z') / 1000, duration: 60, media_type: 'movie', title: 'Décembre' },
    { date: Date.parse('2026-12-31T23:00:00Z') / 1000, duration: 180, media_type: 'movie', title: 'Janvier' },
  ];
  const tautulli = await fauxService(t, () => ({ response: { result: 'success', data: { recordsFiltered: 2, data: lignes } } }));
  const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE } });
  const demo = creerSources({ env: {} });
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T22:59:59Z') });
  const decembre = await sources.lire('classement');
  assert.equal(decembre.mois, 'décembre 2026');
  assert.deepEqual(decembre.elements.map(({ titre }) => titre), ['Décembre']);
  assert.equal((await demo.lire('classement')).numero, 12);
  assert.equal((await demo.lire('classement', '10')).mois, 'octobre 2026');

  t.mock.timers.tick(1000);
  const janvier = await sources.lire('classement');
  assert.equal(janvier.mois, 'janvier 2027');
  assert.deepEqual(janvier.elements.map(({ titre }) => titre), ['Janvier']);
  assert.equal((await demo.lire('classement')).numero, 1);
  assert.equal((await demo.lire('classement')).mois, 'janvier 2027');
  assert.equal(tautulli.appels.length, 2);
  for (const source of [sources, demo]) {
    for (const arg of ['12', '02', '0', 'nexus']) await assert.rejects(source.lire('classement', arg), { statut: 404 });
  }
});

test('les disques Serveur sont lus depuis Beszel sans identifiants ni volumes RAID', async (t) => {
  const fichier = join(await dossier(t), 'beszel.db');
  const db = new DatabaseSync(fichier);
  db.exec(`
    CREATE TABLE systems (id TEXT, status TEXT);
    CREATE TABLE smart_devices (id TEXT, system TEXT, type TEXT, state TEXT, temp REAL);
    INSERT INTO systems VALUES ('systeme-prive', 'up');
    INSERT INTO smart_devices VALUES ('serie-privee', 'systeme-prive', 'sat', 'PASSED', 35),
      ('serie-privee-2', 'systeme-prive', 'sat', 'FAILED', 48),
      ('serie-privee-3', 'systeme-prive', 'sat', '', NULL),
      ('raid-prive', 'systeme-prive', 'mdraid', 'OK', 36);
  `);
  db.close();
  const sources = creerSources({ env: { BESZEL_DB: fichier } });
  assert.deepEqual(await sources.lire('disques', 'nexus'), { demo: false, nom: 'Serveur', baies: [
    { numero: 1, etat: 'ok', nom: null, temperature: 35 }, { numero: 2, etat: 'erreur', nom: null, temperature: 48 },
    { numero: 3, etat: 'attention', nom: null, temperature: null },
  ] });
  assert.equal((await sources.lire('disques', 'synology')).demo, true);
  await assert.rejects(sources.lire('disques', '../beszel'), { statut: 404 });
});

test('les données et images sont accessibles par les routes publiques prévues', async (t) => {
  const plex = await fauxService(t, (url, res) => {
    if (url.pathname === '/photo/:/transcode') {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(IMAGE);
      return;
    }
    return { MediaContainer: { Metadata: [
            { title: 'Film', thumb: '/library/metadata/42/thumb/1', User: { title: 'Profil de recette' },
        Player: { state: 'playing', title: 'Télévision de recette', address: '192.0.2.1' } },
    ] } };
  });
  const app = creerApplication({ dossierDonnees: await dossier(t), journal() {},
    env: { PLEX_URL: plex.adresse, PLEX_TOKEN_FILE: plex.fichier } });
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  t.after(() => new Promise((resolve) => app.publique.close(resolve)));
  const base = 'http://127.0.0.1:' + app.publique.address().port;
  const reponse = await fetch(base + '/api/widget/lecture');
  assert.equal(reponse.status, 200);
  const { demo, flux, debitTotal, lectures } = await reponse.json();
  assert.equal(demo, false);
  assert.equal(flux, 1);
  assert.equal(debitTotal, null);
  assert.deepEqual(lectures, [{ titre: 'Film', sousTitre: '', progression: 0, etat: 'lecture', mode: 'direct', imageId: lectures[0].imageId }]);
  const url = base + '/api/image/' + lectures[0].imageId;
  const image = await fetch(url);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), IMAGE);
  const entetes = await fetch(url, { method: 'HEAD' });
  assert.equal(entetes.headers.get('content-length'), String(IMAGE.length));
  assert.equal((await entetes.arrayBuffer()).byteLength, 0);
  assert.equal((await fetch(base + '/api/image/' + '0'.repeat(24))).status, 404);
  assert.equal(plex.appels.length, 3);   // un identifiant inconnu relit les listes (une fois, mises en cache) avant de répondre 404

  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-23T15:00:00Z') });
  const moisCourant = await fetch(base + '/api/widget/classement');
  assert.equal((await moisCourant.json()).numero, 11);
  const moisPasse = await fetch(base + '/api/widget/classement/10');
  assert.equal(moisPasse.status, 200);
  assert.equal((await moisPasse.json()).mois, 'octobre 2026');
  assert.equal((await fetch(base + '/api/widget/classement/12')).status, 404);
});

test('#946 : widget-image sert la même affiche collectée après expiration et redémarrage', async (t) => {
  const maintenant = new Date('2026-11-23T12:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: maintenant });
  const plex = await fauxService(t, (url, res) => {
    if (url.pathname !== '/photo/:/transcode') return { MediaContainer: { Metadata: [] } };
    assert.equal(url.searchParams.get('url'), '/library/metadata/42/thumb');
    res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(IMAGE);
  });
  const tautulli = await fauxService(t, () => ({
    response: { result: 'success', data: { recordsFiltered: 1, data: [
      { media_type: 'movie', title: 'Film fictif', rating_key: '42', date: +maintenant / 1000, duration: 3600 },
    ] } },
  }));
  const dossierDonnees = await dossier(t);
  const env = { DEV: '1', PLEX_URL: plex.adresse, PLEX_TOKEN_FILE: plex.fichier,
    TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY_FILE: tautulli.fichier };
  const demarrer = () => creerApplication({ dossierDonnees, env, modulesActifs: [],
    journal() {} });
  let app = demarrer();
  t.after(() => app.fermer());
  let cookie;
  function ouvrirSession() { cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton; }
  const lire = (chemin, method) => viaMemoire(app.admin, '/admin/api/prive/' + chemin, { method, headers: { cookie } });
  ouvrirSession();
  const classement = await lire('widget/classement');
  assert.equal(classement.statut, 200);
  const [{ imageId }] = JSON.parse(classement.corps).elements;
  assert.match(imageId, /^[a-f0-9]{24}$/);
  const chemin = 'widget-image/' + imageId;
  async function verifierImage(etape) {
    const reponse = await lire(chemin);
    assert.equal(reponse.statut, 200, etape);
    assert.equal(reponse.entetes['cache-control'], 'private, no-store');
    assert.deepEqual(reponse.corps, IMAGE);
  }
  await verifierImage('après collecte');
  t.mock.timers.tick(300_001);
  await verifierImage('après expiration du cache');
  await app.fermer();
  app = demarrer();
  ouvrirSession();
  await verifierImage('après redémarrage sans redemander le classement');
  assert.equal(plex.appels.filter(({ url }) => url.pathname === '/photo/:/transcode').length, 3, 'les octets sont rechargés après expiration et redémarrage');
  const entetes = await lire(chemin, 'HEAD');
  assert.equal(entetes.statut, 200);
  assert.equal(entetes.corps.length, 0);
  assert.equal((await viaMemoire(app.admin, '/admin/api/prive/' + chemin)).statut, 401);
  assert.equal((await viaMemoire(app.publique, '/admin/api/prive/' + chemin, { headers: { cookie } })).statut, 404);
  assert.equal((await viaMemoire(app.publique, '/api/image/' + imageId)).statut, 404);
  assert.equal((await lire('widget-image/' + '0'.repeat(24))).statut, 404);
});

test('les réponses hors limites ou hors types autorisés échouent sans révéler de données', async (t) => {
  const service = await fauxService(t, (url, res) => {
    if (url.pathname === '/status/sessions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"volume":"');
      res.end('x'.repeat(1024 * 1024) + '"}');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>Erreur privée</html>');
  });
  const sources = creerSources({ env: {
    PLEX_URL: service.adresse, PLEX_TOKEN_FILE: service.fichier,
  }, journal() {} });
  await assert.rejects(sources.lire('lecture'), { statut: 503, message: 'Source de widget indisponible' });
});

test('une réponse HTTP bloquée finit par rendre le widget indisponible', { timeout: 7000 }, async (t) => {
  const service = await fauxService(t, () => undefined);
  const sources = creerSources({ env: { PLEX_URL: service.adresse, PLEX_TOKEN_FILE: service.fichier }, journal() {} });
  await assert.rejects(sources.lire('lecture'), { statut: 503 });
  assert.equal(service.appels.length, 1);
});

test('Plex : une musique affiche l’album (jamais « S1 · É5 »)', async (t) => {
  const plex = await fauxService(t, () => ({ MediaContainer: { size: 1, Metadata: [
    { type: 'track', title: 'On My Mind', grandparentTitle: 'Ellie Goulding', parentTitle: 'Brightest Blue', parentIndex: 1, index: 5,
      viewOffset: 1000, duration: 200000, Player: { state: 'playing' } }] } }));
  const sources = creerSources({ env: { PLEX_URL: plex.adresse, PLEX_TOKEN_FILE: plex.fichier }, journal() {} });
  const { lectures } = await sources.lire('lecture');
  assert.equal(lectures[0].sousTitre, 'Brightest Blue');
});

test('disques Serveur : noms et températures lus dans /sys (sans smartctl), disque amovible ignoré', async (t) => {
  const racine = await mkdtemp(join(tmpdir(), 'sys-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const { mkdir } = await import('node:fs/promises');
  for (const [nom, modele, temp, amovible] of [['sdb', 'ST3000VN007', 43000, '0'], ['sda', 'WDC WD10EACS', 55000, '0'], ['sdc', 'CLE USB', 30000, '1']]) {
    const base = join(racine, 'block', nom);
    await mkdir(join(base, 'device', 'hwmon', 'hwmon2'), { recursive: true });
    await writeFile(join(base, 'removable'), amovible + '\n'); await writeFile(join(base, 'device', 'model'), modele + '\n');
    await writeFile(join(base, 'device', 'hwmon', 'hwmon2', 'temp1_input'), String(temp) + '\n');
  }
  const nvme = join(racine, 'block', 'nvme0n1');
  await mkdir(join(nvme, 'device', 'hwmon1'), { recursive: true });
  await writeFile(join(nvme, 'removable'), '0\n'); await writeFile(join(nvme, 'device', 'model'), 'NVME TEST\n');
  await writeFile(join(nvme, 'device', 'hwmon1', 'temp1_input'), '45000\n');
  const sources = creerSources({ env: { DISQUES_SYS: racine }, journal() {} });
  const r = await sources.lire('disques', 'nexus');
  assert.equal(r.demo, false);
  assert.deepEqual(r.baies.map((b) => [b.nom, b.temperature]), [['WDC WD10EACS', 55], ['ST3000VN007', 43], ['NVME TEST', 45]]);
});

test('la source publique Synology ignore la configuration Home Assistant et signale un DSM incomplet', async () => {
  const env = { HOME_ASSISTANT_DB: '/base-non-montee', HOME_ASSISTANT_ENTITY_REGISTRY: '/registre-non-monte' };
  assert.equal((await creerSources({ env }).lire('disques', 'synology')).demo, true);
  const sources = creerSources({ env: { ...env, SYNOLOGY_URL: 'https://dsm.example.test' }, journal() {} });
  await assert.rejects(sources.lire('disques', 'synology'), { statut: 503 });
});

test('la route, le classement Tautulli et son cache suivent le mois régional, avec un historique civil parisien', async (t) => {
  const donnees = await dossier(t);
  const disposition = JSON.parse(await readFile(new URL('../data/disposition.defaut.json', import.meta.url)));
  disposition.reglages ??= {};
  disposition.reglages.region = { fuseau: 'Asia/Tokyo' };
  await writeFile(join(donnees, 'disposition.json'), JSON.stringify(disposition));
  const lignes = ['2026-11-30T14:59:00Z', '2026-11-30T15:00:00Z'].map((date, index) => ({
    date: Date.parse(date) / 1000, duration: 60, media_type: 'movie', title: ['Avant minuit', 'Après minuit'][index],
  }));
  const tautulli = await fauxService(t, () => ({ response: { result: 'success', data: { recordsFiltered: 2, data: lignes } } }));
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-30T15:01:00Z') });
  const app = creerApplication({ dossierDonnees: donnees, journal() {},
    env: { ROLE: 'public', TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE } });
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  t.after(() => new Promise((resolve) => app.publique.close(resolve)));
  const lire = (chemin) => fetch('http://127.0.0.1:' + app.publique.address().port + '/api/widget/' + chemin);
  const [courant, decembre, novembre, historique] = await Promise.all(
    ['classement', 'classement/12', 'classement/11', 'historique'].map(lire));
  for (const rep of [courant, decembre, novembre, historique]) assert.equal(rep.status, 200);
  const mois = await courant.json();
  assert.deepEqual(await decembre.json(), mois);
  assert.equal(mois.numero, 12);
  assert.deepEqual(mois.elements.map(({ titre }) => titre), ['Après minuit']);
  assert.deepEqual((await novembre.json()).elements.map(({ titre }) => titre), ['Avant minuit']);
  assert.deepEqual((await historique.json()).jours.at(-1), { date: '2026-11-30', minutes: 2, lectures: 2 });
  assert.equal(tautulli.appels.length, 1);

  disposition.reglages.region.fuseau = 'Europe/Paris';
  const fichier = join(donnees, 'disposition.json');
  await writeFile(fichier, JSON.stringify(disposition));
  await utimes(fichier, new Date('2027-01-01'), new Date('2027-01-01'));
  assert.equal((await lire('classement/12')).status, 404);
  assert.equal((await (await lire('classement')).json()).numero, 11);
  assert.equal(tautulli.appels.length, 2);
});

// #529 : un historique lourd se lit page par page ; le délai porte sur chaque page, pas sur l'ensemble.
test('Tautulli lit un long historique page par page au-delà de 4 s au total (#529)', { timeout: 15_000 }, async (t) => {
  const lignes = [0, 1, 2].map((i) => ({ date: Date.parse('2026-11-2' + i + 'T12:00:00Z') / 1000, duration: 600,
    media_type: 'episode', grandparent_title: 'Série fictive' }));
  const tautulli = await fauxService(t, (url, res) => {
    const debut = Number(url.searchParams.get('start'));
    setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      response: { result: 'success', data: { recordsFiltered: 3, data: [lignes[debut]] } } })), 1_500);
  });
  const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE }, journal() {},
    horloge: () => Date.parse('2026-11-23T15:00:00Z') });
  const historique = await sources.lire('historique').catch((e) => e);
  assert.equal(historique.total, 3, 'la collecte de 4,5 s aboutit');
  assert.equal(tautulli.appels.length, 3);
});

test('une page Tautulli bloquée interrompt la collecte sans attendre la borne globale (#529)', { timeout: 5_000 }, async (t) => {
  const tautulli = await fauxService(t, () => undefined);
  const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE }, journal() {},
    delaisTautulli: { page: 200, total: 60_000 } });
  const debut = Date.now();
  await assert.rejects(sources.lire('historique'), { statut: 503 });
  assert.ok(Date.now() - debut < 2_000);
});

test('après minuit, l’agrégat de la veille est servi tout de suite pendant la nouvelle collecte (#529)', async (t) => {
  const ligne = { date: Date.parse('2026-11-23T20:00:00Z') / 1000, duration: 600, media_type: 'movie', title: 'Film fictif' };
  let retenir = false, liberer;
  const tautulli = await fauxService(t, (_url, res) => {
    const repondre = () => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      response: { result: 'success', data: { recordsFiltered: 1, data: [ligne] } } }));
    if (retenir) liberer = repondre; else repondre();
  });
  let instant = Date.parse('2026-11-23T22:00:00Z');   // 23 h à Paris
  const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE }, journal() {},
    horloge: () => instant });
  const veille = await sources.lire('historique');
  assert.equal(veille.jours.at(-1).date, '2026-11-23');

  instant = Date.parse('2026-11-23T23:30:00Z');       // 0 h 30 le 24 à Paris
  retenir = true;
  const debut = Date.now();
  const servi = await sources.lire('historique');
  assert.ok(Date.now() - debut < 500, 'aucune attente au changement de jour');
  assert.deepEqual(servi, veille);
  for (let i = 0; i < 100 && tautulli.appels.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(tautulli.appels.length, 2, 'la collecte du jour part en arrière-plan');

  liberer();
  for (let i = 0; i < 100 && (await sources.lire('historique')).jours.at(-1).date !== '2026-11-24'; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal((await sources.lire('historique')).jours.at(-1).date, '2026-11-24');
});

// #529, arbitrage de la relecture : les bornes de la collecte sont des choix documentés, fixés par ce test.
test('la collecte Tautulli garde 10 s par page et 90 s au total (#529)', () => {
  assert.deepEqual({ ...DELAIS_TAUTULLI }, { page: 10_000, total: 90_000 });
  assert.ok(Object.isFrozen(DELAIS_TAUTULLI));
});

// 24 × 180 ms dépasse l'ancienne borne de 4 s ; 52 × 210 ms dépasse l'attente HTTP de 10 s.
for (const [volume, latence, pages] of [[800, 0, 4], [6_000, 180, 24], [13_000, 210, 52], [50_001, 0, 1]]) {
  test(`Activité Plex sur Tautulli fictif : ${volume} lignes, cache froid puis chaud (#529)`, { timeout: 30_000 }, async (t) => {
    const instant = Date.parse('2026-11-23T12:00:00Z');
    const ligne = { date: instant / 1000, duration: 60, media_type: 'movie', title: 'Film fictif', detail: 'x'.repeat(920) };
    const tautulli = await fauxService(t, (url, res) => {
      const position = Number(url.searchParams.get('start'));
      const data = Array(Math.min(250, volume - position)).fill(ligne);
      const corps = JSON.stringify({ response: { result: 'success', data: { recordsFiltered: volume, data } } });
      setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/json' }).end(corps), latence);
    });
    const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE },
      horloge: () => instant, journal() {} });
    const app = creerApplication({ dossierDonnees: await dossier(t), journal() {}, env: { ROLE: 'public' }, sources });
    app.publique.listen(0, '127.0.0.1');
    await once(app.publique, 'listening');
    t.after(() => new Promise((resolve) => app.publique.close(resolve)));
    const lire = () => fetch('http://127.0.0.1:' + app.publique.address().port + '/api/widget/historique');
    const debut = performance.now();
    const [froid, simultane] = await Promise.all([lire(), lire()]);
    const tempsFroid = Math.round(performance.now() - debut);
    if (volume > 50_000) {
      for (const rep of [froid, simultane, await lire()]) {
        assert.equal(rep.status, 503);
        assert.equal(rep.headers.get('x-source-preparation'), null);
        await rep.text();
      }
    } else if (volume === 13_000) {
      for (const rep of [froid, simultane]) {
        assert.equal(rep.status, 503);
        assert.equal(rep.headers.get('retry-after'), '15');
        assert.equal(rep.headers.get('x-source-preparation'), '1');
        assert.match(rep.headers.get('cache-control'), /no-store/);
        assert.deepEqual(await rep.json(), { erreur: 'Indisponible' });
      }
    } else {
      assert.equal(froid.status, 200);
      assert.equal(simultane.status, 200);
      assert.deepEqual(await froid.json(), await simultane.json());
    }
    if (volume <= 50_000) {
      const chaud = await lire();
      assert.equal(chaud.status, 200);
      const historique = await chaud.json();
      assert.equal(historique.total, volume);
      assert.equal(historique.jours.length, 364);
      const debutChaud = performance.now();
      const repetition = await lire();
      assert.equal(repetition.status, 200);
      assert.deepEqual(await repetition.json(), historique);
      t.diagnostic(`à chaud : ${Math.round(performance.now() - debutChaud)} ms, ${historique.total} lectures`);
    }
    assert.deepEqual(tautulli.appels.map(({ url }) => Number(url.searchParams.get('start'))),
      Array.from({ length: pages }, (_, i) => i * 250));
    t.diagnostic(`à froid : HTTP ${froid.status} en ${tempsFroid} ms, ${pages} pages au total`);
  });
}

test('Activité Plex distingue le renouvellement et la panne avec un agrégat précédent (#529)', async (t) => {
  let instant = Date.parse('2026-11-23T22:59:00Z');
  let repondre;
  const ligne = { date: instant / 1000, duration: 60, media_type: 'movie', title: 'Film fictif' };
  const succes = { response: { result: 'success', data: { recordsFiltered: 1, data: [ligne] } } };
  const tautulli = await fauxService(t, (_url, res) => {
    if (!repondre) return succes;
    repondre(res);
  });
  const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE },
    horloge: () => instant, journal() {} });
  const app = creerApplication({ dossierDonnees: await dossier(t), journal() {}, env: { ROLE: 'public' }, sources });
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  t.after(() => new Promise((resolve) => app.publique.close(resolve)));
  const lire = async () => {
    const rep = await fetch('http://127.0.0.1:' + app.publique.address().port + '/api/widget/historique');
    return { statut: rep.status, echec: rep.headers.get('x-releve-echec'), age: rep.headers.get('x-releve-age'),
      preparation: rep.headers.get('x-source-preparation'), corps: await rep.json() };
  };
  const veille = await lire();
  assert.equal(veille.statut, 200);
  assert.equal(veille.age, '0');
  assert.equal(veille.corps.jours.at(-1).date, '2026-11-23');

  instant += 11 * 60_000;
  const enCours = new Promise((resolve) => { repondre = (res) => resolve(() => res.writeHead(503).end()); });
  assert.deepEqual(await lire(), { ...veille, age: '660' });
  const echouer = await enCours;
  echouer();
  let panne;
  for (let i = 0; i < 50; i++) {
    panne = await lire();
    if (panne.echec) break;
    await pause(10);
  }
  assert.deepEqual(panne, { ...veille, age: '660', echec: '1' });
  assert.equal(tautulli.appels.length, 2);

  repondre = null;
  instant += 10 * 60_000;
  let reprise;
  for (let i = 0; i < 50; i++) {
    reprise = await lire();
    if (reprise.corps.jours.at(-1).date === '2026-11-24') break;
    await pause(10);
  }
  assert.equal(reprise.corps.jours.at(-1).date, '2026-11-24');
  assert.equal(reprise.echec, null);
  assert.equal(reprise.age, '0');
  assert.equal(tautulli.appels.length, 3);
});

test('la collecte Tautulli s’arrête à sa borne totale même si chaque page répond à temps (#529)', { timeout: 5_000 }, async (t) => {
  // Chaque page répond en 150 ms (sous le délai par page de 1 s) mais l'ensemble dépasse la borne de 400 ms.
  const tautulli = await fauxService(t, (url, res) => {
    const debut = Number(url.searchParams.get('start'));
    setTimeout(() => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ response: {
      result: 'success', data: { recordsFiltered: 20, data: [{ date: 1_790_000_000 + debut, duration: 60, media_type: 'movie', title: 'Film fictif' }] },
    } })), 150);
  });
  const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE }, journal() {},
    delaisTautulli: { page: 1_000, total: 400 } });
  const debut = Date.now();
  await assert.rejects(sources.lire('historique'), { statut: 503 });
  assert.ok(Date.now() - debut < 1_500, 'abandon à la borne totale');
  assert.ok(tautulli.appels.length >= 2 && tautulli.appels.length < 20, 'collecte interrompue : ' + tautulli.appels.length + ' pages');
});

test('rôle public : l’activité Plex ne sort que des compteurs par jour, avec ou sans cookie (#529)', async (t) => {
  const donnees = await dossier(t);
  const ligne = { date: Date.parse('2026-11-23T20:00:00Z') / 1000, duration: 600, media_type: 'episode',
    grandparent_title: 'Série privée fictive', title: 'Épisode privé fictif', user: 'utilisateur-prive-fictif',
    friendly_name: 'Nom privé fictif', ip_address: '198.51.100.23', player: 'Lecteur privé fictif' };
  const tautulli = await fauxService(t, () => ({ response: { result: 'success', data: { recordsFiltered: 1, data: [ligne] } } }));
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-23T21:00:00Z') });
  const app = creerApplication({ dossierDonnees: donnees, journal() {},
    env: { ROLE: 'public', TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY: CLE } });
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  t.after(() => new Promise((resolve) => app.publique.close(resolve)));
  const base = 'http://127.0.0.1:' + app.publique.address().port;
  const reponses = [];
  for (const entetes of [{}, { cookie: 'iportail_session=jeton-fictif-invalide' }]) {
    const rep = await fetch(base + '/api/widget/historique', { headers: entetes });
    assert.equal(rep.status, 200);
    const texte = await rep.text();
    reponses.push(texte);
    const corps = JSON.parse(texte);
    assert.deepEqual(Object.keys(corps).sort(), ['demo', 'jours', 'total']);
    assert.ok(corps.jours.every((jour) => Object.keys(jour).sort().join() === 'date,lectures,minutes'));
    assert.deepEqual(corps.jours.at(-1), { date: '2026-11-23', minutes: 10, lectures: 1 });
    assert.doesNotMatch(texte, /privée? fictif|utilisateur|198\.51|Lecteur|cle-fictive/);
  }
  assert.equal(reponses[0], reponses[1], 'le cookie ne change rien à la projection publique');
  // Aucune route privée n'existe dans ce rôle.
  for (const chemin of ['/admin/api/prive/lecture', '/admin/api/prive/services']) {
    assert.notEqual((await fetch(base + chemin)).status, 200, chemin);
  }
  assert.equal(tautulli.appels.length, 1);
});


test('Tautulli mémorise le chemin sans barre finale si un proxy refuse le chemin canonique', async (t) => {
  const tautulli = await fauxService(t, (url, res) => {
    if (url.pathname !== '/api/v2') { res.writeHead(404).end(); return; }
    const start = Number(url.searchParams.get('start'));
    return { response: { result: 'success', data: { recordsFiltered: 2,
      data: [{ date: 1_798_000_000 + start, duration: 300, media_type: 'movie', title: 'Film fictif' }] } } };
  });
  const sources = creerSources({ env: { TAUTULLI_URL: tautulli.adresse, TAUTULLI_API_KEY_FILE: tautulli.fichier } });
  await Promise.all([sources.lire('classement'), sources.lire('historique')]);
  assert.deepEqual(tautulli.appels.map(({ url }) => url.pathname), ['/api/v2/', '/api/v2', '/api/v2']);
});
