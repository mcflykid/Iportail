import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerCycleSupervision } from '../server/notifications.js';
import * as disposition from '../server/disposition.js';
import { PAS } from '../server/supervision/stockage.js';

test('le cycle privé associe chaque famille à son salon et récupère après une panne DSM', async (t) => {
  const racine = await mkdtemp(join(tmpdir(), 'nexus-supervision-cycle-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  const ecrire = async (nom, texte) => {
    const fichier = join(racine, nom);
    await mkdir(dirname(fichier), { recursive: true });
    await writeFile(fichier, texte);
  };
  let maintenant = Date.UTC(2026, 10, 24, 11);
  let incident = false;
  const asynchrone = new Set(['vpn', 'synology', 'montages', 'systemd', 'conteneurs']);
  const reglages = Object.fromEntries([...asynchrone, 'memoire'].map((id) => [id, { active: true, alias: 'test-' + id }]));
  const destinations = Object.fromEntries(Object.entries(reglages).map(([id, { alias }], i) => [alias, {
    valeur: 'https://discord.com/api/webhooks/12345678901234567' + i + '/test_jeton_factice_' + id,
  }]));
  const messages = new Map();
  const cycle = creerCycleSupervision({
    env: { SUPERVISION_ACTIVE: '1', SUPERVISION_RACINE: racine, SUPERVISION_MONTAGES: '/mnt/test' },
    dossierDonnees: racine, destinations, journal() {}, lireReglages: () => reglages, horloge: () => maintenant,
    mesurer: async () => ({ cpu: 15, memoire: incident ? 90 : 65 }),
    lireVpn: async () => ({ demo: false, etat: incident ? 'coupe' : 'securise' }),
    lireConteneursAttendus: () => {
      const widgets = Object.fromEntries([
        ['synology', 'synology'], ['freebox', 'freebox'], ['imprimante-hp', 'imprimante'], ['portail', undefined],
      ].map(([conteneur, service]) => [conteneur, { type: 'prive-conteneur', config: { conteneur, service } }]));
      return disposition.conteneursAttendus({ widgets });
    },
    privees: {
      lireInventaireSupervision: async () => ({
        conteneurs: [{ nom: 'portail', etat: incident ? 'exited' : 'running', sante: 'aucune' }],
      }),
      async lireSupervisionSynology() {
        if (incident) throw new Error('DSM factice indisponible');
        return { nas_count: 8, nas_raid: 0 };
      },
    },
    appeler: async (adresse, options) => {
      const destination = Object.keys(destinations).find((alias) => adresse === destinations[alias].valeur + '?wait=true');
      assert.ok(destination);
      const historique = messages.get(destination) ?? [];
      historique.push(JSON.parse(options.body).content);
      messages.set(destination, historique);
      return Response.json({});
    },
  });
  const actualiserSources = () => Promise.all([
    ecrire('proc/mounts', incident ? 'none / ext4 rw 0 0\n' : '//exemple/test /mnt/test cifs rw 0 0\n'),
    ecrire('systemd/failed', incident ? '2\n' : '0\n'),
  ]);
  const tour = async () => { maintenant += PAS; await cycle.relever(); };
  await actualiserSources();
  cycle.demarrer();
  try {
    await cycle.relever();
    incident = true;
    await actualiserSources();
    await tour();
    assert.equal(messages.size, 0);
    await tour();
    await tour();
    assert.equal(messages.size, 6);
    assert.match(messages.get('test-synology')[0], /indisponibles/);
    for (const historique of messages.values()) assert.equal(historique.length, 1);
    assert.match(messages.get('test-conteneurs')[0], /portail/);
    assert.doesNotMatch(messages.get('test-conteneurs')[0], /synology|freebox|imprimante/);

    incident = false;
    await actualiserSources();
    await tour();
    assert.equal(messages.get('test-synology').length, 1);
    await tour();
    await tour();
    assert.match(messages.get('test-synology')[1], /de nouveau disponibles/);
    for (const historique of messages.values()) assert.equal(historique.length, 2);
  } finally { await cycle.arreter(); }
});

test('Dockhand : le lecteur superviseur utilise la session du coffre et la route des compteurs', async () => {
  const { creerSourcesPrivees } = await import('../server/prive/sources/index.js');
  const appels = [];
  const privees = creerSourcesPrivees({
    env: { DOCKHAND_URL: 'https://dockhand.example.test', DOCKHAND_USERNAME: 'exemple', DOCKHAND_PASSWORD: 'factice' },
    appelerHttp: async (url, options) => {
      const route = new URL(url).pathname;
      appels.push(route);
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      if (route === '/api/auth/login') return Response.json({}, { headers: { 'set-cookie': 'session=factice' } });
      assert.equal(options.headers.Cookie, 'session=factice');
      return Response.json([{ containers: { running: 2, total: 2, pendingUpdates: 4 } },
        { containers: { running: 1, total: 2, pendingUpdates: 1 } }]);
    },
  });
  assert.equal(await privees.lireMisesAJourSupervision(), 5);
  assert.equal(await privees.lireMisesAJourSupervision(), 5);
  assert.deepEqual(appels, ['/api/auth/login', '/api/dashboard/stats', '/api/dashboard/stats']);
  assert.equal(await creerSourcesPrivees({ env: {} }).lireMisesAJourSupervision(), null);
});

test('le message de connexion présente l’heure régionale et le centre conserve l’instant', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'notification-region-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const date = Date.parse('2026-11-30T23:30:00Z');
  const messages = [];
  const cycle = creerCycleSupervision({
    env: {}, dossierDonnees, destinations: {}, journal() {}, horloge: () => date,
    lireConfiguration: () => ({ region: { fuseau: 'America/New_York' }, notifications: { echecs: true } }),
    notifieur: { envoyer: (message) => messages.push(message) },
  });
  cycle.notifierConnexion('refus', '192.0.2.10');
  assert.match(messages[0], /30\/11\/2026 18:30:00/);
  assert.equal(cycle.lireCentre().entrees[0].date, date);
});
