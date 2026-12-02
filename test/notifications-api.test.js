// App Notifications : historique complet, sort Discord, lecture groupée et pauses par source (PR 2a).
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import * as centre from '../server/supervision/centre-notifications.js';

const jour = Date.parse('2026-11-25T07:00:00+01:00');
const raid = (date, extra = {}) => ({ type: 'raid', variante: 'incident', gravite: 'critique', date, banniere: true, ...extra });

function avecDepot(action) {
  const db = new DatabaseSync(':memory:');
  try { return action(centre.creerCentreNotifications(db), db); } finally { db.close(); }
}

test('l’historique rend tout, masquées et sécurité comprises, avec leur source', () => avecDepot((depot) => {
  const visible = depot.ajouter(raid(jour, { discord: 'nexus' }));
  const masquee = depot.ajouter(raid(jour + 1, { masquee: true, discord: 'aucun' }));
  const securite = depot.ajouter({ type: 'refus', variante: 'incident', gravite: 'avertissement', date: jour + 2 });
  const lignes = depot.historique(jour + 3);
  assert.deepEqual(lignes.map((e) => e.id), [securite, masquee, visible]);
  const [s, m, v] = lignes;
  assert.deepEqual([s.source, s.nomSource, s.securite, s.masquee, s.discord], ['securite', 'Sécurité', true, false, null]);
  assert.deepEqual([m.source, m.masquee, m.discord], ['serveur', true, 'aucun']);
  assert.deepEqual([v.lu, v.discord, typeof v.titre, typeof v.texte], [false, 'nexus', 'string', 'string']);
  assert.equal(depot.historique(jour + 2 + centre.RETENTION_CENTRE).length, 0);
}));

test('le sort Discord n’accepte qu’un alias de salon ou une raison connue', () => avecDepot((depot) => {
  for (const sort of ['https://discord.com/api/webhooks/1/x', 'Nexus', '#nexus', 'a'.repeat(80)]) {
    const id = depot.ajouter(raid(jour, { discord: sort }));
    assert.equal(depot.historique(jour + 1).find((e) => e.id === id).discord, null, sort);
  }
  for (const sort of ['nexus-logs', 'pause', 'silence', 'aucun']) {
    const id = depot.ajouter(raid(jour + 1, { discord: sort }));
    assert.equal(depot.historique(jour + 2).find((e) => e.id === id).discord, sort);
  }
}));

test('le sort Discord se note après coup sur l’entrée du même type et de la même date', () => avecDepot((depot) => {
  const id = depot.ajouter(raid(jour));
  const autre = depot.ajouter(raid(jour + 1));
  depot.noterDiscord('raid', jour, 'pause');
  depot.noterDiscord('raid', jour, 'nexus');   // déjà noté : inchangé
  const lignes = depot.historique(jour + 2);
  assert.equal(lignes.find((e) => e.id === id).discord, 'pause');
  assert.equal(lignes.find((e) => e.id === autre).discord, null);
}));

test('plusieurs notifications se marquent lues d’un coup', () => avecDepot((depot) => {
  const a = depot.ajouter(raid(jour)), b = depot.ajouter(raid(jour + 1)), c = depot.ajouter(raid(jour + 2));
  depot.marquerSelection([a, c, 999]);
  assert.deepEqual(depot.historique(jour + 3).map((e) => [e.id, e.lu]), [[c, true], [b, false], [a, true]]);
}));

test('le choix d’acheminement signale le silence de nuit', () => {
  const reglages = { alertesPortail: { silence: { actif: true, debut: '22:00', fin: '07:00' } } };
  const nuit = Date.parse('2026-11-24T23:00:00+01:00');
  assert.equal(centre.choixNotification(reglages, 'memoire', { nexus: {} }, { gravite: 'avertissement', date: nuit }).silence, true);
  assert.equal(centre.choixNotification(reglages, 'memoire', { nexus: {} }, { gravite: 'avertissement', date: jour + 3_600_000 }).silence, false);
});

