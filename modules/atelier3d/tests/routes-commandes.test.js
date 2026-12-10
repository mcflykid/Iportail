import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { route, demarrer } from './serveur-atelier-fictif.mjs';

test('la file d’attente est privée, ses écritures et son prévol exigent le mode commandes', async t => {
  const imprimante = 'a'.repeat(32);
  const reference = 'b'.repeat(32);
  const lecture = route + 'file-attente?imprimante=' + imprimante;
  const modification = route + 'file-attente/modifier';
  const preparation = route + 'commandes/lancer-file-attente/preparer';
  for (const actif of [false, true]) {
    const { admin, publique, headers, csrf } = await demarrer(t, {
      env: { AUTH_DESACTIVEE: '1', ...(actif && { ATELIER3D_COMMANDES: '1' }) },
    });
    const action = { action: 'ajouter', imprimante, reference };
    const post = (base, chemin, enTetes, corps) => fetch(base + chemin, {
      method: 'POST', headers: { ...enTetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
    });
    const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
    assert.equal((await fetch(publique + lecture, { headers })).status, 404);
    assert.equal((await fetch(admin + lecture)).status, 401);
    assert.equal((await fetch(admin + lecture + '&chemin=inattendu', { headers })).status, 400);
    assert.equal((await post(admin, modification, headers, action)).status, 403);
    assert.equal((await post(admin, modification, { ...autorise, Origin: publique }, action)).status, 403);
    if (actif) {
      for (const corps of [{ ...action, fichier: 'cube.gcode' }, { ...action, action: 'lancer' }, { ...action, reference: '../cube.gcode' }]) {
        assert.equal((await post(admin, modification, autorise, corps)).status, 400);
      }
      assert.equal((await post(admin, preparation, autorise, { reference, fichier: 'cube.gcode' })).status, 400);
    } else {
      assert.equal((await post(admin, modification, autorise, action)).status, 403);
      assert.equal((await post(admin, preparation, autorise, { reference })).status, 403);
    }
  }
});

test('les commandes sont privées, protégées et désactivées par défaut', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const preparer = route + 'commandes/pause/preparer';
  const envoyer = (base, chemin, enTetes = {}) => fetch(base + chemin, {
    method: 'POST', headers: enTetes,
  });
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
  assert.equal((await envoyer(publique, preparer, autorise)).status, 405);
  assert.equal((await fetch(publique + route + 'commandes/journal', { headers })).status, 404);
  assert.equal((await envoyer(admin, preparer)).status, 401);
  assert.equal((await envoyer(admin, preparer, headers)).status, 403);
  assert.equal((await envoyer(admin, preparer, { ...autorise, Origin: publique })).status, 403);
  assert.equal((await envoyer(admin, preparer, { ...autorise, 'X-CSRF': 'fictif' })).status, 403);
  assert.equal((await envoyer(admin, preparer, autorise)).status, 403);
  assert.equal((await envoyer(admin, route + 'commandes/confirmer', autorise)).status, 403);
  assert.equal((await envoyer(admin, route + 'commandes/lancer/preparer', autorise)).status, 403);
  assert.equal((await envoyer(admin, route + 'commandes/lancer/preparer')).status, 401);
  assert.equal((await envoyer(admin, route + 'commandes/factice/preparer', autorise)).status, 404);
  for (const action of ['secher', 'arreter-sechage', 'charger', 'decharger', 'activer-relais', 'desactiver-relais', 'modifier-bobine',
    'chauffer', 'ventiler', 'eclairer', 'regler-vitesse', 'lancer-interne', 'lancer-usb', 'reimprimer']) {
    const sechage = route + 'commandes/' + action + '/preparer';
    assert.equal((await envoyer(publique, sechage, autorise)).status, 405);
    assert.equal((await envoyer(admin, sechage)).status, 401);
    assert.equal((await envoyer(admin, sechage, headers)).status, 403);
    assert.equal((await envoyer(admin, sechage, autorise)).status, 403);
  }
  const lecture = await fetch(admin + route + 'commandes/journal', { headers });
  assert.equal(lecture.status, 200);
  assert.deepEqual(await lecture.json(), { actives: false, journal: [] });
});

