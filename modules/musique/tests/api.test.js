// App Musique (#704) : routes privées, écoute publique, relais Plex et refus, sur un faux serveur Plex (données fictives).
import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { viaMemoire } from '../../../test/maison-http-memoire.mjs';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { cheminsDonnees } from '../../../server/chemins-donnees.js';
import { creerModule } from '../module.mjs';
import { creerTransportPrive } from '../../../server/prive/sources/destinations.js';
import { creerClientPlex } from '../plex.mjs';
import { demarrerPlexFictif, JETON, wav } from './plex-fictif.mjs';
import { lireJson, montage } from './montage.mjs';

const API = '/admin/api/prive/musique/';
const PUB = '/api/musique/';
const OPAQUE = /^[A-Za-z0-9_-]{22}$/;

test('sans session, en rôle public ou module désactivé : aucune route ni ressource Musique', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler } = await montage(t, { plex });
  for (const chemin of [API + 'bibliotheque', API + 'artistes/101', API + 'titres/301/flux', API + 'images/201']) {
    assert.equal((await appeler(chemin, { avecSession: false })).status, 401, chemin);
  }
  // L’app est publique et son interface se charge sans session ; un identifiant jamais listé reste refusé.
  assert.equal((await appeler('/app/modules/musique/musique.js', { avecSession: false })).status, 200);
  for (const chemin of ['artistes/' + 'a'.repeat(22), 'titres/' + 'a'.repeat(22) + '/flux', 'images/' + 'a'.repeat(22)]) {
    assert.equal((await appeler(PUB + chemin, { avecSession: false, headers: { range: 'bytes=0-' } })).status, 404, chemin);
  }

  // Rôle public séparé : aucun module.mjs chargé, donc ni écoute ni route privée ; l’app reste une vitrine.
  const publique = await montage(t, { plex, role: 'public' });
  assert.equal((await publique.appeler(API + 'bibliotheque')).status, 404);
  assert.equal((await publique.appeler(PUB + 'bibliotheque')).status, 404);

  // MODULES_DESACTIVES retire l’app ; les autres apps continuent de répondre.
  const desactive = await montage(t, { plex, env: { MODULES_DESACTIVES: 'musique' } });
  assert.equal((await desactive.appeler(API + 'bibliotheque')).status, 404);
  assert.equal((await desactive.appeler(PUB + 'bibliotheque')).status, 404);
  assert.equal((await desactive.appeler('/app/modules/musique/musique.js')).status, 404);
  assert.equal((await desactive.appeler('/admin/api/prive/notifications/historique')).status, 200);
  const modules = await (await desactive.appeler('/api/modules')).json();
  assert.ok(!JSON.stringify(modules).includes('musique'));
});

test('lecture seule : les écritures sont refusées', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler, origine, csrf } = await montage(t, { plex });
  assert.equal((await appeler(API + 'bibliotheque', { method: 'POST' })).status, 403);
  const reponse = await appeler(API + 'bibliotheque', { method: 'DELETE', headers: { origin: origine, 'x-csrf': csrf } });
  assert.equal(reponse.status, 405);
  assert.equal(reponse.headers.get('allow'), 'GET, HEAD');
  for (const method of ['PUT', 'PATCH']) {
    assert.equal((await appeler(API + 'bibliotheque', { method, headers: { origin: origine, 'x-csrf': csrf } })).status, 405, method);
  }
  // L’ancien réglage de l’écoute publique n’existe plus : aucune route, avec ou sans session.
  const corps = JSON.stringify({ publique: false, sections: [] });
  assert.equal((await appeler(API + 'reglages', { avecSession: false })).status, 401);
  assert.equal((await appeler(API + 'reglages')).status, 404);
  assert.equal((await appeler(API + 'reglages', { method: 'PUT', body: corps, headers: { origin: origine, 'x-csrf': csrf, 'content-type': 'application/json' } })).status, 404);
  // Écritures publiques : 405, avec ou sans session ; l’écoute reste ouverte.
  for (const avecSession of [false, true]) {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      assert.equal((await appeler(PUB + 'bibliotheque', { method, avecSession, headers: { origin: origine, 'x-csrf': csrf } })).status, 405, method);
    }
  }
  assert.equal((await appeler(PUB + 'reglages', { method: 'PUT', body: corps, avecSession: false })).status, 405);
  assert.equal((await appeler(PUB + 'reglages', { avecSession: false })).status, 404);
  assert.equal((await appeler(PUB + 'bibliotheque', { avecSession: false })).status, 200);
});

