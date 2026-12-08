import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { creerSupervision, creerWebhooks } from '../server/supervision/index.js';
import { choixNotification, creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { PAS } from '../server/supervision/stockage.js';

const URL_FACTICE = 'https://discord.com/api/webhooks/123456789012345678/jeton_factice_pour_la_supervision';
const SEUILS = [
  ['vpn', { vpn: 1 }, { vpn: 0 }, /VPN Gluetun/, /sécurisé/],
  ['synology', { nas_t_1: 56, nas_scrub: 1 }, { nas_t_1: 51, nas_scrub: 0 }, /Température.*\nNettoyage/, /revenue sous.*\nNettoyage.*terminé/],
  ['montages', { cifs_1: 1, cifs_2: 1 }, { cifs_1: 0, cifs_2: 0 }, /partage Synology.*absent/i, /partage.*monté/i],
  ['memoire', { memoire: 81 }, { memoire: 76 }, /Mémoire.*80 %/, /Mémoire.*revenue/],
  ['espace', { volume_data: 85, volume_home: 87 }, { volume_data: 76, volume_home: 77 }, /volume.*80 %/i, /volume.*78 %/i],
  ['conteneurs', { dockerEnDefaut: 2 }, { dockerEnDefaut: 0 }, /conteneur.*mauvaise santé/i, /conteneurs.*sains/i],
  ['systemd', { systemdEchecs: 1 }, { systemdEchecs: 0 }, /service.*échec/i, /services.*sains/i],
  ['temperature', { t_sda: 56, seuil_sda: 55 }, { t_sda: 51, seuil_sda: 55 }, /température.*disque/i, /température.*revenue/i],
  ['raid', { raidDegrades: 1, raidAnomalie: 1 }, { raidDegrades: 0, raidAnomalie: 0 }, /RAID.*dégradé/, /RAID.*rétabli/],
  // Volume principal du serveur (90 % / 88 %), porté par familles.js et non plus par REGLES.
  ['espace', { volume: 91 }, { volume: 85 }, /volume principal du serveur dépasse 90 %/, /volume principal du serveur est revenu sous 88 %/],
];

function cycle(famille) {
  let date = Date.UTC(2026, 10, 24, 11);
  let mesures = {};
  const messages = [];
  const moteur = creerSupervision({
    fichier: ':memory:', alertes: famille ? { [famille]: 'salon' } : {}, horloge: () => date,
    collecter: () => mesures, envoyer: creerWebhooks({
      destinations: { salon: { valeur: URL_FACTICE } },
      appeler: async (_url, options) => {
        assert.equal(options.redirect, 'error');
        const message = JSON.parse(options.body);
        assert.deepEqual(message.allowed_mentions, { parse: [] });
        messages.push(message.content);
        return Response.json({});
      },
    }),
  });
  return {
    messages,
    async relever(m) { if (m) mesures = m; await moteur.relever(); date += PAS; },
    fermer() { moteur.fermer(); },
  };
}

for (const [famille, mauvais, normal, alerte, retour] of SEUILS) {
  test(`${famille} : persistance sur deux relevés, rétablissement et silence en cas de désactivation`, async () => {
    const actif = cycle(famille), inactif = cycle();
    try {
      await actif.relever(normal);
      await actif.relever(mauvais);
      assert.deepEqual(actif.messages, []);
      await actif.relever();
      assert.equal(actif.messages.length, 1);
      assert.match(actif.messages[0], alerte);
      await actif.relever();
      assert.equal(actif.messages.length, 1);
      await actif.relever(normal);
      assert.equal(actif.messages.length, 1);
      await actif.relever();
      assert.equal(actif.messages.length, 2);
      assert.match(actif.messages[1], retour);
      await inactif.relever(mauvais);
      await inactif.relever();
      assert.deepEqual(inactif.messages, []);
    } finally { actif.fermer(); inactif.fermer(); }
  });
}

test('maintenance et Dockhand : changement d’état signalé une fois, aucune alerte désactivée', async () => {
  const maintenance = cycle('maintenance'), dockhand = cycle('misesajour'), inactif = cycle();
  try {
    await maintenance.relever({ maint_apt: 1, maint_kernel: 1, maint_docker: 1 });
    assert.deepEqual(maintenance.messages, []);
    await maintenance.relever({ maint_apt: 2, maint_kernel: 2, maint_docker: 2 });
    await maintenance.relever();
    assert.equal(maintenance.messages.length, 1);
    assert.match(maintenance.messages[0], /APT/);
    assert.match(maintenance.messages[0], /noyau/);
    assert.match(maintenance.messages[0], /Docker/);
    await maintenance.relever();
    assert.equal(maintenance.messages.length, 1);

    await dockhand.relever({ misesAJour: 0 });
    await dockhand.relever({ misesAJour: 3 });
    await dockhand.relever();
    await dockhand.relever();
    assert.equal(dockhand.messages.length, 1);
    assert.match(dockhand.messages[0], /3/);
    await dockhand.relever({ misesAJour: 0 });
    await dockhand.relever();
    assert.equal(dockhand.messages.length, 2);
    assert.match(dockhand.messages[1], /terminées/);

    await inactif.relever({ maint_apt: 1, misesAJour: 0 });
    await inactif.relever({ maint_apt: 2, misesAJour: 3 });
    await inactif.relever();
    assert.deepEqual(inactif.messages, []);
  } finally { maintenance.fermer(); dockhand.fermer(); inactif.fermer(); }
});

test('les trois alertes Freebox sont distinctes, temporisées et désactivables', async () => {
  const actif = cycle('freebox'), inactif = cycle();
  const incidents = { freebox: { horsLigne: true, fibreCoupee: true, miseAJour: true } };
  try {
    await actif.relever(incidents);
    await actif.relever({ freebox: { horsLigne: null }, appareilsNotifications: { freebox: true } });
    assert.deepEqual(actif.messages, []);
    await actif.relever(incidents);
    await actif.relever();
    await actif.relever();
    assert.equal(actif.messages.length, 1);
    assert.match(actif.messages[0], /indisponible.*\n.*fibre.*coupé.*\n.*mise à jour/i);
    await actif.relever({ freebox: { horsLigne: false, fibreCoupee: false, miseAJour: false } });
    await actif.relever();
    assert.equal(actif.messages.length, 2);
    assert.match(actif.messages[1], /répond.*\n.*fibre.*rétabli.*\n.*plus de mise à jour/i);
    await inactif.relever(incidents);
    await inactif.relever();
    assert.deepEqual(inactif.messages, []);
  } finally { actif.fermer(); inactif.fermer(); }
});

test('les alertes Freebox atteignent le centre selon les réglages des appareils', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'freebox-alertes-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'supervision.sqlite');
  let date = Date.UTC(2026, 10, 24, 11), autoriser = true;
  let freebox = { horsLigne: false, fibreCoupee: true, miseAJour: true };
  const moteur = creerSupervision({
    fichier, horloge: () => date, alertes: { freebox: 'freebox' }, collecter: () => ({ freebox }),
    acheminement: (type, gravite) => choixNotification({
      alertesPortail: { sources: { appareils: { autoriser, banniere: true, gravite: 'info' } } },
    }, type, {}, { gravite, date }),
    envoyer: () => assert.fail('Discord est désactivé'),
  });
  const db = new DatabaseSync(fichier);
  try {
    const centre = creerCentreNotifications(db);
    for (let i = 0; i < 2; i++, date += PAS) await moteur.relever();
    assert.deepEqual(centre.lire(date).map(({ texte, gravite }) => [texte, gravite]).sort(), [
      ['Le signal fibre de la Freebox est coupé.', 'avertissement'],
      ['Une mise à jour Freebox OS est disponible.', 'info'],
    ]);
    autoriser = false;
    freebox = { horsLigne: true };
    for (let i = 0; i < 2; i++, date += PAS) await moteur.relever();
    assert.equal(centre.lire(date).length, 2);
  } finally {
    db.close();
    moteur.fermer();
  }
});
