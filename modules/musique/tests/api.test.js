// App Musique (#704) : routes privées, écoute publique, relais Plex et refus, sur un faux serveur Plex (données fictives).
import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { creerModule } from '../module.mjs';
import { creerClientPlex } from '../plex.mjs';
import { demarrerPlexFictif, JETON, wav } from './plex-fictif.mjs';

const API = '/admin/api/prive/musique/';
const PUB = '/api/musique/';
const OPAQUE = /^[A-Za-z0-9_-]{22}$/;

async function montage(t, { plex, env = {}, role, modulesActifs = ['musique', 'notifications'] } = {}) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-musique-'));
  const journal = [];
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs, ...(role && { role }), journal: (l) => journal.push(String(l)),
    env: { SUPERVISION_ACTIVE: '0', ...(plex && { PLEX_URL: plex.url, PLEX_TOKEN: JETON }), ...env } });
  // Rôle public : seule l’écoute publique existe.
  const serveur = app.admin ?? app.publique;
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  t.after(async () => {
    serveur.closeAllConnections();
    await new Promise((fin) => serveur.close(fin));
    await app.arreterModules?.();
    await rm(dossier, { recursive: true, force: true });
  });
  const session = app.auth?.creerSession();
  const cookie = session ? app.auth.nomCookie + '=' + session.jeton : '';
  const csrf = session ? app.auth.session({ headers: { cookie } }).csrf : '';
  const appeler = (chemin, { avecSession = true, headers = {}, ...options } = {}) =>
    fetch(origine + chemin, { ...options, headers: { ...(avecSession && cookie && { cookie }), ...headers } });
  // Réglage d’écoute publique, écrit par la route privée (session, origine exacte, CSRF).
  const regler = (corps) => appeler(API + 'reglages', { method: 'PUT', body: JSON.stringify(corps),
    headers: { origin: origine, 'x-csrf': csrf, 'content-type': 'application/json' } });
  return { app, origine, appeler, regler, csrf, journal };
}

const lireJson = async (reponse) => ({ statut: reponse.status, json: await reponse.json().catch(() => null), entetes: reponse.headers });

test('sans session, en rôle public ou module désactivé : aucune route ni ressource Musique', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler } = await montage(t, { plex });
  for (const chemin of [API + 'bibliotheque', API + 'artistes/101', API + 'titres/301/flux', API + 'images/201']) {
    assert.equal((await appeler(chemin, { avecSession: false })).status, 401, chemin);
  }
  assert.equal((await appeler(API + 'reglages', { avecSession: false })).status, 401);
  // L’app est publique (vitrine) ; l’écoute publique est désactivée par défaut : 404 sans aucune requête Plex.
  assert.equal((await appeler('/app/modules/musique/musique.js', { avecSession: false })).status, 200);
  for (const chemin of ['bibliotheque', 'artistes/' + 'a'.repeat(22), 'titres/' + 'a'.repeat(22) + '/flux', 'images/' + 'a'.repeat(22)]) {
    assert.equal((await appeler(PUB + chemin, { avecSession: false, headers: { range: 'bytes=0-' } })).status, 404, chemin);
  }
  assert.deepEqual((await lireJson(await appeler(API + 'reglages'))).json?.publique, false);
  assert.equal(plex.requetes.filter((r) => r.chemin !== '/library/sections').length, 0, 'aucune lecture Plex sans session');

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
  // Le seul réglage en écriture exige session, origine exacte et CSRF, et un corps valide.
  const corps = JSON.stringify({ publique: true, sections: ['3'] });
  assert.equal((await appeler(API + 'reglages', { method: 'PUT', body: corps, avecSession: false, headers: { origin: origine } })).status, 401);
  assert.equal((await appeler(API + 'reglages', { method: 'PUT', body: corps, headers: { origin: origine } })).status, 403);
  assert.equal((await appeler(API + 'reglages', { method: 'PUT', body: corps, headers: { origin: 'http://ailleurs.test', 'x-csrf': csrf } })).status, 403);
  const envoyer = (contenu) => appeler(API + 'reglages', { method: 'PUT', body: JSON.stringify(contenu), headers: { origin: origine, 'x-csrf': csrf } });
  for (const invalide of [{ publique: 'oui', sections: [] }, { publique: true }, { publique: true, sections: ['1'] },
    { publique: true, sections: ['99'] }, { publique: true, sections: ['../3'] }]) {
    assert.equal((await envoyer(invalide)).status, 400, JSON.stringify(invalide));
  }
  // Écritures publiques : 405, réglage inchangé.
  assert.equal((await appeler(PUB + 'bibliotheque', { method: 'POST', avecSession: false })).status, 405);
  assert.equal((await lireJson(await appeler(API + 'reglages'))).json.publique, false);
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
  assert.deepEqual((await lireJson(await appeler(API + 'artistes/102'))).json, { albums: [] });

  const titres = await lireJson(await garder(await appeler(API + 'albums/201')));
  assert.deepEqual(titres.json.titres.map((x) => [x.id, x.titre, x.numero, x.duree]),
    [['301', 'Premier signal', 1, 6000], ['302', 'Écho fictif', 2, 6000], ['303', 'Dernière note', 3, 6000]]);
  // Un album ne se lit pas comme un titre, un artiste ne se liste pas comme un album.
  assert.equal((await appeler(API + 'titres/201/flux')).status, 404);
  assert.equal((await appeler(API + 'albums/101')).status, 404);

  const image = await garder(await appeler(API + 'images/201'));
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('cache-control'), 'private, max-age=600');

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
    const module = creerModule({ lireAccesPlex: () => ({ url: 'http://plex.exemple.test:32400', jeton: JETON }),
      resoudre: async () => { appels++; return [{ address: adresse, family: 4 }]; } });
    const { statut } = await servirDirect(module, API + 'bibliotheque');
    assert.equal(statut, 503, adresse);
    assert.equal(appels, 1);
  }
});

