import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  creerCentreNotifications, detailConteneurs, detailValide, messageNotification, texteNotification,
} from '../server/supervision/centre-notifications.js';
import { issuesDepuisMesures } from '../server/supervision/familles.js';
import { creerSupervision } from '../server/supervision/index.js';
import { ouvrirStockage, PAS } from '../server/supervision/stockage.js';

test('les variantes précises disent quoi, où et quoi faire', () => {
  assert.equal(messageNotification('conteneurs', 'conteneur-arrete', 'plex'),
    'Conteneur arrêté ou en mauvaise santé : plex. À faire : le redémarrer dans Dockhand.');
  assert.equal(messageNotification('conteneurs', 'conteneur-arrete', 'plex,kavita,+2'),
    'Conteneurs arrêtés ou en mauvaise santé : plex, kavita et 2 autres. À faire : le redémarrer dans Dockhand.');
  assert.equal(messageNotification('espace', 'volume-plein', 'data'),
    'Le volume des données de Nexus dépasse 80 %. À faire : libérer de la place.');
  assert.equal(messageNotification('synology', 'baie-chaude', '3'),
    'Température élevée dans la baie 3 du Synology (plus de 55 °C). À faire : vérifier la ventilation du Synology.');
  assert.equal(messageNotification('montages', 'partage-absent', '2'),
    'Le partage Synology n° 2 est absent de Nexus. À faire : vérifier que le Synology est allumé et joignable.');
  assert.equal(messageNotification('synology', 'disques-manquants', '7'),
    'Seulement 7 disques sur 8 sont visibles dans le Synology. À faire : vérifier les baies dans DSM.');
  assert.equal(messageNotification('misesajour', 'en-attente', '4'), 'Mises à jour Dockhand en attente : 4.');
  // Sans détail valable, le texte reste général mais exact.
  assert.equal(messageNotification('synology', 'baie-chaude', '9'),
    'Température élevée dans une baie du Synology. À faire : vérifier la ventilation du Synology.');
  assert.equal(messageNotification('inconnu', 'baie-chaude', '1'), null);
});

test('le détail n’accepte que des valeurs validées : ni adresse, ni chemin, ni texte libre', () => {
  for (const mauvais of ['192.168.1.10', '/data/films', '../secret', 'http://x', 'a b', 'nom@domaine', '', 'x'.repeat(65), 'plex\n']) {
    assert.equal(detailValide('conteneurs', mauvais), false, mauvais);
  }
  assert.equal(detailValide('baie', '0'), false);
  assert.equal(detailValide('baie', '8'), true);
  assert.equal(detailValide('volume', '/home'), false);
  assert.equal(detailValide('disque', '/dev/sda'), false);
  assert.equal(detailValide('disque', 'nvme0n1'), true);
  assert.equal(detailValide('nombre', '-1'), false);
  assert.equal(detailConteneurs(['plex', '192.168.1.2:80', 'kavita', 'go2rtc', 'gluetun', 'dockhand']), 'plex,kavita,go2rtc,+2');
  assert.equal(detailConteneurs(['/chemin', 'a b']), null);
  assert.equal(detailConteneurs(null), null);
});

