import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { lireManifestesModules } from '../server/prive/modules.js';
import { creerRechercheContenus, fournisseursDeclares, requeteValide } from '../server/recherche-contenus.js';
import { creerFournisseursRecherche } from '../server/recherche-routes.js';
import { creerApplication } from './serveur-fixture.mjs';

async function get(serveur, chemin, methode = 'GET', entetes = '') {
  const blocs = [];
  const socket = new Duplex({ read() {}, write(bloc, _, finir) { blocs.push(bloc); finir(); } });
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const fin = once(socket, 'finish');
  serveur.emit('connection', socket);
  socket.push(Buffer.from(`${methode} ${chemin} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n${entetes}\r\n`));
  await fin;
  socket.destroy();
  const brut = Buffer.concat(blocs), separateur = brut.indexOf('\r\n\r\n');
  return { statut: Number(brut.toString('utf8', 0, separateur).split(' ')[1]), corps: brut.subarray(separateur + 4).toString('utf8') };
}

test('la requête est bornée : vide, trop longue ou contenant un octet nul est refusée', () => {
  assert.equal(requeteValide(' ciel '), 'ciel');
  for (const v of ['', '   ', 'a'.repeat(101), 'a\0b', undefined, 42]) assert.equal(requeteValide(v), null);
});

test('un fournisseur lent, en erreur ou bavard est borné sans gêner les autres', async () => {
  const chercher = creerRechercheContenus({ delai: 30, fournisseurs: [
    { module: 'lent', type: 'Lent', chercher: () => new Promise(() => {}) },
    { module: 'casse', type: 'Cassé', chercher: () => { throw new Error('secret interne'); } },
    { module: 'ok', type: 'Article', chercher: () => Array.from({ length: 50 }, (_, i) => ({
      titre: (i === 0 ? '\u0007Titre ' : 'Titre ') + 'x'.repeat(500), detail: 'd'.repeat(500),
      lien: i === 1 ? 'javascript:alert(1)' : 'https://exemple.test/a' + i })) },
  ] });
  const debut = Date.now();
  const { resultats } = await chercher('titre');
  assert.ok(Date.now() - debut < 1000);
  assert.ok(resultats.length <= 6 && resultats.every((r) => r.module === 'ok'));
  assert.ok(resultats.every((r) => r.titre.length <= 160 && r.detail.length <= 120 && !/[\u0000-\u001f]/.test(r.titre)));
  assert.equal(resultats[1].lien, null, 'un lien non http(s) est retiré');
  assert.doesNotMatch(JSON.stringify(resultats), /secret interne/);
});

test('une déclaration sans fournisseur est ignorée avec un diagnostic limité à l’ID, une seule fois', () => {
  const modules = new Map([
    ['connu', { portee: 'publique', recherche: { type: 'Doc' } }],
    ['orphelin', { portee: 'publique', recherche: { type: 'Doc' } }],
    ['prive', { portee: 'privee', recherche: { type: 'Doc' } }],
    ['muet', { portee: 'publique', recherche: null }],
  ]);
  const messages = [], signales = new Set();
  const registre = { connu: (type) => ({ module: 'connu', type, chercher: () => [] }) };
  for (let i = 0; i < 2; i++) {
    const f = fournisseursDeclares(modules, registre, (m) => messages.push(m), signales);
    assert.deepEqual(f.map((x) => x.module), ['connu']);
  }
  assert.deepEqual(messages, ['[recherche] Aucun fournisseur de recherche pour le module orphelin.']);
});

test('le manifeste déclare le point d’extension et ignore une déclaration invalide', () => {
  const manifestes = lireManifestesModules(new URL('../modules/', import.meta.url).pathname);
  assert.deepEqual(manifestes.get('actualites').recherche, { type: 'Article' });
  assert.deepEqual(manifestes.get('serveur').recherche, { type: 'Service' });
  assert.equal(manifestes.get('calendrier').recherche, null);
});