test('la passerelle rejette les paramètres et le corps hors contrat avant tout accès au lecteur', async t => {
  const { admin, headers, csrf } = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' };
  const preparer = route + 'commandes/pause/preparer';
  const confirmer = route + 'commandes/confirmer';
  for (const choix of [{ emplacement: 1, profil: 'libre' }, { emplacement: 5, profil: 'pla-blanc' },
    { emplacement: 1, profil: 'pla-blanc', couleur: '#FFFFFF' }]) {
    assert.equal((await fetch(admin + route + 'commandes/modifier-bobine/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify(choix),
    })).status, 400);
  }
  assert.equal((await fetch(admin + preparer + '?imprimante=fictive', {
    method: 'POST', headers: autorise,
  })).status, 400);
  assert.equal((await fetch(admin + preparer, {
    method: 'POST', headers: autorise, body: '{}',
  })).status, 400);
  for (const corps of [{ jeton: 'incorrect' }, { jeton: 'a'.repeat(32), commande: 'fictive' }]) {
    assert.equal((await fetch(admin + confirmer, {
      method: 'POST', headers: autorise, body: JSON.stringify(corps),
    })).status, 400);
  }
  for (const action of ['secher', 'arreter-sechage', 'charger', 'decharger', 'activer-relais', 'desactiver-relais']) {
    assert.equal((await fetch(admin + route + 'commandes/' + action + '/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ temperature: 90, duree: 9999, boitier: 2 }),
    })).status, 400);
  }
  for (const emplacement of ['2', true, 0, 5]) {
    assert.equal((await fetch(admin + route + 'commandes/charger/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ emplacement }),
    })).status, 400);
  }
  for (const reference of [null, {}, { cible: 'buse' }, { cible: 'autre', valeur: 220 }, { cible: 'buse', valeur: 321 },
    { cible: 'plateau', valeur: 121 }, { cible: 'buse', valeur: 220.5 }, { cible: 'buse', valeur: '220' },
    { cible: 'buse', valeur: 220, extra: 1 }]) {
    assert.equal((await fetch(admin + route + 'commandes/chauffer/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ reference }),
    })).status, 400);
  }
  assert.equal((await fetch(admin + route + 'commandes/chauffer/preparer', {
    method: 'POST', headers: autorise, body: JSON.stringify({ cible: 'buse', valeur: 220 }),
  })).status, 400);
  for (const reference of [{ cible: 'buse', valeur: 40 }, { cible: 'piece', valeur: 101 }, { cible: 'piece', valeur: '40' }]) {
    assert.equal((await fetch(admin + route + 'commandes/ventiler/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ reference }),
    })).status, 400);
  }
  for (const reference of [{ cible: 'mode', valeur: 100 }, { cible: 'mode', valeur: -1 }, { cible: 'lumiere', valeur: 1 }]) {
    assert.equal((await fetch(admin + route + 'commandes/regler-vitesse/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ reference }),
    })).status, 400);
  }
  for (const reference of [{ cible: 'piece', valeur: 1 }, { cible: 'lumiere', valeur: 2 }, { cible: 'lumiere', valeur: false }]) {
    assert.equal((await fetch(admin + route + 'commandes/eclairer/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify({ reference }),
    })).status, 400);
  }
  assert.equal((await fetch(admin + route + 'commandes/decharger/preparer', {
    method: 'POST', headers: autorise, body: JSON.stringify({ emplacement: 2 }),
  })).status, 400);
  for (const corps of [{ reference: '/faux.gcode' }, { reference: 'a'.repeat(32), slot: 1 }]) {
    assert.equal((await fetch(admin + route + 'commandes/lancer/preparer', {
      method: 'POST', headers: autorise, body: JSON.stringify(corps),
    })).status, 400);
  }
});

test('la bibliothèque Cloud est privée et refuse les filtres hors contrat avant le lecteur', async t => {
  const { publique, admin, headers } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const adresse = route + 'fichiers-cloud';
  assert.equal((await fetch(publique + adresse + '?page=1&dossier=racine', { headers })).status, 404);
  assert.equal((await fetch(admin + adresse + '?page=1&dossier=racine')).status, 401);
  for (const query of ['page=0&dossier=racine', 'page=1&dossier=%2F',
    'page=1&dossier=racine&orig=https%3A%2F%2Fexemple.invalid', 'page=1&page=2', 'dossier=racine']) {
    assert.equal((await fetch(admin + adresse + '?' + query, { headers })).status, 400);
  }
  assert.equal((await fetch(admin + adresse + '?page=1&dossier=racine', { headers })).status, 503);
});