test('le centre enregistre le détail validé, le revalide à la lecture et met la baie dans le titre', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const centre = creerCentreNotifications(db);
    const date = Date.UTC(2026, 10, 26, 10);
    const base = { gravite: 'avertissement', date, banniere: false };
    centre.ajouter({ ...base, type: 'conteneurs', variante: 'conteneur-arrete', detail: 'plex' });
    centre.ajouter({ ...base, type: 'conteneurs', variante: 'conteneur-arrete', detail: '10.0.0.5' });
    centre.ajouter({ ...base, type: 'synology', variante: 'disque-defaut', gravite: 'critique', detail: '3' });
    // Un détail d’une autre sorte que celle de la variante est écarté.
    centre.ajouter({ ...base, type: 'espace', variante: 'volume-plein', detail: 'plex' });
    const lues = centre.lire(date).reverse();
    assert.deepEqual(lues.map(({ titre, texte }) => [titre, texte]), [
      ['Santé des conteneurs', 'Conteneur arrêté ou en mauvaise santé : plex. À faire : le redémarrer dans Dockhand.'],
      ['Santé des conteneurs', 'Un conteneur attendu est arrêté ou en mauvaise santé. À faire : le redémarrer dans Dockhand.'],
      ['Synology · baie 3', 'Un disque du Synology est en défaut.'],
      ['Espace disque', 'Un volume de Nexus approche de la saturation. À faire : libérer de la place.'],
    ]);
    assert.deepEqual(db.prepare('SELECT nom_appareil FROM centre_notifications ORDER BY id').all().map((l) => l.nom_appareil),
      ['plex', null, '3', null]);
    // Une base modifiée à la main n’affiche pas un détail inattendu.
    db.prepare('UPDATE centre_notifications SET nom_appareil=? WHERE nom_appareil=?').run('/etc/secret', 'plex');
    assert.doesNotMatch(JSON.stringify(centre.lire(date)), /etc\/secret/);
    assert.equal(texteNotification('synology', 'baie-chaude', 'avertissement', '/x'),
      'Température élevée dans une baie du Synology. À faire : vérifier la ventilation du Synology.');
  } finally { db.close(); }
});

test('les issues portent la variante et le même texte que le centre', () => {
  const issues = issuesDepuisMesures({ dockerEnDefaut: 1, nas_t_2: 58, cifs_4: 1, t_sdb: 60, seuil_sdb: 55, volume_home: 85 },
    () => false, ['kavita']);
  const parNom = Object.fromEntries(issues.map((i) => [i.nom, i]));
  assert.equal(parNom.docker.variante, 'conteneur-arrete');
  assert.equal(parNom.docker.incident, messageNotification('conteneurs', 'conteneur-arrete', 'kavita'));
  assert.equal(parNom['synology:baie:2:temperature'].detail, '2');
  assert.match(parNom['synology:partage:4'].incident, /partage Synology n° 4 est absent/);
  assert.match(parNom['temperature:sdb'].incident, /disque sdb de Nexus/);
  assert.match(parNom.volume_home.incident, /dossiers personnels de Nexus dépasse 80 %/);
  assert.ok(issues.every(({ incident, retabli }) => !/192\.168|\/data|\/dev/.test(incident + retabli)));
});

test('une supervision réelle : Centre et Discord nomment le conteneur et chaque baie', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'notifications-precises-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'supervision.sqlite');
  let date = 1_800_000_000_000;
  const messages = [];
  const collecte = { dockerEnDefaut: 1, dockerNomsEnDefaut: ['plex'], nas_t_1: 57, nas_t_2: 58, nas_disk_5: 1 };
  const moteur = creerSupervision({ fichier, horloge: () => date, collecter: async () => collecte,
    envoyer: async (_alias, texte) => { messages.push(texte); return { livre: true }; },
    alertes: { conteneurs: 'nexus', synology: 'synology' },
    acheminement: () => ({ active: true, centre: true, banniere: false, alias: 'nexus' }) });
  const stockage = ouvrirStockage(fichier);
  try {
    for (let i = 0; i < 2; i++) { await moteur.relever(); date += PAS; }
    const lues = stockage.centre.lire(date).map(({ titre, texte }) => titre + ' | ' + texte).sort();
    assert.deepEqual(lues, [
      'Santé des conteneurs | Conteneur arrêté ou en mauvaise santé : plex. À faire : le redémarrer dans Dockhand.',
      'Synology | Température élevée dans la baie 1 du Synology (plus de 55 °C). À faire : vérifier la ventilation du Synology.',
      'Synology | Température élevée dans la baie 2 du Synology (plus de 55 °C). À faire : vérifier la ventilation du Synology.',
      'Synology · baie 5 | Un disque du Synology est en défaut.',
    ]);
    const discord = messages.join('\n');
    assert.match(discord, /Conteneur arrêté ou en mauvaise santé : plex\. À faire/);
    assert.match(discord, /baie 1 du Synology/);
    assert.match(discord, /baie 2 du Synology/);
    assert.match(discord, /Un disque du Synology est en défaut \(baie 5\)\./);
  } finally {
    stockage.fermer();
    moteur.fermer();
  }
});