test('la route /api/recherche sert les contenus publics, en GET borné, selon le rôle et les modules actifs', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'recherche-contenus-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const publique = creerApplication({ dossierDonnees: dossier, role: 'public', env: {}, journal() {} });
  const reponse = await get(publique.publique, '/api/recherche?q=' + encodeURIComponent('Ciel'));
  assert.equal(reponse.statut, 200);
  const { resultats } = JSON.parse(reponse.corps);
  assert.ok(resultats.length > 0 && resultats.every((r) => r.module === 'actualites' && r.type === 'Article'));
  assert.deepEqual(Object.keys(resultats[0]).sort(), ['detail', 'lien', 'module', 'titre', 'type']);
  assert.equal(JSON.parse((await get(publique.publique, '/api/recherche?q=zzzaucun')).corps).resultats.length, 0);
  for (const q of ['', '%20', 'a'.repeat(101), 'ci%00el']) assert.equal((await get(publique.publique, '/api/recherche?q=' + q)).statut, 400);
  assert.equal((await get(publique.publique, '/api/recherche')).statut, 400);
  assert.equal((await get(publique.publique, '/api/recherche?q=a', 'POST')).statut, 405);
});

test('un module Actualités désactivé ne renvoie rien', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'recherche-contenus-off-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { MODULES_DESACTIVES: 'actualites' }, journal() {} });
  const reponse = await get(app.publique, '/api/recherche?q=ciel');
  assert.equal(reponse.statut, 200);
  assert.deepEqual(JSON.parse(reponse.corps).resultats, []);
});

test('un module privé n’est retenu que pour la route à session réelle, et sa cible reste un identifiant court', async () => {
  // Le fournisseur d’Actualités vient de son sources.mjs, comme le registre des modules le donne.
  const modules = new Map([['serveur', { portee: 'privee', recherche: { type: 'Service' },
    chargerSources: () => import('../modules/serveur/sources.mjs') }], ['actualites', { portee: 'publique', recherche: { type: 'Article' },
    chargerSources: () => import('../modules/actualites/sources.mjs') }]]);
  const registre = creerFournisseursRecherche({ modules, services: { actualites: async () => null, serveur: () => [
    { id: 'plex', nom: 'Plex', disponible: true }, { id: 'sonarr', nom: 'Sonarr', disponible: false }] } });
  assert.deepEqual(fournisseursDeclares(modules, registre).map((f) => f.module), ['actualites']);
  const prives = fournisseursDeclares(modules, registre, () => {}, new Set(), { prive: true });
  assert.deepEqual(prives.map((f) => f.module), ['serveur', 'actualites']);
  const { resultats } = await creerRechercheContenus({ fournisseurs: [prives[0]] })('PLEX');
  assert.deepEqual(resultats, [{ module: 'serveur', type: 'Service', titre: 'Plex', detail: 'Disponible', lien: null, cible: 'plex' }]);
  const { resultats: rejetes } = await creerRechercheContenus({ fournisseurs: [{ module: 'x', type: 'T',
    chercher: () => [{ titre: 'a', cible: '../etc' }, { titre: 'b', cible: 'ok-1' }] }] })('a');
  assert.deepEqual(rejetes.map((r) => r.cible), [undefined, 'ok-1']);
  assert.equal((await registre.serveur('Service').chercher('zzz')).length, 0);
});

test('la route privée /admin/api/prive/recherche exige une vraie session, un GET borné et respecte les modules actifs', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'recherche-contenus-prive-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const app = creerApplication({ dossierDonnees: dossier, role: 'tout', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  const cookie = 'Cookie: ' + app.auth.nomCookie + '=' + app.auth.creerSession().jeton + '\r\n';
  const chemin = '/admin/api/prive/recherche?q=';
  assert.equal((await get(app.admin, chemin + 'ciel')).statut, 401, 'sans session');
  const avec = await get(app.admin, chemin + 'ciel', 'GET', cookie);
  assert.equal(avec.statut, 200);
  assert.ok(JSON.parse(avec.corps).resultats.every((r) => ['actualites', 'serveur'].includes(r.module)));
  for (const q of ['', 'a'.repeat(101), 'ci%00el']) assert.equal((await get(app.admin, chemin + q, 'GET', cookie)).statut, 400);
  assert.equal((await get(app.admin, chemin + 'a', 'POST', cookie)).statut, 405);
  const sans = creerApplication({ dossierDonnees: mkdtempSync(join(tmpdir(), 'recherche-contenus-off2-')), role: 'tout',
    env: { SUPERVISION_ACTIVE: '0', MODULES_DESACTIVES: 'actualites,serveur' }, journal() {} });
  const cookieSans = 'Cookie: ' + sans.auth.nomCookie + '=' + sans.auth.creerSession().jeton + '\r\n';
  assert.deepEqual(JSON.parse((await get(sans.admin, chemin + 'ciel', 'GET', cookieSans)).corps).resultats, []);
});