test('la gestion des fichiers exige l’activation, une session réelle et le CSRF', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const chemin = route + 'fichiers-cloud/gestion/preparer';
  const choix = { action: 'supprimer', reference: 'a'.repeat(32) };
  const envoyer = (origine, entetes, corps = choix) => fetch(origine + chemin, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(corps),
  });
  assert.equal((await envoyer(publique, headers)).status, 405);
  assert.equal((await envoyer(admin, {})).status, 401);
  assert.equal((await envoyer(admin, { ...headers, Origin: admin })).status, 403);
  assert.equal((await envoyer(admin, { ...headers, Origin: admin, 'X-CSRF': csrf })).status, 403);
  const active = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...active.headers, Origin: active.admin, 'X-CSRF': active.csrf };
  assert.equal((await envoyer(active.admin, autorise, { ...choix, url: 'https://exemple.invalid/a' })).status, 400);
  assert.equal((await envoyer(active.admin, autorise, { ...choix, reference: '/faux.gcode' })).status, 400);
  const lot = { action: 'supprimer', references: ['a'.repeat(32), 'b'.repeat(32)] };
  assert.equal((await envoyer(publique, headers, lot)).status, 405);
  assert.equal((await envoyer(admin, { ...headers, Origin: admin, 'X-CSRF': csrf }, lot)).status, 403);
  assert.equal((await envoyer(active.admin, { ...autorise, Origin: 'https://exemple.invalid' }, lot)).status, 403);
  for (const corps of [ { ...lot, reference: choix.reference }, { ...lot, references: ['a'.repeat(32), 'a'.repeat(32)] },
    { ...lot, references: ['a', 'b', 'c', 'd', 'e'].map(c => c.repeat(32)) }, { ...lot, action: 'renommer', nom: 'Autre' },
    { ...lot, action: 'deplacer', destination: '/Dossier' } ]) {
    assert.equal((await envoyer(active.admin, autorise, corps)).status, 400);
  }
});

test('la gestion groupée relaie les références privées et projette le résultat partiel', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-gestion-groupee-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const assert = require('node:assert/strict');
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end('{}');
      let recu = '';
      for await (const bloc of req) recu += bloc;
      const { session, ...corps } = JSON.parse(recu);
      assert.match(session, /^[a-f0-9]{64}$/);
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers['x-csrf'], undefined);
      if (req.url === '/fichiers-cloud/gestion/preparer') {
        assert.deepEqual(corps, { action: 'deplacer', references: ['a'.repeat(32), 'b'.repeat(32)], destination: 'c'.repeat(32) });
        return res.end(JSON.stringify({ jeton: 'd'.repeat(32), fichiers: ['Un.gcode', 'Deux.gcode'],
          destination: 'Racine › Archives', interne: 314 }));
      }
      assert.equal(req.url, '/fichiers-cloud/gestion/confirmer');
      assert.deepEqual(corps, { jeton: 'd'.repeat(32) });
      res.end(JSON.stringify({ etat: 'lot', resultats: ['acceptee', 'incertaine'], interne: 314 }));
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '1' } });
  const envoyer = (action, corps) => fetch(admin + route + 'fichiers-cloud/gestion/' + action, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(corps),
  });
  const plan = await envoyer('preparer', { action: 'deplacer', references: ['a'.repeat(32), 'b'.repeat(32)], destination: 'c'.repeat(32) });
  assert.equal(plan.status, 200);
  assert.deepEqual(await plan.json(), { jeton: 'd'.repeat(32), action: 'deplacer',
    fichiers: ['Un.gcode', 'Deux.gcode'], destination: 'Racine › Archives' });
  const resultat = await envoyer('confirmer', { jeton: 'd'.repeat(32) });
  assert.equal(resultat.status, 200);
  assert.deepEqual(await resultat.json(), { etat: 'lot', resultats: ['acceptee', 'incertaine'] });
});