test('chemins détournés ou hors bibliothèque refusés, en public comme en privé', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler, origine } = await montage(t, { plex });
  await appeler(PUB + 'bibliotheque', { avecSession: false });
  const avant = plex.requetes.length;
  for (const chemin of ['images/..%2F..%2F..%2Fetc%2Fpasswd', 'images/' + '.'.repeat(22), 'titres/%2E%2E%2Flibrary%2Fsections/flux',
    'artistes/' + 'a'.repeat(21) + '%2F', 'albums/' + 'a'.repeat(23), 'bibliotheque/', 'images/library%2Fsections%2F1']) {
    assert.equal((await appeler(PUB + chemin, { avecSession: false, headers: { range: 'bytes=0-' } })).status, 404, chemin);
    assert.equal((await appeler(API + chemin)).status, 404, chemin);
  }
  // Une requête brute (sans normalisation du client) ne remonte pas non plus hors des routes Musique.
  const brut = await new Promise((fin, echec) => {
    import('node:http').then(({ request }) => {
      const req = request(origine + '/api/musique/../../etc/passwd', { path: '/api/musique/../../etc/passwd' }, (r) => { r.resume(); fin(r.statusCode); });
      req.on('error', echec);
      req.end();
    });
  });
  assert.equal(brut, 404);
  // Aucune de ces requêtes n’a atteint Plex.
  assert.deepEqual(plex.requetes.slice(avant), []);
});

test('sans Plex configuré, l’app l’indique sans appel réseau', async (t) => {
  const { appeler } = await montage(t);
  assert.deepEqual((await lireJson(await appeler(API + 'bibliotheque'))).json, { etat: 'non-configure' });
  assert.equal((await appeler(API + 'images/201')).status, 404);
});

test('parcours artistes → albums → titres → flux, jeton absent de tout ce qui sort', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler, journal } = await montage(t, { plex });
  const sorties = [];
  const garder = async (reponse) => {
    sorties.push([...reponse.headers].join('\n'));
    const octets = Buffer.from(await reponse.clone().arrayBuffer());
    sorties.push(octets.toString('latin1'));
    return reponse;
  };

  // Un identifiant jamais listé est refusé, même s’il existe chez Plex.
  assert.equal((await garder(await appeler(API + 'albums/201'))).status, 404);
  assert.equal((await garder(await appeler(API + 'titres/301/flux'))).status, 404);

  const bibliotheque = await lireJson(await garder(await appeler(API + 'bibliotheque')));
  assert.equal(bibliotheque.statut, 200);
  assert.equal(bibliotheque.entetes.get('cache-control'), 'private, no-store');
  assert.deepEqual(bibliotheque.json, { etat: 'pret', tronque: false, artistes: [
    { id: '102', nom: 'Ensemble Témoin', image: true }, { id: '101', nom: 'Les Lucioles Fictives', image: true },
    { id: '103', nom: 'Voix Réservée', image: true }] });

  const albums = await lireJson(await garder(await appeler(API + 'artistes/101')));
  assert.deepEqual(albums.json.albums, [
    { id: '201', titre: 'Lumière d’essai', annee: 2021, image: true }, { id: '202', titre: 'Nuit de démonstration', annee: 2024, image: true }]);
  const temoin = await lireJson(await appeler(API + 'artistes/102'));
  assert.deepEqual(temoin.json.albums, []);
  assert.deepEqual(temoin.json.apparitions.map(a => a.id), ['202']);
  assert.deepEqual(temoin.json.titres.map(t => t.id), ['305']);

  const titres = await lireJson(await garder(await appeler(API + 'albums/201')));
  assert.deepEqual(titres.json.titres.map((x) => [x.id, x.titre, x.numero, x.duree]),
    [['301', 'Premier signal', 1, 6000], ['302', 'Écho fictif', 2, 6000], ['303', 'Dernière note', 3, 6000]]);
  // Un album ne se lit pas comme un titre, un artiste ne se liste pas comme un album.
  assert.equal((await appeler(API + 'titres/201/flux')).status, 404);
  assert.equal((await appeler(API + 'albums/101')).status, 404);

  const image = await garder(await appeler(API + 'images/201'));
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('cache-control'), 'private, max-age=86400');

  const complet = await garder(await appeler(API + 'titres/301/flux'));
  assert.equal(complet.status, 200);
  assert.equal(complet.headers.get('content-type'), 'audio/wav');
  assert.equal(complet.headers.get('accept-ranges'), 'bytes');
  assert.equal(complet.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await complet.arrayBuffer()), plex.son('301'));

  const partiel = await garder(await appeler(API + 'titres/302/flux', { headers: { range: 'bytes=100-199' } }));
  assert.equal(partiel.status, 206);
  assert.equal(partiel.headers.get('content-range'), `bytes 100-199/${plex.son('302').length}`);
  assert.deepEqual(Buffer.from(await partiel.arrayBuffer()), plex.son('302').subarray(100, 200));

  const tete = await appeler(API + 'titres/303/flux', { method: 'HEAD' });
  assert.equal(tete.status, 200);
  assert.equal(Number(tete.headers.get('content-length')), plex.son('303').length);
  assert.equal(plex.requetes.at(-1).methode, 'HEAD');

  assert.equal((await appeler(API + 'titres/303/flux', { headers: { range: 'bytes=999999-' } })).status, 416);

  // Le jeton part en en-tête vers Plex, jamais dans une URL ; il ne revient ni au navigateur ni au journal.
  assert.ok(plex.requetes.length > 0);
  for (const r of plex.requetes) {
    assert.equal(r.jeton, JETON);
    assert.ok(!r.chemin.includes(JETON), r.chemin);
  }
  for (const sortie of [...sorties, ...journal]) assert.ok(!sortie.includes(JETON));
  // Seules les bibliothèques musicales sont lues.
  assert.ok(plex.requetes.every((r) => !r.chemin.startsWith('/library/sections/1/')));
});

