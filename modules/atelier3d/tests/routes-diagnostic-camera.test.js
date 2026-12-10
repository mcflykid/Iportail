import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { route, demarrer } from './serveur-atelier-fictif.mjs';

test('le renommage relaie la session au lecteur et projette le plan sans champ interne', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-renommage-');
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
      if (req.url === '/imprimante/renommer/preparer') {
        assert.deepEqual(corps, { nom: 'Atelier du garage' });
        return res.end(JSON.stringify({ jeton: 'd'.repeat(32), ancien: 'Atelier fictif', nom: 'Atelier du garage', interne: 12 }));
      }
      assert.equal(req.url, '/imprimante/renommer');
      assert.deepEqual(corps, { jeton: 'd'.repeat(32) });
      res.end(JSON.stringify({ etat: 'acceptee', interne: 12 }));
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '1' } });
  const envoyer = (suffixe, corps) => fetch(admin + route + 'imprimante/renommer' + suffixe, {
    method: 'POST', headers: { ...headers, Origin: admin, 'X-CSRF': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify(corps),
  });
  const plan = await envoyer('/preparer', { nom: 'Atelier du garage' });
  assert.equal(plan.status, 200);
  assert.deepEqual(await plan.json(), { jeton: 'd'.repeat(32), ancien: 'Atelier fictif', nom: 'Atelier du garage' });
  const resultat = await envoyer('', { jeton: 'd'.repeat(32) });
  assert.equal(resultat.status, 200);
  assert.deepEqual(await resultat.json(), { etat: 'acceptee' });
});