test('la boîte de notifications est privée, et ses écritures exigent l’activation, la session et le CSRF (#227)', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const lecture = route + 'notifications?page=1&imprimante=' + 'a'.repeat(32);
  assert.equal((await fetch(publique + lecture)).status, 404);
  assert.equal((await fetch(publique + lecture, { headers })).status, 404);
  assert.equal((await fetch(admin + lecture)).status, 401);
  for (const query of ['page=0&imprimante=' + 'a'.repeat(32), 'page=251&imprimante=' + 'a'.repeat(32), 'page=1',
    'page=1&imprimante=' + 'a'.repeat(32) + '&source=historique', 'page=1&imprimante=AA']) {
    assert.equal((await fetch(admin + route + 'notifications?' + query, { headers })).status, 400, query);
  }
  const envoyer = (origine, action, entetes, corps) => fetch(origine + route + 'notifications/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(corps),
  });
  const cles = { cles: ['a'.repeat(32)] };
  for (const action of ['lire', 'effacer/preparer', 'effacer']) {
    assert.equal((await envoyer(publique, action, headers, cles)).status, 405);
    assert.equal((await envoyer(admin, action, {}, cles)).status, 401);
    assert.equal((await envoyer(admin, action, { ...headers, Origin: admin })).status, 403);
    assert.equal((await envoyer(admin, action, { ...headers, Origin: admin, 'X-CSRF': csrf }, cles)).status, 403,
      'commandes coupées par défaut');
  }
  const active = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...active.headers, Origin: active.admin, 'X-CSRF': active.csrf };
  assert.equal((await envoyer(active.admin, 'lire', { ...autorise, Origin: 'https://exemple.invalid' }, cles)).status, 403);
  assert.equal((await envoyer(active.admin, 'lire', { ...autorise, 'X-CSRF': 'fictif' }, cles)).status, 403);
  for (const corps of [{}, { cles: [] }, { cles: ['a'.repeat(32), 'a'.repeat(32)] }, { cles: ['A'.repeat(32)] },
    { cles: Array.from({ length: 101 }, (_, i) => i.toString(16).padStart(32, '0')) }, { ...cles, tout: true },
    { ...cles, session: 'b'.repeat(64) }]) {
    assert.equal((await envoyer(active.admin, 'lire', autorise, corps)).status, 400, JSON.stringify(corps).slice(0, 60));
    assert.equal((await envoyer(active.admin, 'effacer/preparer', autorise, corps)).status, 400);
  }
  for (const corps of [{}, { jeton: 'x' }, { jeton: 'd'.repeat(32), saisie: 'EFFACER' }, { jeton: 'd'.repeat(32), cles: cles.cles }]) {
    assert.equal((await envoyer(active.admin, 'effacer', autorise, corps)).status, 400);
  }
});

test('la boîte de notifications relaie la session côté serveur et projette des états fermés (#227)', async t => {
  const programmer = globalThis.setTimeout;
  let releverCentre;
  t.mock.method(globalThis, 'setTimeout', (rappel, delai, ...args) => {
    if (delai === 60_000 && rappel.name === 'releverNotificationsAtelier') {
      releverCentre = rappel;
      return programmer(() => {}, delai);
    }
    return programmer(rappel, delai, ...args);
  });
  const temporaire = await mkdtemp('/tmp/atelier-notifications-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const assert = require('node:assert/strict');
    let lectures = 0;
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end('{}');
      if (req.url === '/notifications-centre') {
        assert.equal(req.method, 'GET');
        return res.end(JSON.stringify([{ cle: 'a'.repeat(64), resultat: 'terminee',
          date: new Date(Date.now() - 1000).toISOString() }]));
      }
      if (req.method === 'GET') {
        assert.equal(req.url, '/notifications?page=2&imprimante=' + 'a'.repeat(32));
        return res.end(JSON.stringify({ etat: 'disponible', source: 'slicer', page: 2, notifications: [], non_lus: 0, suite: false }));
      }
      let recu = '';
      for await (const bloc of req) recu += bloc;
      const { session, ...corps } = JSON.parse(recu);
      assert.match(session, /^[a-f0-9]{64}$/);
      assert.equal(req.headers.cookie, undefined);
      if (req.url === '/notifications/effacer/preparer') {
        assert.deepEqual(corps, { cles: ['b'.repeat(32), 'c'.repeat(32)] });
        return res.end(JSON.stringify({ jeton: 'd'.repeat(32), nombre: 2, interne: [901, 902] }));
      }
      if (req.url === '/notifications/effacer') {
        assert.deepEqual(corps, { jeton: 'd'.repeat(32) });
        return res.end(JSON.stringify({ etat: 'acceptee', interne: 314 }));
      }
      assert.equal(req.url, '/notifications/lire');
      lectures++;
      res.end(JSON.stringify({ etat: lectures === 1 ? 'partielle' : 'inventee' }));
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, publique, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '1' } });
  const page = await fetch(admin + route + 'notifications?page=2&imprimante=' + 'a'.repeat(32), { headers });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  assert.equal((await page.json()).etat, 'disponible');
  assert.equal((await fetch(admin + route + 'notifications-centre', { headers })).status, 404);
  const centre = '/admin/api/prive/notifications/centre';
  assert.equal((await fetch(publique + centre, { headers })).status, 404);
  assert.equal((await fetch(admin + centre)).status, 401);
  assert.equal(typeof releverCentre, 'function');
  await releverCentre();
  const lireCentre = async () => (await (await fetch(admin + centre, { headers })).json()).entrees;
  const [avis] = await lireCentre();
  assert.equal(avis.type, 'anycubic-terminee');
  assert.equal(avis.lu, false);
  for (const [action, corps] of [['lire', { id: avis.id }], ['effacer', { ids: [avis.id] }]]) {
    const reponse = await fetch(admin + centre + '/' + action, {
      method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify(corps),
    });
    assert.equal(reponse.status, 200);
  }
  await releverCentre();
  assert.deepEqual(await lireCentre(), []);
  const envoyer = (action, corps) => fetch(admin + route + 'notifications/' + action, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(corps),
  });
  const plan = await envoyer('effacer/preparer', { cles: ['b'.repeat(32), 'c'.repeat(32)] });
  assert.deepEqual(await plan.json(), { jeton: 'd'.repeat(32), nombre: 2 });
  assert.deepEqual(await (await envoyer('effacer', { jeton: 'd'.repeat(32) })).json(), { etat: 'acceptee' });
  assert.deepEqual(await (await envoyer('lire', { cles: ['b'.repeat(32)] })).json(), { etat: 'partielle' });
  assert.equal((await envoyer('lire', { cles: ['b'.repeat(32)] })).status, 503, 'état inconnu refusé');
});