test('bibliothèque vide', async (t) => {
  const plex = await demarrerPlexFictif({ vide: true });
  t.after(plex.arreter);
  const { appeler } = await montage(t, { plex });
  assert.deepEqual((await lireJson(await appeler(API + 'bibliotheque'))).json, { etat: 'pret', artistes: [], tronque: false });
});

test('une interruption du flux coupe la réponse ; une nouvelle plage reprend la lecture', async (t) => {
  const plex = await demarrerPlexFictif({ interrompre: ['301'] });
  t.after(plex.arreter);
  const { appeler } = await montage(t, { plex });
  await appeler(API + 'bibliotheque');
  await appeler(API + 'artistes/101');
  await appeler(API + 'albums/201');
  const coupe = await appeler(API + 'titres/301/flux');
  assert.equal(coupe.status, 200);
  await assert.rejects(coupe.arrayBuffer());
  const moitie = Math.floor(plex.son('301').length / 2);
  const reprise = await appeler(API + 'titres/301/flux', { headers: { range: `bytes=${moitie}-` } });
  assert.equal(reprise.status, 206);
  assert.deepEqual(Buffer.from(await reprise.arrayBuffer()), plex.son('301').subarray(moitie));
});

test('Plex injoignable ou destination refusée : 503 sans détail ni jeton', async (t) => {
  const plex = await demarrerPlexFictif();
  const url = plex.url;
  await plex.arreter();
  for (const PLEX_URL of [url, url.replace('127.0.0.1', 'localhost'), 'http://jeton@127.0.0.1:1', 'ftp://127.0.0.1/']) {
    const { appeler, journal } = await montage(t, { env: { PLEX_URL, PLEX_TOKEN: JETON } });
    const reponse = await lireJson(await appeler(API + 'bibliotheque'));
    // Le portail écarte déjà certaines adresses en amont (« à configurer ») ; sinon le relais répond 503.
    assert.ok(reponse.statut === 503 || reponse.json?.etat === 'non-configure', PLEX_URL);
    assert.ok(!JSON.stringify(reponse.json).includes(JETON));
    assert.ok(journal.every((ligne) => !ligne.includes(JETON) && !ligne.includes('127.0.0.1:1')));
  }
});

// Appels directs du module, avec le transport de production et un résolveur DNS simulé.
async function servirDirect(module, chemin, entetes = {}) {
  const serveur = createServer((req, res) => module.servir(req, res, new URL(req.url, 'http://x')));
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  try {
    const reponse = await fetch('http://127.0.0.1:' + serveur.address().port + chemin, { headers: entetes });
    return { statut: reponse.status, corps: Buffer.from(await reponse.arrayBuffer().catch(() => new ArrayBuffer(0))) };
  } finally {
    serveur.closeAllConnections();
    await new Promise((fin) => serveur.close(fin));
  }
}

test('un nom résolu vers une adresse interdite (métadonnées, multidiffusion) est refusé avant tout envoi du jeton', async () => {
  for (const adresse of ['169.254.169.254', '224.0.0.1', '0.0.0.0']) {
    let appels = 0;
    const module = creerModule({ transport: creerTransportPrive, lireAccesPlex: () => ({ url: 'http://plex.exemple.test:32400', jeton: JETON }),
      resoudre: async () => { appels++; return [{ address: adresse, family: 4 }]; } });
    const { statut } = await servirDirect(module, API + 'bibliotheque');
    assert.equal(statut, 503, adresse);
    assert.equal(appels, 1);
  }
});