test('le flux caméra authentifié fonctionne avec commandes physiques désactivées et une action fermée', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-camera-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end(JSON.stringify({ camera_disponible: true }));
      if (req.url === '/pilotage/journal') return res.end(JSON.stringify({ journal: [
        { action: 'ouvrir-camera', date: 1, resultat: 'acceptee' }, { action: 'pause', date: 2, resultat: 'acceptee' },
      ] }));
      if (!['/camera/ouvrir', '/camera/presence', '/camera/fermer', '/camera/diagnostic'].includes(req.url) || req.method !== 'POST') {
        res.statusCode = 404; return res.end('{}');
      }
      let recu = '';
      for await (const bloc of req) recu += bloc;
      const champs = JSON.parse(recu);
      if (!/^[a-f0-9]{64}$/.test(champs.session) || Object.hasOwn(champs, 'order_id')
          || req.headers.cookie || req.headers['x-csrf']) {
        res.statusCode = 400; return res.end('{}');
      }
      const ouvrir = req.url === '/camera/ouvrir';
      if (champs.lecteur === 'f'.repeat(32)) {
        return res.end(JSON.stringify(ouvrir
          ? { etat: 'indisponible', echec: { raison: 'transport_non_pris_en_charge', interne: 'fictif',
            diagnostic: [{ id: 'demande', etat: 'ok', interne: 'fictif' }, { id: 'inconnu', etat: 'ok' }] } }
          : { etat: 'fermee', diagnostic: [{ id: 'acquittee', etat: 'ok', interne: 'fictif' }], interne: 'fictif' }));
      }
      res.end(JSON.stringify({ etat: req.url === '/camera/fermer' ? 'fermee' : 'ouverte',
        ...(ouvrir && { session: { client_uid: 12, duree_s: 30, interne: 'fictif' } }), interne: 'fictif',
      }));
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const lignes = [];
  const { admin, publique, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '0' },
    journal: ligne => lignes.push(String(ligne)) });
  const chemin = route + 'camera/';
  const lecteur = 'a'.repeat(32), imprimante = 'b'.repeat(32);
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
  const envoyer = (base, action, corps, entetes = autorise) => fetch(base + chemin + action, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  });
  assert.equal((await envoyer(publique, 'ouvrir', { lecteur, imprimante })).status, 405);
  assert.equal((await envoyer(admin, 'ouvrir', { lecteur, imprimante }, {})).status, 401);
  assert.equal((await envoyer(admin, 'ouvrir', { lecteur, imprimante }, { ...headers, Origin: admin })).status, 403);
  // #892 : chaque écriture de la caméra exige la session, l’origine exacte et le jeton CSRF.
  for (const [action, corps] of [['ouvrir', { lecteur, imprimante }], ['presence', { lecteur }], ['fermer', { lecteur }],
    ['diagnostic', { lecteur }], ['echec', { lecteur, raison: 'injoignable' }]]) {
    assert.equal((await envoyer(admin, action, corps, { Origin: admin, 'X-CSRF': csrf })).status, 401, action + ' sans session');
    assert.equal((await envoyer(admin, action, corps, { ...headers, 'X-CSRF': csrf })).status, 403, action + ' sans origine');
    assert.equal((await envoyer(admin, action, corps, { ...headers, Origin: 'https://autre.invalid', 'X-CSRF': csrf })).status, 403,
      action + ' d’une autre origine');
    assert.equal((await envoyer(admin, action, corps, { ...headers, Origin: admin })).status, 403, action + ' sans CSRF');
    assert.equal((await envoyer(admin, action, corps, { ...headers, Origin: admin, 'X-CSRF': 'f'.repeat(64) })).status, 403,
      action + ' avec un faux CSRF');
  }
  assert.equal((await envoyer(admin, 'ouvrir', { lecteur, imprimante, order_id: 4 })).status, 400);
  assert.equal((await envoyer(admin, 'fermer', { lecteur, imprimante })).status, 400);
  const debut = await envoyer(admin, 'ouvrir', { lecteur, imprimante });
  assert.equal(debut.status, 200);
  assert.equal(debut.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await debut.json(), { etat: 'ouverte', session: { client_uid: 12, duree_s: 30 } });
  assert.deepEqual(await (await envoyer(admin, 'presence', { lecteur })).json(), { etat: 'ouverte' });
  assert.deepEqual(await (await envoyer(admin, 'fermer', { lecteur })).json(), { etat: 'fermee' });
  const echec = 'f'.repeat(32);
  assert.deepEqual(await (await envoyer(admin, 'ouvrir', { lecteur: echec, imprimante })).json(), {
    etat: 'indisponible', echec: { raison: 'transport_non_pris_en_charge', diagnostic: [{ id: 'demande', etat: 'ok' }] } });
  assert.deepEqual(await (await envoyer(admin, 'diagnostic', { lecteur: echec })).json(), {
    etat: 'fermee', diagnostic: [{ id: 'acquittee', etat: 'ok' }] });
  const journal = await fetch(admin + route + 'commandes/journal', { headers }).then(r => r.json());
  assert.deepEqual(journal, { actives: false, journal: [{ action: 'ouvrir-camera', date: 1, resultat: 'acceptee' }] });
  // #875 : un direct sans image laisse une trace au journal, d’un code fixe, sans rien relayer au lecteur.
  assert.equal((await envoyer(admin, 'echec', { lecteur, raison: 'injoignable' }, {})).status, 401);
  assert.equal((await envoyer(admin, 'echec', { lecteur, raison: 'injoignable' }, { ...headers, Origin: admin })).status, 403);
  for (const corps of [{ lecteur, raison: 'wss://hote-fictif.invalid' }, { lecteur }, { lecteur: 'x', raison: 'injoignable' },
    { lecteur, raison: 'injoignable', url: 'https://fictif.invalid' }]) {
    assert.equal((await envoyer(admin, 'echec', corps)).status, 400);
  }
  const trace = await envoyer(admin, 'echec', { lecteur, raison: 'injoignable' });
  assert.equal(trace.status, 200);
  assert.deepEqual(await trace.json(), { etat: 'notee' });
  const traces = lignes.filter(l => l.includes('camera_'));
  assert.equal(traces.length, 1);
  assert.match(traces[0], /AVERTISSEMENT.*Caméra de l’imprimante injoignable : aucune image dans le délai\..*camera_injoignable/);
  assert.doesNotMatch(lignes.join('\n'), /fictif\.invalid|a{32}/);
});