test('une pause dure 30 min, 1 h, 4 h ou jusqu’à 8 h à Paris, jamais plus de 24 h', () => {
  const soir = Date.parse('2026-11-24T23:00:00+01:00');
  assert.equal(centre.echeancePause('30min', soir), soir + 1_800_000);
  assert.equal(centre.echeancePause('1h', soir), soir + 3_600_000);
  assert.equal(centre.echeancePause('4h', soir), soir + 14_400_000);
  assert.equal(centre.echeancePause('8h', soir), Date.parse('2026-11-25T08:00:00+01:00'));
  const matin = Date.parse('2026-11-25T07:00:00+01:00');
  assert.equal(centre.echeancePause('8h', matin), Date.parse('2026-11-25T08:00:00+01:00'));
  // Passage à l’heure d’hiver dans la nuit : la prochaine 8 h tomberait 25 h plus tard.
  const veille = Date.parse('2026-10-24T08:00:00+02:00');
  assert.equal(centre.echeancePause('8h', veille), veille + 86_400_000);
  for (const duree of ['2h', '', undefined, '24h', '8h ']) assert.equal(centre.echeancePause(duree, soir), null);
});

async function application(t, options = {}) {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { creerApplication } = await import('./serveur-fixture.mjs');
  const dossier = options.dossier ?? await mkdtemp(join(tmpdir(), 'iportail-notifications-api-'));
  const ouvrir = () => creerApplication({ dossierDonnees: dossier, journal() {}, ...options,
    env: { SUPERVISION_ACTIVE: '1', SUPERVISION_WEBHOOK_NEXUS: 'https://discord.com/api/webhooks/123456789012345678/jeton_factice_assez_long', ...options.env } });
  const apps = [];
  t.after(async () => {
    for (const app of apps) await app.supervision?.arreter();
    if (!options.dossier) await rm(dossier, { recursive: true, force: true });
  });
  return { dossier, ouvrir: () => { const app = ouvrir(); apps.push(app); return app; } };
}

test('une source en pause n’envoie plus sur Discord, la sécurité n’est jamais en pause', async (t) => {
  const { join } = await import('node:path');
  const montage = await application(t);
  const app = montage.ouvrir();
  const date = Date.now();
  assert.equal(app.supervision.mettreEnPause('securite', '1h', date), null);
  assert.equal(app.supervision.mettreEnPause('inconnue', '1h', date), null);
  assert.equal(app.supervision.mettreEnPause('serveur', '2h', date), null);
  assert.deepEqual(app.supervision.mettreEnPause('serveur', '1h', date), { source: 'serveur', jusqua: date + 3_600_000 });
  const db = new DatabaseSync(join(montage.dossier, 'supervision.sqlite'));
  try {
    const depot = centre.creerCentreNotifications(db);
    const evenement = (type, quand) => ({ type, variante: 'incident', gravite: 'critique', date: quand });
    depot.ajouter(raid(date + 1));
    assert.equal(app.supervision.noterDiscord(db, evenement('raid', date + 1)), false);
    assert.equal(depot.historique(date + 2)[0].discord, 'pause');
    // Une autre source garde son salon.
    assert.equal(app.supervision.noterDiscord(db, evenement('vpn', date + 1)), true);
    // La pause survit à un redémarrage, puis expire d’elle-même.
    const relance = montage.ouvrir();
    assert.deepEqual(relance.supervision.pauses(date + 2), [{ source: 'serveur', jusqua: date + 3_600_000 }]);
    assert.equal(relance.supervision.noterDiscord(db, evenement('raid', date + 2)), false);
    assert.deepEqual(relance.supervision.pauses(date + 3_600_000), []);
    assert.equal(relance.supervision.noterDiscord(db, evenement('raid', date + 3_600_000)), true);
    relance.supervision.mettreEnPause('serveur', '4h', date + 3_600_000);
    relance.supervision.reprendre('serveur');
    assert.deepEqual(relance.supervision.pauses(date + 3_600_001), []);
  } finally { db.close(); }
});

test('une alerte du moteur de supervision note son sort Discord, y compris la pause', async (t) => {
  let date = Date.parse('2026-11-25T10:00:00+01:00'), incident = false;
  const montage = await application(t, {
    horlogeSupervision: () => date,
    mesurerSupervision: async () => ({ cpu: 50, memoire: incident ? 83 : 40, raidDegrades: Number(incident) }),
    appelerSupervision: async () => Response.json({ id: 'confirmation-factice' }),
  });
  const app = montage.ouvrir();
  app.supervision.mettreEnPause('serveur', '4h', date);
  app.supervision.demarrer();
  await app.supervision.relever();
  incident = true;
  for (let i = 0; i < 2; i++) { date += 300_000; await app.supervision.relever(); }
  const sorts = Object.fromEntries(app.supervision.lireHistorique().entrees.map((e) => [e.type, e.discord]));
  assert.equal(sorts.raid, 'pause');
  assert.deepEqual(app.supervision.lireHistorique().pauses, [{ source: 'serveur', jusqua: Date.parse('2026-11-25T14:00:00+01:00') }]);
});