test('un flux plus grand que la borne ou d’un type inattendu est refusé', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const module = creerModule({ transport: creerTransportPrive, lireAccesPlex: () => ({ url: plex.url, jeton: JETON }),
    limites: { octets: 1000, inactivite: 5000, duree: 10_000, attente: 5000, simultanes: 2 } });
  for (const chemin of ['bibliotheque', 'artistes/101', 'albums/201']) assert.equal((await servirDirect(module, API + chemin)).statut, 200);
  assert.equal((await servirDirect(module, API + 'titres/301/flux')).statut, 503);
  // Une plage sous la borne passe.
  const petit = await servirDirect(module, API + 'titres/301/flux', { range: 'bytes=0-99' });
  assert.equal(petit.statut, 206);
  assert.equal(petit.corps.length, 100);
});

test('écoute publique : permise sans réglage, bibliothèques musicales seulement, identifiants opaques, jeton absent', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler, journal } = await montage(t, { plex });
  const visiteur = (chemin, options = {}) => appeler(PUB + chemin, { ...options, avecSession: false });
  const sorties = [];
  const garder = async (reponse) => {
    sorties.push([...reponse.headers].join('\n'), Buffer.from(await reponse.clone().arrayBuffer()).toString('latin1'));
    return reponse;
  };

  const bibliotheque = await lireJson(await garder(await visiteur('bibliotheque')));
  assert.equal(bibliotheque.statut, 200);
  assert.equal(bibliotheque.entetes.get('cache-control'), 'private, no-store');
  // Toutes les bibliothèques musicales sont ouvertes ; aucun identifiant Plex brut ne sort.
  assert.deepEqual(bibliotheque.json.artistes.map((a) => a.nom), ['Ensemble Témoin', 'Les Lucioles Fictives', 'Voix Réservée']);
  assert.ok(bibliotheque.json.artistes.every((a) => OPAQUE.test(a.id)));
  const lucioles = bibliotheque.json.artistes[1].id;

  const albums = await lireJson(await garder(await visiteur('artistes/' + lucioles)));
  assert.deepEqual(albums.json.albums.map((a) => a.titre), ['Lumière d’essai', 'Nuit de démonstration']);
  const titres = await lireJson(await garder(await visiteur('albums/' + albums.json.albums[0].id)));
  assert.deepEqual(titres.json.titres.map((x) => x.titre), ['Premier signal', 'Écho fictif', 'Dernière note']);
  const titre = titres.json.titres[0].id;
  assert.ok(OPAQUE.test(titre));
  assert.equal((await garder(await visiteur('images/' + albums.json.albums[0].id))).status, 200);

  // Flux public : une plage est obligatoire (aucun fichier complet d’un seul tenant).
  assert.equal((await visiteur('titres/' + titre + '/flux')).status, 416);
  const plage = await garder(await visiteur('titres/' + titre + '/flux', { headers: { range: 'bytes=0-' } }));
  assert.equal(plage.status, 206);
  assert.equal(plage.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await plage.arrayBuffer()), plex.son('301'));

  // Identifiants bruts, forgés ou de la vue privée : refusés. Paramètres d’URL : refusés.
  for (const chemin of ['artistes/101', 'albums/201', 'titres/301/flux', 'artistes/' + 'A'.repeat(22), 'titres/' + lucioles + '/flux',
    'albums/' + lucioles, 'bibliotheque?section=4']) {
    assert.equal((await visiteur(chemin, { headers: { range: 'bytes=0-' } })).status, 404, chemin);
  }
  for (const chemin of ['bibliotheque', 'titres/' + titre + '/flux']) {
    for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await visiteur(chemin, { method })).status, 405);
  }

  // Aucun identifiant brut, aucun chemin Plex, aucun jeton dans ce qui sort.
  for (const sortie of sorties) {
    for (const interdit of [JETON, '"101"', '"201"', '"301"', '/library/', 'X-Plex']) {
      assert.ok(!sortie.includes(interdit), interdit);
    }
  }
  for (const ligne of journal) assert.ok(!ligne.includes(JETON));
  // La bibliothèque de films n’est jamais parcourue.
  assert.ok(plex.requetes.every((r) => !r.chemin.startsWith('/library/sections/1/')));
  assert.ok(plex.requetes.every((r) => !r.chemin.includes(JETON)));
});

test('un ancien réglage « écoute publique désactivée » est ignoré sans erreur', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler, journal } = await montage(t, { plex, preparer: async (dossier) => {
    const fichier = join(cheminsDonnees(dossier).modules, 'musique', 'reglages.json');
    await mkdir(join(fichier, '..'), { recursive: true, mode: 0o700 });
    await writeFile(fichier, JSON.stringify({ publique: false, sections: [] }), { mode: 0o600 });
  } });
  const bibliotheque = await lireJson(await appeler(PUB + 'bibliotheque', { avecSession: false }));
  assert.equal(bibliotheque.statut, 200);
  assert.equal(bibliotheque.json.artistes.length, 3);
  assert.ok(journal.every((ligne) => !/musique/i.test(ligne) || !/erreur|impossible/i.test(ligne)));
});