test('un flux plus grand que la borne ou d’un type inattendu est refusé', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const module = creerModule({ lireAccesPlex: () => ({ url: plex.url, jeton: JETON }),
    limites: { octets: 1000, inactivite: 5000, duree: 10_000, attente: 5000, simultanes: 2 } });
  for (const chemin of ['bibliotheque', 'artistes/101', 'albums/201']) assert.equal((await servirDirect(module, API + chemin)).statut, 200);
  assert.equal((await servirDirect(module, API + 'titres/301/flux')).statut, 503);
  // Une plage sous la borne passe.
  const petit = await servirDirect(module, API + 'titres/301/flux', { range: 'bytes=0-99' });
  assert.equal(petit.statut, 206);
  assert.equal(petit.corps.length, 100);
});

test('écoute publique : activée par l’administrateur, bibliothèque choisie seulement, identifiants opaques, jeton absent', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { appeler, regler, journal } = await montage(t, { plex });
  const visiteur = (chemin, options = {}) => appeler(PUB + chemin, { ...options, avecSession: false });
  const sorties = [];
  const garder = async (reponse) => {
    sorties.push([...reponse.headers].join('\n'), Buffer.from(await reponse.clone().arrayBuffer()).toString('latin1'));
    return reponse;
  };

  // Le panneau privé propose les seules bibliothèques musicales.
  const reglage = await lireJson(await appeler(API + 'reglages'));
  assert.deepEqual(reglage.json, { publique: false, sections: [],
    bibliotheques: [{ id: '3', titre: 'Musique partagée' }, { id: '4', titre: 'Musique réservée' }] });
  // Activé sans bibliothèque choisie : rien n’est ouvert.
  assert.equal((await regler({ publique: true, sections: [] })).status, 200);
  assert.equal((await visiteur('bibliotheque')).status, 404);
  const avant = plex.requetes.length;
  assert.equal((await regler({ publique: true, sections: ['3'] })).status, 200);
  assert.deepEqual((await lireJson(await appeler(API + 'reglages'))).json.sections, ['3']);

  const bibliotheque = await lireJson(await garder(await visiteur('bibliotheque')));
  assert.equal(bibliotheque.statut, 200);
  assert.equal(bibliotheque.entetes.get('cache-control'), 'private, no-store');
  // La bibliothèque réservée n’apparaît pas ; aucun identifiant Plex brut ne sort.
  assert.deepEqual(bibliotheque.json.artistes.map((a) => a.nom), ['Ensemble Témoin', 'Les Lucioles Fictives']);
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

  // Aucune donnée réservée, aucun identifiant brut, aucun chemin Plex, aucun jeton dans ce qui sort.
  for (const sortie of sorties) {
    for (const interdit of [JETON, 'Voix Réservée', 'Album réservé', '"101"', '"201"', '"301"', '/library/', 'X-Plex']) {
      assert.ok(!sortie.includes(interdit), interdit);
    }
  }
  for (const ligne of journal) assert.ok(!ligne.includes(JETON));
  // La section réservée n’est jamais parcourue par l’écoute publique.
  assert.ok(plex.requetes.slice(avant).every((r) => !r.chemin.startsWith('/library/sections/4/')));
  assert.ok(plex.requetes.every((r) => !r.chemin.includes(JETON)));

  // Désactiver ferme aussitôt l’écoute, y compris pour les identifiants déjà donnés.
  assert.equal((await regler({ publique: false, sections: ['3'] })).status, 200);
  assert.equal((await visiteur('bibliotheque')).status, 404);
  assert.equal((await visiteur('titres/' + titre + '/flux', { headers: { range: 'bytes=0-' } })).status, 404);
});

