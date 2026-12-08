import test from 'node:test';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerSuiviServices, PAS_SERVICES, MAX_MAINTENANCE_MINUTES } from '../server/supervision/services.js';
import { creerSondesServices } from '../server/prive/sources/supervision-services.js';
import { creerApplication } from './serveur-fixture.mjs';

function preparer(t) {
  const dir = mkdtempSync(join(tmpdir(), 'portail-incidents-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('maintenance : aucune alerte pour le service concerné, les autres restent notifiés, expiration automatique', async (t) => {
  const fichier = join(preparer(t), 'supervision.sqlite');
  let date = Date.UTC(2026, 10, 24, 10);
  const etat = { plex: false, kavita: false };
  const discord = [];
  const suivi = () => creerSuiviServices({ fichier, horloge: () => date, lireSauvegardes: async () => ({}),
    sondes: () => ['plex', 'kavita'].map((id) => ({ id, cle: 'fictive', sonder: async () => etat[id] })),
    noterDiscord: (_, e) => discord.push(e.type + ':' + e.variante) });
  // Pose refusée : durée hors bornes, non entière, service inconnu.
  assert.equal(suivi().mettreEnMaintenance('plex', 0), null);
  assert.equal(suivi().mettreEnMaintenance('plex', MAX_MAINTENANCE_MINUTES + 1), null);
  assert.equal(suivi().mettreEnMaintenance('plex', 1.5), null);
  assert.equal(suivi().mettreEnMaintenance('inconnu', 15), null);
  const pose = suivi().mettreEnMaintenance('plex', 15);
  assert.equal(pose.jusqua, date + 15 * 60_000);
  assert.equal(suivi().lireFiche('plex').maintenance.jusqua, pose.jusqua);
  assert.equal(suivi().lireFiche('kavita').maintenance, null);
  await suivi().relever();
  date += PAS_SERVICES;
  await suivi().relever();
  assert.deepEqual(discord, ['service-kavita:incident']);
  // L'incident de Plex est tout de même suivi.
  assert.equal(suivi().lireFiche('plex').incidents.length, 1);
  assert.equal(suivi().lireFiche('plex').incidents[0].resolution, null);
  // La maintenance expire seule : le retour du service est de nouveau notifié.
  date = pose.jusqua + PAS_SERVICES;
  etat.plex = true;
  await suivi().relever();
  assert.equal(suivi().lireFiche('plex').maintenance, null);
  date += PAS_SERVICES;
  await suivi().relever();
  assert.deepEqual(discord, ['service-kavita:incident', 'service-plex:retabli']);
  const db = new DatabaseSync(fichier);
  try { assert.equal(db.prepare('SELECT COUNT(*) n FROM suivi_services_maintenances').get().n, 0); } finally { db.close(); }
  const resolu = suivi().lireFiche('plex').incidents[0];
  assert.ok(resolu.resolution > resolu.debut);
});

test('levée de la maintenance : les alertes reprennent', async (t) => {
  const fichier = join(preparer(t), 'supervision.sqlite');
  let date = Date.UTC(2026, 10, 24, 10);
  const discord = [];
  const suivi = () => creerSuiviServices({ fichier, horloge: () => date, lireSauvegardes: async () => ({}),
    sondes: () => [{ id: 'plex', cle: 'fictive', sonder: async () => false }],
    noterDiscord: (_, e) => discord.push(e.variante) });
  assert.equal(suivi().leverMaintenance('plex'), false);
  suivi().mettreEnMaintenance('plex', 60);
  assert.equal(suivi().leverMaintenance('plex'), true);
  assert.equal(suivi().leverMaintenance('plex'), false);
  await suivi().relever();
  date += PAS_SERVICES;
  await suivi().relever();
  assert.deepEqual(discord, ['incident']);
});

test('historique des incidents borné en nombre, en durée et à l’affichage', async (t) => {
  const fichier = join(preparer(t), 'supervision.sqlite');
  const date = Date.UTC(2026, 10, 24, 10);
  const creer = (horloge) => creerSuiviServices({ fichier, horloge, lireSauvegardes: async () => ({}),
    sondes: () => [{ id: 'plex', cle: 'fictive', sonder: async () => true }] });
  await creer(() => date).relever();
  const db = new DatabaseSync(fichier);
  try {
    const ajouter = db.prepare('INSERT INTO suivi_services_incidents (service, cle, debut, date, resolution) VALUES (?, ?, ?, ?, ?)');
    ajouter.run('plex', 'fictive', date - 40 * 86_400_000, date - 40 * 86_400_000 + 1000, null); // trop ancien
    for (let i = 79; i >= 0; i--) {
      ajouter.run('plex', 'fictive', date - (i + 2) * 3_600_000, date - (i + 1) * 3_600_000, date - (i + 1) * 3_600_000);
    }
  } finally { db.close(); }
  const incidents = creer(() => date).lireFiche('plex').incidents;
  assert.equal(incidents.length, 10);
  assert.equal(incidents[0].debut, date - 2 * 3_600_000);   // le plus récent d'abord
  await creer(() => date + PAS_SERVICES).relever();
  const apres = new DatabaseSync(fichier);
  try {
    assert.equal(apres.prepare('SELECT COUNT(*) n FROM suivi_services_incidents').get().n, 50);
    assert.equal(apres.prepare('SELECT COUNT(*) n FROM suivi_services_incidents WHERE date < ?').get(date - 30 * 86_400_000).n, 0);
  } finally { apres.close(); }
});

test('routes de maintenance : session, origine, CSRF, méthodes et rôle public', async (t) => {
  const dir = preparer(t);
  const env = { DEV: '1', EXIGER_2FA: '0', SUPERVISION_ACTIVE: '1', SUPERVISION_SERVICES: '["plex"]', PLEX_URL: 'http://adresse-privee.test:32400' };
  const app = creerApplication({ dossierDonnees: dir, env, journal: () => {}, sources: {}, medias: {} });
  const suivi = creerSuiviServices({ fichier: join(dir, 'supervision.sqlite'),
    sondes: creerSondesServices({ env, appeler: async () => new Response(null, { status: 200 }) }), lireSauvegardes: async () => ({}) });
  await suivi.relever();
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const csrf = app.auth.session({ headers: { cookie } }, { passif: true }).csrf;
  const chemin = '/admin/api/prive/services-supervises/plex/maintenance';
  const appel = async (serveur, url, { method = 'POST', session = true, origine = 'http://localhost', jeton = csrf, corps = { minutes: 15 } } = {}) => {
    let statut;
    const requete = Object.assign(new EventEmitter(), {
      url, method, socket: { remoteAddress: '127.0.0.1' }, destroy() {},
      headers: { host: 'localhost', 'content-type': 'application/json', ...(origine ? { origin: origine } : {}),
        ...(session ? { cookie } : {}), ...(session && jeton ? { 'x-csrf': jeton } : {}) },
    });
    setTimeout(() => { if (corps !== undefined) requete.emit('data', Buffer.from(JSON.stringify(corps))); requete.emit('end'); }, 20);
    await serveur.listeners('request')[0](requete, { setHeader() {}, writeHead(code) { statut = code; }, end() {} });
    return statut;
  };
  const maintenance = () => suivi.lireFiche('plex').maintenance;
  assert.equal(await appel(app.admin, chemin, { session: false }), 401);
  assert.equal(await appel(app.admin, chemin, { origine: 'http://autre.test' }), 403);
  assert.equal(await appel(app.admin, chemin, { origine: null }), 403);
  assert.equal(await appel(app.admin, chemin, { jeton: 'faux' }), 403);
  assert.equal(await appel(app.admin, chemin, { jeton: '' }), 403);
  // Le rôle public n'expose aucune écriture : refus avant toute route privée.
  for (const method of ['POST', 'DELETE']) assert.ok([404, 405].includes(await appel(app.publique, chemin, { method })));
  assert.equal(await appel(app.admin, chemin, { method: 'GET' }), 405);
  assert.equal(await appel(app.admin, chemin, { method: 'PUT' }), 405);
  assert.equal(maintenance(), null);
  assert.equal(await appel(app.admin, chemin, { corps: { minutes: 0 } }), 400);
  assert.equal(await appel(app.admin, chemin, { corps: { minutes: 100000 } }), 400);
  assert.equal(await appel(app.admin, chemin, { corps: { minutes: '15' } }), 400);
  assert.equal(await appel(app.admin, '/admin/api/prive/services-supervises/kavita/maintenance'), 400);
  assert.equal(maintenance(), null);
  assert.equal(await appel(app.admin, chemin, { method: 'DELETE', session: false }), 401);
  assert.equal(await appel(app.admin, chemin), 200);
  assert.ok(maintenance().jusqua > Date.now());
  assert.equal(await appel(app.admin, chemin, { method: 'DELETE', jeton: 'faux' }), 403);
  assert.ok(maintenance());
  assert.equal(await appel(app.admin, chemin, { method: 'DELETE', corps: undefined }), 200);
  assert.equal(maintenance(), null);
  assert.equal(await appel(app.admin, chemin, { method: 'DELETE', corps: undefined }), 404);
});