test('sans Plex configuré, le visiteur reçoit 404', async (t) => {
  const { appeler } = await montage(t);
  for (const chemin of ['bibliotheque', 'artistes/' + 'a'.repeat(22), 'images/' + 'a'.repeat(22)]) {
    assert.equal((await appeler(PUB + chemin, { avecSession: false })).status, 404, chemin);
  }
});

// Serveur de test qui appelle directement le module, en privé ou en public (adresse fixée par le test).
async function serveurDirect(t, module) {
  const serveur = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (module.acceptePublic(url.pathname)) return module.servirPublic(req, res, url, { adresse: req.headers['x-adresse'] ?? 'a' });
    return module.servir(req, res, url);
  });
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  t.after(() => { serveur.closeAllConnections(); return new Promise((fin) => serveur.close(fin)); });
  return (chemin, options = {}) => fetch('http://127.0.0.1:' + serveur.address().port + chemin, options);
}

test('écoute publique bornée : taille des plages, flux simultanés et débit par adresse', async (t) => {
  const plex = await demarrerPlexFictif({ tenir: ['302', '303'] });
  t.after(plex.arreter);
  const journal = [];
  const module = creerModule({ transport: creerTransportPrive, lireAccesPlex: () => ({ url: plex.url, jeton: JETON }), journal: (l) => journal.push(l),
    limitesPubliques: { plage: 1000, duree: 10_000, simultanes: 2, parAdresse: 1, requetes: 12, fenetre: 60_000 } });
  const appeler = await serveurDirect(t, module);
  const lire = async (chemin, adresse = 'a') => (await appeler(PUB + chemin, { headers: { 'x-adresse': adresse } })).json();
  const [, lucioles] = (await lire('bibliotheque')).artistes;
  const [album] = (await lire('artistes/' + lucioles.id)).albums;
  const [premier, deuxieme, troisieme] = (await lire('albums/' + album.id)).titres;
  const flux = (titre, adresse, range = 'bytes=0-', signal) => appeler(PUB + 'titres/' + titre.id + '/flux', { headers: { range, 'x-adresse': adresse }, signal });

  // Une plage ouverte est réduite à la borne publique.
  const borne = await flux(premier, 'a');
  assert.equal(borne.status, 206);
  assert.equal(borne.headers.get('content-range'), `bytes 0-999/${plex.son('301').length}`);
  assert.equal((await borne.arrayBuffer()).byteLength, 1000);
  assert.equal(plex.requetes.at(-1).plage, 'bytes=0-999');

  // Flux simultanés : un par adresse, deux en tout.
  const arret = new AbortController();
  const tenu = await flux(deuxieme, 'a', 'bytes=0-', arret.signal);
  assert.equal(tenu.status, 206);
  assert.equal((await flux(troisieme, 'a')).status, 503, 'un seul flux par adresse');
  const arret2 = new AbortController();
  assert.equal((await flux(troisieme, 'b', 'bytes=0-', arret2.signal)).status, 206);
  assert.equal((await flux(premier, 'c')).status, 503, 'plafond global');
  arret.abort();
  arret2.abort();
  await new Promise((fin) => setTimeout(fin, 100));
  assert.equal((await flux(premier, 'c')).status, 206, 'les places se libèrent à la fermeture');

  // Débit par adresse : au-delà de la borne, 429 ; une autre adresse n’est pas touchée.
  let statut;
  for (let i = 0; i < 12 && statut !== 429; i++) statut = (await appeler(PUB + 'bibliotheque', { headers: { 'x-adresse': 'a' } })).status;
  assert.equal(statut, 429);
  assert.equal((await appeler(PUB + 'bibliotheque', { headers: { 'x-adresse': 'd' } })).status, 200);
  for (const ligne of journal) assert.ok(!String(ligne).includes(JETON));
});

test('les sons fictifs des recettes sont vraiment silencieux et restent distincts', () => {
  const sons = [440, 523].map((frequence) => wav(6, frequence));
  for (const son of sons) {
    for (let i = 44; i < son.length; i += 2) assert.equal(son.readInt16LE(i), 0, 'échantillon non nul à l’octet ' + i);
    // 6 secondes, quel que soit le titre.
    assert.equal((son.length - 44) / son.readUInt32LE(28), 6);
  }
  assert.notDeepEqual(sons[0], sons[1]);
});

