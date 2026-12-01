// Historique du processeur par conteneur (décision du propriétaire, 1er décembre 2026) : 24 h de relevés toutes les 5 minutes,
// bornés en durée et en nombre de conteneurs, sans autre donnée que le nom du conteneur et son pourcentage de processeur.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ouvrirStockage, PAS, MAX_CPU_CONTENEURS } from '../server/supervision/stockage.js';
import { creerSupervision } from '../server/supervision/index.js';
import { lireCpuConteneurs, cpuConteneursDepuis } from '../server/notifications.js';
import { creerApplication } from './serveur-fixture.mjs';

const HEURE = 60 * 60 * 1000;
const date = Date.parse('2026-11-23T15:00:00Z');
const dossier = (t) => { const d = mkdtempSync(join(tmpdir(), 'cpu-conteneurs-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const lecture = (fichier) => new DatabaseSync(fichier, { readOnly: true });

test('stockage borné : noms valides, valeurs finies, 48 conteneurs au plus, 24 h conservées', (t) => {
  const fichier = join(dossier(t), 'supervision.sqlite');
  const db = ouvrirStockage(fichier);
  t.after(() => db.fermer());
  assert.equal(MAX_CPU_CONTENEURS, 48);
  const retenus = db.ajouterCpuConteneurs(date, [['plex', 12.5], ['sonarr', 0.4], ['nom invalide!', 3], ['x', Number.NaN], ['y', -1], ['z', 'abc'], [42, 3]]);
  assert.equal(retenus, 2);
  // Au-delà du plafond, les conteneurs suivants (ordre alphabétique) sont ignorés.
  const nombreux = Array.from({ length: 60 }, (_, i) => ['exemple-' + String(i).padStart(2, '0'), i]);
  assert.equal(db.ajouterCpuConteneurs(date - PAS, nombreux), 48);
  db.ajouterCpuConteneurs(date - 25 * HEURE, [['ancien', 1]]);
  db.ajouterCpuConteneurs(date - 23 * HEURE, [['recent', 2]]);
  db.purger(date);
  const lu = lecture(fichier);
  t.after(() => lu.close());
  const noms = lu.prepare('SELECT DISTINCT nom FROM cpu_conteneurs').all().map(({ nom }) => nom);
  assert.ok(!noms.includes('ancien'), 'plus de 24 h : purgé');
  assert.ok(noms.includes('recent'), 'moins de 24 h : conservé');
  assert.equal(noms.filter((n) => n.startsWith('exemple-')).length, 48);
});

test('lecture au format des courbes : 288 pas de 5 minutes, trous à null, noms triés', (t) => {
  const fichier = join(dossier(t), 'supervision.sqlite');
  const db = ouvrirStockage(fichier);
  db.ajouterCpuConteneurs(date - 2 * PAS, [['sonarr', 1.5], ['plex', 10]]);
  db.ajouterCpuConteneurs(date, [['plex', 20]]);
  db.fermer();
  const lu = lecture(fichier);
  t.after(() => lu.close());
  const courbe = lireCpuConteneurs(lu, date);
  assert.equal(courbe.pasMs, PAS);
  assert.deepEqual(courbe.series, [{ nom: 'plex', unite: '%' }, { nom: 'sonarr', unite: '%' }]);
  assert.equal(courbe.points.length, 288);
  assert.deepEqual(courbe.points.slice(-3), [
    { date: date - 2 * PAS, valeurs: [10, 1.5] }, { date: date - PAS, valeurs: [null, null] }, { date, valeurs: [20, null] },
  ]);
  assert.equal(courbe.dateDernierReleve, date);
  // Base sans la table (supervision jamais lancée) : aucune série, pas d’erreur.
  const vide = new DatabaseSync(':memory:');
  t.after(() => vide.close());
  assert.deepEqual(lireCpuConteneurs(vide, date).series, []);
});

test('extraction depuis la source Docker : conteneurs actifs seulement, jamais les données de démonstration', () => {
  assert.deepEqual(cpuConteneursDepuis({ elements: [
    { nom: 'plex', etat: 'running', cpu: 12.5, memoire: 1 }, { nom: 'arrete', etat: 'exited', cpu: 0 },
    { nom: 'sans-mesure', etat: 'running' }, { nom: 'radarr', etat: 'running', cpu: 0 },
  ] }), [['plex', 12.5], ['radarr', 0]]);
  assert.deepEqual(cpuConteneursDepuis({ demo: true, elements: [{ nom: 'plex', etat: 'running', cpu: 3 }] }), []);
  assert.deepEqual(cpuConteneursDepuis(null), []);
});

test('le cycle de supervision enregistre le processeur de chaque conteneur', async (t) => {
  const fichier = join(dossier(t), 'supervision.sqlite');
  const supervision = creerSupervision({ fichier, horloge: () => date, envoyer: async () => ({ livre: true }),
    collecter: async () => ({ cpu: 10, memoire: 20, cpuConteneurs: [['plex', 7.5], ['sonarr', 0.2]] }) });
  await supervision.relever();
  supervision.fermer();
  const lu = lecture(fichier);
  t.after(() => lu.close());
  assert.deepEqual(lu.prepare('SELECT nom, cpu FROM cpu_conteneurs ORDER BY nom').all().map((r) => ({ ...r })),
    [{ nom: 'plex', cpu: 7.5 }, { nom: 'sonarr', cpu: 0.2 }]);
  // Le relevé général ne contient pas cette liste (son JSON est plafonné à 4 096 caractères).
  assert.doesNotMatch(lu.prepare('SELECT valeurs FROM mesures').get().valeurs, /cpuConteneurs|plex/);
});

test('route privée : session obligatoire, fenêtre de 24 h seulement', async (t) => {
  const d = dossier(t);
  const db = ouvrirStockage(join(d, 'supervision.sqlite'));
  db.ajouter(date - PAS, { cpu: 10, memoire: 20 });
  db.ajouterCpuConteneurs(date - PAS, [['plex', 4]]);
  db.fermer();
  const app = creerApplication({ dossierDonnees: d, horlogeSupervision: () => date, env: { SUPERVISION_ACTIVE: '1' }, journal() {} });
  const ecouter = (serveur) => new Promise((ok) => serveur.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + serveur.address().port)));
  const admin = await ecouter(app.admin), publique = await ecouter(app.publique);
  try {
    const route = '/admin/api/prive/supervision/conteneurs-cpu';
    assert.equal((await fetch(publique + route)).status, 404);
    assert.equal((await fetch(admin + route + '?fenetre=24h')).status, 401);
    const session = app.auth.creerSession();
    const headers = { cookie: app.auth.nomCookie + '=' + session.jeton };
    assert.equal((await fetch(admin + route + '?fenetre=7j', { headers })).status, 400);
    assert.equal((await fetch(admin + route + '?fenetre=24h&fenetre=24h', { headers })).status, 400);
    const reponse = await fetch(admin + route + '?fenetre=24h', { headers });
    assert.equal(reponse.status, 200);
    assert.equal(reponse.headers.get('cache-control'), 'no-store');
    const courbe = await reponse.json();
    assert.deepEqual(courbe.series, [{ nom: 'plex', unite: '%' }]);
    assert.deepEqual(courbe.points.at(-2), { date: date - PAS, valeurs: [4] });
  } finally {
    await app.supervision?.arreter();
    app.admin.close(); app.admin.closeAllConnections();
    app.publique.close(); app.publique.closeAllConnections();
  }
});
