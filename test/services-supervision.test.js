import test from 'node:test';
import assert from 'node:assert/strict';
import { creerSondesServices } from '../server/prive/sources/supervision-services.js';
import { creerSuiviServices, PAS_SERVICES } from '../server/supervision/services.js';
import { creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { creerLecteurSauvegardes } from '../server/prive/sources/sauvegardes.js';
import { creerApplication } from './serveur-fixture.mjs';
import { valider, projectionPublique } from '../server/disposition.js';

test('sondes fixes, HTTPS strict et catalogue sans redirection suivie', async () => {
  const env = { PLEX_URL: 'http://plex.local:32400/', FREEBOX_URL: 'https://mafreebox.local',
    SUPERVISION_SERVICES: JSON.stringify([
      'plex', { service: 'freebox', https: 'https://exemple.test/sante' },
      { service: 'kavita', https: 'http://invalide.test/' }, 'inconnu',
    ]) };
  const appels = [];
  const sondes = creerSondesServices({ env, appeler: async (url, options) => {
    appels.push([url.href, options.method, options.redirect]);
    return new Response(null, { status: 302, headers: { Location: 'https://ailleurs.test/' } });
  } })();
  assert.deepEqual(sondes.map((s) => s.id), ['plex', 'freebox']);
  assert.equal(await sondes[0].sonder(), true);
  assert.equal(await sondes[1].sonder(), false);
  assert.deepEqual(appels, [
    ['http://plex.local:32400/web', 'HEAD', 'manual'],
    ['https://exemple.test/sante', 'HEAD', 'manual'],
  ]);
});

test('historique, observation manquante et alertes persistantes sur panne, retour et sauvegarde ancienne', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-services-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fichier = join(dir, 'supervision.sqlite');
  let date = Date.UTC(2026, 10, 24, 10);
  let disponible = false, sauvegarde = date - 10 * 86_400_000, replis = 0;
  const suivi = () => creerSuiviServices({ fichier, horloge: () => date,
    sondes: () => [{ id: 'plex', cle: 'configuration', sonder: async () => disponible }],
    lireSauvegardes: async () => { replis++; return { portail: [{ id: 'portail', date: sauvegarde }] }; },
  });
  const lireCentre = () => {
    const db = new DatabaseSync(fichier);
    try { return creerCentreNotifications(db).lire(date); } finally { db.close(); }
  };
  await Promise.all([suivi().relever(), suivi().relever()]);
  assert.deepEqual(lireCentre().map((n) => n.type), ['sauvegarde-portail']);
  date += PAS_SERVICES;
  await suivi().relever();
  assert.equal(lireCentre()[0].type, 'service-plex');
  date += 2 * PAS_SERVICES;
  disponible = true;
  await suivi().relever();
  assert.match(lireCentre()[0].texte, /indisponible/);
  date += PAS_SERVICES;
  await suivi().relever();
  const { services: [plex], sauvegardes } = suivi().lire();
  assert.equal(plex.disponibilite24h, 50);
  assert.equal(plex.disponibilite7j, 50);
  assert.equal(plex.historique.reduce((n, x) => n + x.observations, 0), 4);
  assert.match(lireCentre()[0].texte, /répond de nouveau/);
  assert.equal(sauvegardes[0].ancienne, true);
  assert.ok(replis <= 2);
  date += 60 * 60_000;
  sauvegarde = date;
  await suivi().relever();
  assert.equal(suivi().lire().sauvegardes[0].ancienne, false);
  date += 8 * 86_400_000;
  await suivi().relever();
  assert.equal(suivi().lire().services[0].disponibilite7j, 100);
  const db = new DatabaseSync(fichier);
  try { assert.equal(db.prepare('SELECT COUNT(*) n FROM suivi_services_releves').get().n, 1); }
  finally { db.close(); }
});

test('sauvegardes : date locale, succès DSM et copie du portail sans consulter une ancienne adresse HA', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-sauvegardes-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dossier = join(dir, 'sauvegardes');
  mkdirSync(dossier);
  const fichier = join(dossier, 'disposition-000001.json');
  writeFileSync(fichier, '{}');
  const date = Date.UTC(2026, 10, 19, 18);
  utimesSync(fichier, date / 1000, date / 1000);
  symlinkSync(fichier, join(dossier, 'disposition-000002.json'));
  writeFileSync(join(dossier, 'autre-copie.json'), '{}');
  const appels = [];
  const lecture = creerLecteurSauvegardes({ dossierDonnees: dir, env: {
    HOMEASSISTANT_URL: 'http://ha.test:8123', HOMEASSISTANT_TOKEN: 'jeton-fictif',
    SYNOLOGY_URL: 'https://dsm.test:5001', SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'secret-fictif',
  }, appeler: async (url, options) => {
    appels.push([url, options]);
    if (url.pathname.endsWith('auth.cgi')) return Response.json({ success: true, data: { sid: 'session-fictive' } });
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Cookie, 'id=session-fictive');
    assert.equal(url.searchParams.get('api'), 'SYNO.Backup.Task');
    return Response.json({ success: true, data: { task_list: [
      { repo_id: 12, name: '/chemin/à/ne/pas/projeter', last_bkp_result: 'done', last_bkp_end_time: '2026/11/20 01:30:00' },
      { repo_id: 17, last_bkp_result: 'failed', last_bkp_time: '2026/11/22 01:30:00' },
      { repo_id: 24, last_bkp_result: 'done', last_bkp_time: '2026/03/29 02:30:00' },
    ] } });
  } });
  assert.deepEqual(await lecture(), {
    portail: [{ id: 'portail', date }],
    synology: [{ id: 'synology-12', date: Date.UTC(2026, 10, 20, 0, 30) },
      { id: 'synology-17', date: null }, { id: 'synology-24', date: null }],
  });
  assert.ok(appels.every(([url]) => url.hostname === 'dsm.test'));
  assert.ok(appels.every(([, options]) => ['manual', 'error'].includes(options.redirect)));
});