test('un flux annulé avant l’ouverture ne contacte plus Plex', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const vue = creerClientPlex({ transport: creerTransportPrive, lireAcces: () => ({ url: plex.url, jeton: JETON }) }).creerVue();
  await vue.artistes();
  await vue.ficheArtiste('101');
  await vue.titres('201');
  const avant = plex.requetes.length;
  const controle = new AbortController();
  controle.abort();
  await assert.rejects(vue.flux('301', { signal: controle.signal }));
  assert.deepEqual(plex.requetes.slice(avant), []);
});

test('un titre dont Plex omet la bibliothèque reste lisible dans la bibliothèque où il a été listé', async (t) => {
  const plex = await demarrerPlexFictif({ sansSection: true });
  t.after(plex.arreter);
  const module = creerModule({ transport: creerTransportPrive, lireAccesPlex: () => ({ url: plex.url, jeton: JETON }) });
  for (const chemin of ['bibliotheque', 'artistes/101', 'albums/201']) assert.equal((await servirDirect(module, API + chemin)).statut, 200);
  const flux = await servirDirect(module, API + 'titres/301/flux', { range: 'bytes=0-99' });
  assert.equal(flux.statut, 206);
});

test('jaquettes : Plex n’en reçoit que quelques-unes à la fois, la file est bornée et les listes ne sont pas bloquées', async (t) => {
  const plex = await demarrerPlexFictif({ nombreux: 60, delaiImage: 150 });
  t.after(plex.arreter);
  const module = creerModule({ transport: creerTransportPrive, lireAccesPlex: () => ({ url: plex.url, jeton: JETON }),
    limites: { jaquettes: 3, jaquettesAttente: 20 } });
  const appeler = await serveurDirect(t, module);
  const { artistes } = await (await appeler(API + 'bibliotheque')).json();
  assert.equal(artistes.length, 63);
  // 60 jaquettes demandées d’un coup : 3 chez Plex à la fois, 20 en file, le reste refusé tout de suite (503, Retry-After).
  // Sur un poste chargé, quelques places peuvent se libérer pendant la rafale : on vérifie les bornes, pas un compte exact.
  const reponses = await Promise.all(artistes.slice(0, 60).map((a) => appeler(API + 'images/' + a.id)));
  const statuts = reponses.map((r) => r.status);
  assert.ok(statuts.every((s) => s === 200 || s === 503), statuts.join());
  assert.ok(statuts.filter((s) => s === 200).length >= 23);
  assert.ok(statuts.filter((s) => s === 503).length > 0, 'la file est bornée');
  assert.ok(reponses.filter((r) => r.status === 503).every((r) => r.headers.get('retry-after') === '2'));
  assert.equal(plex.images.maximum, 3);
  // Pendant qu’une rafale de jaquettes attend, la liste des albums répond sans attendre la fin de la file.
  let rafaleTerminee = false;
  const rafale = Promise.all(artistes.slice(0, 20).map((a) => appeler(API + 'images/' + a.id).then((r) => r.arrayBuffer())))
    .then(() => { rafaleTerminee = true; });
  const temoin = artistes.find((a) => a.nom === 'Ensemble Témoin');
  const fiche = await (await appeler(API + 'artistes/' + temoin.id)).json();
  assert.deepEqual(fiche.albums, []);
  assert.deepEqual(fiche.titres.map(t => t.titre), ['Coda imaginaire']);
  assert.equal(rafaleTerminee, false, 'albums retardés par les jaquettes');
  await rafale;
  assert.equal(plex.images.maximum, 3);
});

test('cache des listes : réouverture sans Plex, « Actualiser » relit Plex, bornes de taille et de durée', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const module = creerModule({ transport: creerTransportPrive, lireAccesPlex: () => ({ url: plex.url, jeton: JETON }), cacheListes: { entrees: 3, duree: 300 } });
  const appeler = await serveurDirect(t, module);
  const lister = async (chemin, entetes = {}) => {
    const avant = plex.requetes.length;
    const corps = await (await appeler(chemin, { headers: entetes })).json();
    return { corps, plex: plex.requetes.slice(avant).filter((r) => r.chemin !== '/library/sections') };
  };
  const premiere = await lister(API + 'bibliotheque');
  assert.ok(premiere.plex.length > 0);
  // Réouverture : même liste, aucune requête Plex, en privé comme en public (même bibliothèque musicale).
  const seconde = await lister(API + 'bibliotheque');
  assert.deepEqual(seconde.corps, premiere.corps);
  assert.deepEqual(seconde.plex, []);
  assert.deepEqual((await lister(PUB + 'bibliotheque')).plex, []);
  // « Actualiser » (Cache-Control: no-cache) relit Plex, en privé comme en public.
  assert.ok((await lister(API + 'bibliotheque', { 'cache-control': 'no-cache' })).plex.length > 0);
  assert.ok((await lister(PUB + 'bibliotheque', { 'cache-control': 'no-cache' })).plex.length > 0);
  // Nombre d’entrées borné : au-delà de 3 listes, les plus anciennes sont relues chez Plex.
  await lister(API + 'artistes/101');
  await lister(API + 'albums/201');
  await lister(API + 'albums/202');
  assert.ok((await lister(API + 'bibliotheque')).plex.length > 0, 'entrée la plus ancienne évincée');
  assert.deepEqual((await lister(API + 'albums/202')).plex, []);
  // Durée bornée : passé 300 ms, Plex est relu.
  await new Promise((fin) => setTimeout(fin, 350));
  assert.ok((await lister(API + 'albums/202')).plex.length > 0, 'entrée expirée');
  // Le cache n’ouvre aucune autre bibliothèque : un film ou un identifiant jamais listé reste refusé.
  assert.equal((await appeler(API + 'artistes/900')).status, 404);
  assert.equal((await appeler(PUB + 'artistes/' + 'A'.repeat(22))).status, 404);
});

