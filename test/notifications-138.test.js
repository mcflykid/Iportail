import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { choixNotification, THEMES_NOTIFICATIONS, SOURCES_NOTIFICATIONS } from '../server/supervision/centre-notifications.js';
import { destinationsSupervision } from '../server/notifications.js';
import { creerSalonsDiscord } from '../server/supervision/webhooks.js';

test('chaque événement existant appartient à un seul thème et utilise le salon de son équipement', () => {
  const types = Object.values(SOURCES_NOTIFICATIONS).flatMap(({ types }) => types).sort();
  assert.deepEqual(Object.values(THEMES_NOTIFICATIONS).flatMap(({ types }) => types).sort(), types);
  const salons = Object.fromEntries(['nexus', 'nexus-logs', 'synology', 'synology-logs', 'anycubic-alertes', 'anycubic-logs'].map((id) => [id, {}]));
  for (const [type, gravite, attendu] of [
    ['raid', 'critique', 'nexus'], ['raid', 'info', 'nexus-logs'], ['bilan08', 'info', 'nexus-logs'],
    ['synology', 'info', 'synology-logs'], ['synology', 'critique', 'synology'],
    ['kobra', 'avertissement', 'anycubic-alertes'], ['kobra', 'info', 'anycubic-logs'],
    ['sauvegarde-portail', 'avertissement', 'nexus'], ['imprimante', 'avertissement', 'nexus'],
  ]) assert.equal(choixNotification({}, type, salons, { gravite }).alias, attendu, type);
});

test('les choix historiques restent enregistrés et les interrupteurs généraux agissent indépendamment', () => {
  const ancien = { supervision: { raid: { active: true, alias: 'personnel' } }, alertesPortail: { sources: {} } };
  const salons = { personnel: {}, nexus: {} };
  assert.equal(choixNotification(ancien, 'raid', salons, { gravite: 'critique' }).alias, 'personnel');
  ancien.alertesPortail.centre = false;
  assert.deepEqual(choixNotification(ancien, 'raid', salons, { gravite: 'critique' }),
    { active: true, centre: false, banniere: true, alias: 'personnel' });
  ancien.alertesPortail.discord = false;
  assert.equal(choixNotification(ancien, 'raid', salons, { gravite: 'critique' }).alias, null);
  assert.equal(ancien.supervision.raid.alias, 'personnel');
});

test('un salon est vérifié en GET avant écriture, et son adresse ne sort jamais', async () => {
  const entrees = new Map(), appels = [];
  const coffre = { lire: (k) => entrees.get(k), ecrireLot: (lot) => lot.forEach(([k, v]) => entrees.set(k, v)) };
  const adresse = 'https://discord.com/api/webhooks/123456789012345678/' + 'A'.repeat(40);
  const destinations = destinationsSupervision({ SUPERVISION_WEBHOOK_JOURNAUX_SYNOLOGY: adresse }, coffre);
  const salons = creerSalonsDiscord({ coffre, destinations, appeler: async (_url, options) => {
    appels.push(options.method);
    return new Response(JSON.stringify({ token: 'A'.repeat(40) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  assert.equal(Object.hasOwn(destinations, 'synology-logs'), true);
  assert.equal(await salons.modifier('nexus-logs', { adresse, nom: 'Journal Serveur' }), 200);
  assert.equal(Object.hasOwn(destinations, 'nexus-logs'), true);
  const reponse = JSON.stringify(await salons.lire());
  assert.match(reponse, /Journal Serveur|5678/);
  assert.doesNotMatch(reponse, /discord\.com|AAAA/);
  assert.ok(appels.every((methode) => methode === 'GET'));
  assert.equal(await salons.modifier('nexus-logs', { supprimer: true }), 200);
  assert.equal(Object.hasOwn(destinations, 'nexus-logs'), false);
});

test('l’interface expose les thèmes et garde les termes techniques dans l’aide avancée', () => {
  const ui = readFileSync(new URL('../web/admin/notifications-reglages.js', import.meta.url), 'utf8');
  assert.match(ui, /Quoi recevoir/);
  assert.match(ui, /Salons Discord/);
  assert.doesNotMatch(ui, /Règles Discord|Par alerte|Gravité minimale|'Sources'|'Alerter'/);
});

test('le coffre recharge le salon sans stocker son adresse en clair', async (t) => {
  const { mkdtemp, rm, readFile, stat } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { creerCoffre } = await import('../server/prive/coffre.js');
  const { VARIABLES_SALONS_DISCORD } = await import('../server/supervision/webhooks.js');
  const dossier = await mkdtemp(join(tmpdir(), 'nexus138-coffre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const options = { dossier, env: {}, variablesAutorisees: VARIABLES_SALONS_DISCORD };
  const coffre = creerCoffre(options);
  const adresse = 'https://discord.com/api/webhooks/123456789012345678/' + 'H'.repeat(40);
  const destinations = destinationsSupervision({}, coffre);
  const salons = creerSalonsDiscord({ coffre, destinations, appeler: async () => Response.json({}) });
  assert.equal(await salons.modifier('anycubic-logs', { adresse }), 200);
  const fichier = join(dossier, 'coffre.json');
  assert.doesNotMatch(await readFile(fichier, 'utf8'), /discord\.com|HHHH/);
  assert.equal((await stat(fichier)).mode & 0o777, 0o600);
  const recharge = destinationsSupervision({}, creerCoffre(options));
  assert.equal(recharge['anycubic-logs'].valeur, adresse);
});