test('les fichiers internes et USB sont privés et refusent les chemins fournis', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const chemin = route + 'fichiers-imprimante';
  const lecteur = '?source=usb&dossier=racine';
  assert.equal((await fetch(publique + chemin + lecteur, { headers })).status, 404);
  assert.equal((await fetch(admin + chemin + lecteur)).status, 401);
  for (const suffixe of ['?source=lan&dossier=racine', '?source=usb&dossier=%2FProjets', lecteur + '&path=%2F']) {
    assert.equal((await fetch(admin + chemin + suffixe, { headers })).status, 400);
  }
  assert.equal((await fetch(admin + chemin + '/apercu?source=usb&ref=racine', { headers })).status, 400);
  const suppression = (base, phase, entetes, corps) => fetch(base + chemin + '/supprimer/' + phase, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  });
  const choix = { source: 'usb', reference: 'a'.repeat(32) };
  assert.equal((await suppression(publique, 'preparer', headers, choix)).status, 405);
  assert.equal((await suppression(admin, 'preparer', {}, choix)).status, 401);
  assert.equal((await suppression(admin, 'preparer', { ...headers, Origin: admin, 'X-CSRF': csrf }, choix)).status, 403);
  const active = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...active.headers, Origin: active.admin, 'X-CSRF': active.csrf };
  assert.equal((await suppression(active.admin, 'preparer', { ...autorise, 'X-CSRF': 'fictif' }, choix)).status, 403);
  assert.equal((await suppression(active.admin, 'preparer', autorise, { ...choix, chemin: '/Fictif' })).status, 400);
  assert.equal((await suppression(active.admin, 'confirmer', autorise, { jeton: choix.reference, saisie: 'SUPPRIMER' })).status, 400);
});

test('le renommage de l’imprimante exige le mode commandes, une vraie session, le CSRF et un ticket seul', async t => {
  const { publique, admin, headers, csrf } = await demarrer(t, { env: { AUTH_DESACTIVEE: '1' } });
  const renommage = (base, phase, entetes, corps) => fetch(base + route + 'imprimante/renommer' + phase, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  });
  const choix = { nom: 'Atelier fictif' };
  assert.equal((await renommage(publique, '/preparer', headers, choix)).status, 405);
  assert.equal((await renommage(admin, '/preparer', {}, choix)).status, 401);
  assert.equal((await renommage(admin, '/preparer', { ...headers, Origin: admin, 'X-CSRF': csrf }, choix)).status, 403);
  const active = await demarrer(t, { env: { ATELIER3D_COMMANDES: '1' } });
  const autorise = { ...active.headers, Origin: active.admin, 'X-CSRF': active.csrf };
  assert.equal((await renommage(active.admin, '/preparer', { ...autorise, 'X-CSRF': 'fictif' }, choix)).status, 403);
  for (const corps of [{ nom: '' }, { nom: '   ' }, { nom: 'a'.repeat(257) }, { nom: 12 }, { ...choix, id: 12 }]) {
    assert.equal((await renommage(active.admin, '/preparer', autorise, corps)).status, 400);
  }
  for (const corps of [{}, { jeton: '/faux' }, { jeton: 'a'.repeat(32), saisie: 'RENOMMER' }]) {
    assert.equal((await renommage(active.admin, '', autorise, corps)).status, 400);
  }
});