test('cache des listes : une réponse Plex qui contient le jeton n’est jamais gardée ni renvoyée', async (t) => {
  const plex = await demarrerPlexFictif({ fuiteJeton: true });
  t.after(plex.arreter);
  const module = creerModule({ transport: creerTransportPrive, lireAccesPlex: () => ({ url: plex.url, jeton: JETON }) });
  const appeler = await serveurDirect(t, module);
  for (const chemin of [API + 'bibliotheque', PUB + 'bibliotheque']) {
    const avant = plex.requetes.length;
    const texte = await (await appeler(chemin)).text();
    assert.ok(!texte.includes(JETON), chemin);
    assert.ok(plex.requetes.slice(avant).some((r) => r.chemin.includes('/all')), 'liste relue chez Plex : rien n’a été gardé');
  }
});

test('petites jaquettes : taille réduite demandée à Plex, mêmes refus que les jaquettes normales', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler, origine, csrf } = await montage(t, { plex });
  const visiteur = (chemin, options = {}) => appeler(PUB + chemin, { ...options, avecSession: false });
  // Sans session : refus en privé ; identifiant brut ou forgé : 404 en public.
  assert.equal((await appeler(API + 'images/101/petite', { avecSession: false })).status, 401);
  for (const chemin of ['images/101/petite', 'images/' + 'A'.repeat(22) + '/petite', 'images/' + 'A'.repeat(22) + '/grande']) {
    assert.equal((await visiteur(chemin)).status, 404, chemin);
  }
  for (const method of ['PUT', 'DELETE']) {
    assert.equal((await appeler(API + 'images/101/petite', { method, headers: { origin: origine, 'x-csrf': csrf } })).status, 405);
    assert.equal((await visiteur('images/' + 'A'.repeat(22) + '/petite', { method })).status, 405);
  }
  const { artistes } = await (await visiteur('bibliotheque')).json();
  const avant = plex.requetes.length;
  const petite = await visiteur('images/' + artistes[0].id + '/petite');
  assert.equal(petite.status, 200);
  assert.equal(petite.headers.get('cache-control'), 'private, max-age=86400');
  const normale = await visiteur('images/' + artistes[0].id);
  assert.equal(normale.status, 200);
  const largeurs = plex.requetes.slice(avant).map((r) => new URL(r.chemin, 'http://plex').searchParams.get('width'));
  assert.deepEqual(largeurs, ['128', '480']);
  // Connecté, la petite jaquette est servie de la même façon.
  await appeler(API + 'bibliotheque');
  assert.equal((await appeler(API + 'images/101/petite')).status, 200);
});

test('cache des listes : « Actualiser » relit aussi les bibliothèques, et un échec garde la liste en mémoire', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const module = creerModule({ transport: creerTransportPrive, lireAccesPlex: () => ({ url: plex.url, jeton: JETON }) });
  const appeler = await serveurDirect(t, module);
  const attendu = await (await appeler(API + 'bibliotheque')).json();
  const avant = plex.requetes.length;
  await appeler(API + 'bibliotheque', { headers: { 'cache-control': 'no-cache' } });
  assert.ok(plex.requetes.slice(avant).some((r) => r.chemin === '/library/sections'), 'bibliothèques relues');
  // Plex tombe : « Actualiser » échoue (503), mais la réouverture suivante sert toujours la liste gardée.
  await plex.arreter();
  assert.equal((await appeler(API + 'bibliotheque', { headers: { 'cache-control': 'no-cache' } })).status, 503);
  assert.deepEqual(await (await appeler(API + 'bibliotheque')).json(), attendu);
});