test('relevé privé : authentification, lecture seule et aucune projection publique', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'portail-route-services-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = creerApplication({ dossierDonnees: dir, env: { DEV: '1', EXIGER_2FA: '0', SUPERVISION_ACTIVE: '1',
    SUPERVISION_SERVICES: '["plex"]', PLEX_URL: 'http://adresse-privee.test:32400' }, journal: () => {},
    sources: {}, medias: {},
  });
  const suivi = creerSuiviServices({ fichier: join(dir, 'supervision.sqlite'),
    sondes: creerSondesServices({ env: { PLEX_URL: 'http://adresse-privee.test:32400' }, appeler: async () => new Response(null, { status: 200 }) }),
    lireSauvegardes: async () => ({}),
  });
  await suivi.relever();
  const chemin = '/admin/api/prive/services-supervises';
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const csrf = app.auth.session({ headers: { cookie } }, { passif: true }).csrf;
  const appel = async (serveur, url, { avecSession = true, method = 'GET' } = {}) => {
    const entetes = {};
    let statut, corps;
    await serveur.listeners('request')[0]({
      url, method, socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost', origin: 'http://localhost', ...(avecSession ? { cookie, 'x-csrf': csrf } : {}) },
    }, {
      setHeader: (cle, valeur) => { entetes[cle] = valeur; },
      writeHead: (code, extra) => { statut = code; Object.assign(entetes, extra); },
      end: (valeur) => { corps = JSON.parse(valeur); },
    });
    return { statut, corps, entetes };
  };
  assert.equal((await appel(app.admin, chemin, { avecSession: false })).statut, 401);
  assert.equal((await appel(app.publique, chemin)).statut, 404);
  assert.equal((await appel(app.admin, chemin + '?cible=https://invalide.test')).statut, 400);
  assert.equal((await appel(app.admin, chemin, { method: 'POST' })).statut, 405);
  const reponse = await appel(app.admin, chemin);
  assert.equal(reponse.statut, 200);
  assert.equal(reponse.entetes['Cache-Control'], 'no-store');
  assert.equal(reponse.corps.services[0].nom, 'Plex');
  assert.doesNotMatch(JSON.stringify(reponse.corps), /adresse-privee|32400|configuration/);

  const disposition = app.stockage.lire();
  disposition.widgets['essai-services'] = { type: 'prive-services', label: 'Supervision', config: {} };
  for (const [w, h] of [[2, 2], [4, 2], [4, 4], [4, 6]]) {
    const d = structuredClone(disposition);
    d.pages = [d.pages.find((p) => !p.prive),
      { id: 'essai', prive: true, elements: [{ id: 'essai-services', type: 'widget', col: 0, lig: 0, w, h }] }];
    assert.equal(valider(d).ok, h !== 6, JSON.stringify(valider(d).erreurs));
    if (h !== 6) assert.equal(Object.hasOwn(projectionPublique(valider(d).disposition).widgets, 'essai-services'), false);
    d.pages.at(-1).prive = false;
    const publice = valider(d);
    assert.equal(publice.ok, h !== 6, JSON.stringify(publice.erreurs));
    if (h !== 6) assert.equal(Object.values(projectionPublique(publice.disposition).widgets).some((widget) => widget.type === 'vitrine'), true);
  }
});

test('TCP fixe et Cloudflare : sondes fermées, sans réponse ou identifiant sensible projeté', async () => {
  const compte = '1'.repeat(32), tunnel = '00000000-0000-0000-0000-000000000001';
  const env = {
    SYNOLOGY_URL: 'https://nas.test:5001',
    CLOUDFLARED_ACCOUNT_ID: compte, CLOUDFLARED_TUNNEL_ID: tunnel, CLOUDFLARED_TOKEN: 'jeton-fictif',
    SUPERVISION_SERVICES: JSON.stringify([
      'synology', 'cloudflare', { service: 'freebox', tcp: '[::1]:443' },
      { service: 'radarr', tcp: '169.254.169.254:80' }, { service: 'sonarr', tcp: 'sonarr.test:70000' },
    ]),
  };
  const connexions = [], sockets = [];
  const sondes = creerSondesServices({
    env,
    connecter(options) {
      const socket = new EventEmitter();
      connexions.push(options);
      sockets.push(socket);
      socket.destroy = () => { socket.ferme = true; };
      queueMicrotask(() => socket.emit('connect'));
      return socket;
    },
    appeler: async (url, options) => {
      assert.equal(url.origin, 'https://api.cloudflare.com');
      assert.equal(options.headers.Authorization, 'Bearer jeton-fictif');
      return Response.json({ success: true, result: { status: 'degraded', autre: 'secret-ne-pas-projeter' } });
    },
  })();
  assert.deepEqual(sondes.map(({ id }) => id), ['synology', 'cloudflare', 'freebox']);
  assert.deepEqual(await Promise.all(sondes.map(({ sonder }) => sonder())), [true, false, true]);
  assert.deepEqual(connexions, [{ host: 'nas.test', port: 5001 }, { host: '::1', port: 443 }]);
  assert.ok(sockets.every((socket) => socket.ferme));
});