test('le diagnostic est privé, la capture exige la session, l’origine et le CSRF, et seule la forme des rapports traverse', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-diagnostic-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const echantillon = { secondes: 1.5, nature: 'tempature', etiquettes: { type: 'tempature' }, repetitions: 2,
      champs: { 'data.buse': { type: 'décimal' }, 'data.slots': { type: 'liste', longueur: 4 } },
      cles_masquees: 0, tronque: false, valeur_brute: 'a-exclure-fictive' };
    const capture = { version: 1, en_cours: true, fenetre_s: 300, ecoule_s: 4, recus: { mqtt: 2, cloud: 0 },
      echantillons: { mqtt: [echantillon], cloud: [] } };
    const diagnostic = { constats: ['horloge_decalee'], age_cloud_s: 12, flux_mqtt: 'actif', ecart_horloge_s: -300.5, capture };
    require('node:http').createServer(async (req, res) => {
      if (req.url === '/etat') return res.end('{}');
      let recu = '';
      for await (const bloc of req) recu += bloc;
      if (req.url === '/diagnostic' && req.method === 'GET') return res.end(JSON.stringify(diagnostic));
      if (req.url === '/diagnostic/capture' && req.method === 'POST' && recu === '{}' && !req.headers.cookie) {
        return res.end(JSON.stringify({ etat: 'demarree' }));
      }
      res.statusCode = 404; res.end('{}');
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, publique, headers, csrf } = await demarrer(t, { python: lanceur, env: { ATELIER3D_COMMANDES: '0' } });
  const lecture = route + 'diagnostic', capture = lecture + '/capture';
  assert.equal((await fetch(publique + lecture, { headers })).status, 404);
  assert.equal((await fetch(admin + lecture)).status, 401);
  assert.equal((await fetch(admin + lecture + '?x=1', { headers })).status, 400);
  assert.equal((await fetch(admin + capture, { headers })).status, 405);
  const poster = (base, entetes, corps = '{}') => fetch(base + capture, {
    method: 'POST', headers: { ...entetes, 'Content-Type': 'application/json' }, body: corps });
  const autorise = { ...headers, Origin: admin, 'X-CSRF': csrf };
  assert.equal((await poster(publique, autorise)).status, 405);
  assert.equal((await poster(admin, {})).status, 401);
  assert.equal((await poster(admin, { ...headers, Origin: admin })).status, 403);
  assert.equal((await poster(admin, { ...autorise, Origin: publique })).status, 403);
  assert.equal((await poster(admin, autorise, '{"x":1}')).status, 400);
  assert.equal((await poster(admin, autorise, '[]')).status, 400);
  const demarree = await poster(admin, autorise);
  assert.equal(demarree.status, 200);
  assert.equal(demarree.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await demarree.json(), { etat: 'demarree' });
  // Le lecteur ajoute ici un champ brut : la projection le retire plutôt que de le relayer.
  const projete = await fetch(admin + lecture, { headers });
  assert.equal(projete.status, 200);
  assert.equal(projete.headers.get('Cache-Control'), 'private, no-store');
  const corps = await projete.json();
  assert.deepEqual(corps.constats, ['horloge_decalee']);
  assert.equal(corps.capture.echantillons.mqtt[0].champs['data.slots'].longueur, 4);
  assert.doesNotMatch(JSON.stringify(corps), /a-exclure-fictive|valeur_brute/);
});

test('la projection du diagnostic ne garde que les formes, et refuse toute valeur ou forme hors contrat', async () => {
  const { projeterDiagnostic } = await import('../diagnostic-rapports.mjs');
  const base = { constats: [], age_cloud_s: null, flux_mqtt: 'repos', ecart_horloge_s: null, capture: null };
  assert.deepEqual(projeterDiagnostic(base), base);
  const echantillon = { secondes: 0, nature: 'fan', etiquettes: {}, repetitions: 1, champs: {}, cles_masquees: 0,
    tronque: false };
  const capture = { en_cours: false, fenetre_s: 300, ecoule_s: 300, recus: { mqtt: 1, cloud: 0 },
    echantillons: { mqtt: [echantillon], cloud: [] } };
  const projetee = projeterDiagnostic({ ...base, constats: ['cloud_ancien'], age_cloud_s: 200, ecart_horloge_s: -3.2,
    capture: { ...capture, interne: 'a-exclure-fictive' } });
  assert.deepEqual(projetee.capture.recus, { mqtt: 1, cloud: 0 });
  assert.doesNotMatch(JSON.stringify(projetee), /a-exclure-fictive/);
  const avec = champs => ({ ...base, capture: { ...capture, echantillons: { mqtt: [{ ...echantillon, ...champs }], cloud: [] } } });
  const mauvais = [
    { ...base, constats: ['inconnu'] }, { ...base, constats: ['mqtt_muet', 'mqtt_muet'] }, { ...base, flux_mqtt: 'x' },
    { ...base, age_cloud_s: -1 }, { ...base, age_cloud_s: '3' }, { ...base, ecart_horloge_s: NaN },
    { ...base, constats: null }, { ...base, capture: { ...capture, en_cours: 'oui' } },
    { ...base, capture: { ...capture, echantillons: { ...capture.echantillons, mqtt: new Array(81).fill(echantillon) } } },
    avec({ nature: 'valeur libre' }), avec({ etiquettes: { type: 'a b' } }), avec({ etiquettes: { autre: 'x' } }),
    avec({ champs: { 'a b': { type: 'entier' } } }),
    avec({ champs: { champ: { type: 'entier', valeur: 12 } } }), avec({ champs: { champ: { type: 'secret' } } }),
    null, [], 'x',
  ];
  for (const cas of mauvais) assert.throws(() => projeterDiagnostic(cas), /Diagnostic invalide/);
});