test('écoute publique : un titre d’une bibliothèque retirée du choix n’est plus servi', async (t) => {
  const plex = await demarrerPlexFictif();
  t.after(plex.arreter);
  const { regler, appeler } = await montage(t, { plex });
  const visiteur = (chemin, options = {}) => appeler(PUB + chemin, { ...options, avecSession: false });
  await regler({ publique: true, sections: ['3', '4'] });
  const { artistes } = await (await visiteur('bibliotheque')).json();
  const reservee = artistes.find((a) => a.nom === 'Voix Réservée');
  const [album] = (await (await visiteur('artistes/' + reservee.id)).json()).albums;
  const [titre] = (await (await visiteur('albums/' + album.id)).json()).titres;
  assert.equal((await visiteur('titres/' + titre.id + '/flux', { headers: { range: 'bytes=0-99' } })).status, 206);
  await regler({ publique: true, sections: ['3'] });
  for (const chemin of ['artistes/' + reservee.id, 'albums/' + album.id, 'images/' + album.id, 'titres/' + titre.id + '/flux']) {
    assert.equal((await visiteur(chemin, { headers: { range: 'bytes=0-99' } })).status, 404, chemin);
  }
  assert.ok(!JSON.stringify(await (await visiteur('bibliotheque')).json()).includes('Voix Réservée'));
});

// Serveur de test qui appelle directement le module, en privé (réglages) ou en public (adresse fixée par le test).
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
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-musique-bornes-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const journal = [];
  const module = creerModule({ lireAccesPlex: () => ({ url: plex.url, jeton: JETON }), dossierDonnees: dossier, journal: (l) => journal.push(l),
    limitesPubliques: { plage: 1000, duree: 10_000, simultanes: 2, parAdresse: 1, requetes: 12, fenetre: 60_000 } });
  const appeler = await serveurDirect(t, module);
  assert.equal((await appeler(API + 'reglages', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ publique: true, sections: ['3'] }) })).status, 200);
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
  const vue = creerClientPlex({ lireAcces: () => ({ url: plex.url, jeton: JETON }) }).creerVue();
  await vue.artistes();
  await vue.albums('101');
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
  const module = creerModule({ lireAccesPlex: () => ({ url: plex.url, jeton: JETON }) });
  for (const chemin of ['bibliotheque', 'artistes/101', 'albums/201']) assert.equal((await servirDirect(module, API + chemin)).statut, 200);
  const flux = await servirDirect(module, API + 'titres/301/flux', { range: 'bytes=0-99' });
  assert.equal(flux.statut, 206);
});