test('reprise publique : la réponse correspond exactement à la plage du morceau demandé', async () => {
  const piste = { type: 'track', ratingKey: '301', title: 'Piste fictive', librarySectionID: '3',
    Media: [{ container: 'wav', Part: [{ key: '/library/parts/401/file.wav' }] }] };
  const plagesTransmises = [];
  let plageRecue = 'bytes 4-7/16', longueur = '4', section = '3';
  const module = creerModule({ lireAccesPlex: () => ({ url: 'http://plex.test', jeton: JETON }),
    limitesPubliques: { plage: 8, duree: 1000, simultanes: 1, parAdresse: 1, requetes: 9, fenetre: 60_000 },
    transport: () => async (adresse, { headers }) => {
      const chemin = new URL(adresse).pathname;
      if (chemin === '/library/parts/401/file.wav') {
        plagesTransmises.push(headers.range);
        return new Response(new Uint8Array(Number(longueur)), { status: 206,
          headers: { 'content-range': plageRecue, 'content-length': longueur, 'content-type': 'audio/wav' } });
      }
      const contenu = {
        '/library/sections': { Directory: [{ key: '3', type: 'artist' }] },
        '/library/sections/3/all': { Metadata: [piste], totalSize: 1 },
        '/library/metadata/301': { Metadata: [{ ...piste, librarySectionID: section }] },
      }[chemin];
      assert.ok(contenu, chemin);
      return Response.json({ MediaContainer: contenu });
    } });
  const serveur = createServer((req, res) => module.servirPublic(req, res, new URL(req.url, 'http://portail.test')));
  const lire = (chemin, range, method = 'GET') => viaMemoire(serveur, PUB + chemin, { method, headers: range ? { range } : {} });
  const { titres } = JSON.parse((await lire('titres')).corps);
  assert.match(titres[0].id, OPAQUE);
  const chemin = 'titres/' + titres[0].id + '/flux';
  const reprise = await lire(chemin, 'bytes=4-7');
  assert.equal(reprise.statut, 206);
  assert.equal(reprise.corps.length, 4);
  const tete = await lire(chemin, 'bytes=4-', 'HEAD');
  assert.deepEqual(plagesTransmises, ['bytes=4-7', 'bytes=4-11']);
  assert.equal(tete.statut, 206);
  assert.equal(tete.entetes['cache-control'], 'private, no-store');
  assert.equal(tete.corps.length, 0);
  assert.equal((await lire(chemin)).statut, 416);
  for ([plageRecue, longueur] of [['bytes 4-8/16', '5'], ['bytes 4-7/16', '5'], ['bytes 4-7/7', '4'], ['bytes 4-3/16', '4']]) {
    assert.equal((await lire(chemin, 'bytes=4-7')).statut, 503, plageRecue);
  }
  section = '1';
  assert.equal((await lire(chemin, 'bytes=4-7')).statut, 404);
  assert.equal((await lire('titres')).statut, 429);
});

test('Titres, tirage et widget : vraie session, rôle vitrine et désactivation', async t => {
  for (const [role, desactive] of [['unique', false], ['unique', true], ['public', false]]) {
    const dossierDonnees = await mkdtemp(join(tmpdir(), 'musique-fictive-'));
    const app = creerApplication({ role, dossierDonnees, modulesActifs: ['musique'], journal() {},
      env: { SUPERVISION_ACTIVE: '0', ...(desactive && { MODULES_DESACTIVES: 'musique' }) } });
    t.after(async () => { await app.arreterModules?.(); await rm(dossierDonnees, { recursive: true, force: true }); });
    const serveur = app.admin ?? app.publique;
    const session = app.auth?.creerSession();
    const headers = session ? { cookie: app.auth.nomCookie + '=' + session.jeton } : {};
    for (const route of ['titres', 'aleatoire', 'recents']) {
      if (role === 'unique' && !desactive) {
        assert.equal((await viaMemoire(serveur, API + route)).statut, 401);
        assert.equal((await viaMemoire(serveur, API + route, { headers })).statut, 200);
        assert.equal((await viaMemoire(serveur, PUB + route, { method: 'PUT' })).statut, 405);
      } else {
        assert.equal((await viaMemoire(serveur, API + route, { headers })).statut, 404);
        assert.equal((await viaMemoire(serveur, PUB + route)).statut, 404);
      }
    }
  }
});

test('le client Plex reçoit un jeton monté par son coffre et utilise le transport injecté', async () => {
  const requetes = [];
  const vue = creerClientPlex({
    lireAcces: () => ({ url: 'https://plex.example.test', fichier: 'monte' }),
    lireJetonMonte: async () => JETON,
    transport: () => async (url, options) => {
      requetes.push([url, new Headers(options.headers).get('X-Plex-Token')]);
      return Response.json({ MediaContainer: { Directory: [] } });
    },
  }).creerVue();
  await vue.artistes();
  assert.deepEqual(requetes, [['https://plex.example.test/library/sections', JETON]]);
});