test('les notes du micrologiciel sont privées, en lecture seule et projetées en texte brut', async t => {
  const temporaire = await mkdtemp('/tmp/atelier-micrologiciel-');
  t.after(() => rm(temporaire, { recursive: true, force: true }));
  const moteur = join(temporaire, 'moteur.cjs'), lanceur = join(temporaire, 'lanceur');
  await writeFile(moteur, `
    const notes = { etat: 'disponible', version_actuelle: '1.2.0.0', version_disponible: '1.2.3.4', obligatoire: false,
      wiki_indisponible: false, interne: 'a-exclure-fictive',
      notes: [{ role: 'disponible', version: '1.2.3.4', source: 'wiki', publie: '2026-01-15', lignes: ['Ligne\\u0007 fictive'], jeton: 'a-exclure-fictive' }] };
    require('node:http').createServer((req, res) => {
      if (req.url === '/etat') return res.end('{}');
      if (req.url === '/micrologiciel' && req.method === 'GET') return res.end(JSON.stringify(notes));
      res.statusCode = 404; res.end('{}');
    }).listen(process.argv[2]);
  `);
  await writeFile(lanceur, `#!/bin/sh\nexec "${process.execPath}" "${moteur}" "$3"\n`, { mode: 0o700 });
  const { admin, publique, headers, csrf } = await demarrer(t, { python: lanceur });
  const lecture = route + 'micrologiciel';
  assert.equal((await fetch(publique + lecture, { headers })).status, 404);
  assert.equal((await fetch(admin + lecture)).status, 401);
  assert.equal((await fetch(admin + lecture + '?x=1', { headers })).status, 400);
  for (const methode of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const reponse = await fetch(admin + lecture, { method: methode, headers: { ...headers, Origin: admin, 'X-CSRF': csrf,
      'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(reponse.status, 405, methode);
    assert.equal(reponse.headers.get('Allow'), 'GET');
  }
  const reponse = await fetch(admin + lecture, { headers });
  assert.equal(reponse.status, 200);
  assert.equal(reponse.headers.get('Cache-Control'), 'private, no-store');
  const corps = await reponse.json();
  assert.equal(corps.notes[0].lignes[0], 'Ligne  fictive');
  assert.doesNotMatch(JSON.stringify(corps), /a-exclure-fictive/);
});

test('la projection des notes du micrologiciel refuse toute forme hors contrat', async () => {
  const { projeterMicrologiciel } = await import('../micrologiciel.mjs');
  const note = { role: 'actuelle', version: '1.2.0.0', source: 'cloud', publie: null, lignes: ['Texte <b>brut</b>'] };
  const base = { etat: 'disponible', version_actuelle: '1.2.0.0', version_disponible: null, obligatoire: false,
    wiki_indisponible: true, notes: [note] };
  assert.deepEqual(projeterMicrologiciel({ etat: 'cloud_indisponible', interne: 'x' }), { etat: 'cloud_indisponible' });
  assert.deepEqual(projeterMicrologiciel(base), base);
  const mauvais = [
    { ...base, etat: 'autre' }, { ...base, notes: [{ ...note, source: 'ailleurs' }] },
    { ...base, notes: [{ ...note, version: 'x.y' }] }, { ...base, notes: [{ ...note, publie: 'hier' }] },
    { ...base, notes: [{ ...note, lignes: [] }] }, { ...base, notes: [{ ...note, lignes: [1] }] },
    { ...base, notes: [{ ...note, lignes: ['x'.repeat(401)] }] }, { ...base, notes: [note, note] },
    { ...base, version_actuelle: '1.2.0.0; rm' }, { ...base, obligatoire: 'oui' }, null, [],
  ];
  for (const cas of mauvais) assert.throws(() => projeterMicrologiciel(cas), /Notes de micrologiciel invalides/);
});
