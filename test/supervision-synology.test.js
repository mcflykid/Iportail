import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerRoutesSupervision } from '../server/admin/routes-supervision.js';
import { creerCycleSupervision } from '../server/notifications.js';
import { ouvrirStockage, PAS } from '../server/supervision/stockage.js';
import { mesuresSynology } from '../server/supervision/synology.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

test('la route de supervision restitue les mesures du NAS et l’heure du relevé DSM', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'supervision-nas-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const debut = Date.UTC(2026, 0, 1, 10);
  let horloge = debut + PAS;
  const stockage = ouvrirStockage(join(dossierDonnees, 'supervision.sqlite'));
  const ancien = debut - 5 * 24 * 3_600_000;
  stockage.ajouter(ancien, { nas_cpu: 12, nas_ram: 24 });
  stockage.ajouter(debut, { t_synology: 36, cpu: 85, reception: 17000 });
  stockage.fermer();

  let demo = false;
  const supervision = creerCycleSupervision({
    env: { SUPERVISION_ACTIVE: '1' }, dossierDonnees, destinations: {}, horloge: () => horloge,
    mesurer: async () => ({ cpu: 88, memoire: 96, reception: 22000, emission: 24000 }),
    privees: { lireCarteSynology: async () => ({
      demo, dateReleve: horloge - 1000,
      mesures: [{ libelle: 'Processeur', valeur: 0 }, { libelle: 'RAM', valeur: 27 }],
      sections: [
        { titre: 'Système', mesures: [{ libelle: 'Temp. CPU', valeur: 38 }] },
        { titre: 'Réseau eth0', mesures: [{ libelle: 'Réception', valeur: 2200 }] },
        { titre: 'Réseau bond0', mesures: [{ libelle: 'Réception', valeur: 4200 }, { libelle: 'Émission', valeur: 0 }] },
      ],
    }) },
  });
  supervision.demarrer();
  try {
    await supervision.relever();
    const { apresBarriere } = creerRoutesSupervision({ supervision, env: {}, texteAppareil: () => null });
    async function lire(requete = 'fenetre=24h', sessionReelle = { csrf: 'session-fictive' }, mesure = 'nas') {
      let statut, entetes, donnees;
      await apresBarriere({ req: { method: 'GET' }, chemin: '/admin/api/prive/supervision/' + mesure, sessionReelle,
        parametres: new URLSearchParams(requete), res: {
          writeHead(code, extras) { statut = code; entetes = extras; },
          end(corps) { donnees = JSON.parse(corps); },
        } });
      return { statut, entetes, donnees };
    }
    assert.equal((await lire('fenetre=24h', null)).statut, 401);
    assert.equal((await lire('fenetre=7j', null)).statut, 401);
    assert.equal((await lire('fenetre=30j')).statut, 400);
    assert.equal((await lire('fenetre=7j&fenetre=24h')).statut, 400);
    assert.equal((await lire('fenetre=7j&supplément=1')).statut, 400);
    for (const mesure of ['nas', 'cpu', 'memoire', 'reseau']) {
      const periode = (valeur) => lire('fenetre=' + valeur, undefined, mesure);
      assert.equal((await lire('fenetre=1h', null, mesure)).statut, 401);
      assert.equal((await periode('2h')).statut, 400);
      assert.equal((await periode('1h&fenetre=1h')).statut, 400);
      for (const [choix, nombre, pas] of [['1h', 12, PAS], ['24h', 288, PAS], ['7j', 168, 3_600_000]]) {
        const { statut, donnees } = await periode(choix);
        assert.equal(statut, 200, mesure + ' ' + choix);
        assert.equal(donnees.fenetre, choix);
        const fin = Math.floor(horloge / pas) * pas;
        assert.deepEqual(donnees.points.map((p) => p.date),
          Array.from({ length: nombre }, (_, i) => fin - (nombre - 1 - i) * pas));
      }
    }
    assert.equal((await lire('fenetre=1h', undefined, 'capteurs')).statut, 400);
    assert.equal((await lire('fenetre=1h')).donnees.points.at(-1).dateReleve, horloge - 1000);
    const semaine = await lire('fenetre=7j');
    assert.equal(semaine.statut, 200);
    assert.equal(semaine.entetes['Cache-Control'], 'no-store');
    assert.equal(semaine.donnees.pasMs, 3_600_000);
    assert.equal(semaine.donnees.points.length, 168);
    assert.deepEqual(semaine.donnees.points.find((p) => p.date === ancien), { date: ancien, valeurs: [12, 24, null, null, null] });
    assert.deepEqual(semaine.donnees.points.at(-1), { date: debut, valeurs: [0, 27, 4200, 0, 37] });
    assert.equal((await lire('fenetre=24h&fenetre=24h')).statut, 400);
    const { statut, entetes, donnees: { series, points } } = await lire();
    assert.equal(statut, 200);
    assert.equal(entetes['Cache-Control'], 'no-store');
    assert.deepEqual(series.map((s) => s.unite), ['%', '%', 'o/s', 'o/s', '°C']);
    assert.deepEqual(points.at(-2), { date: debut, valeurs: [null, null, null, null, 36] });
    assert.deepEqual(points.at(-1), { date: horloge, dateReleve: horloge - 1000, valeurs: [0, 27, 4200, 0, 38] });

    horloge += PAS;
    demo = true;
    await supervision.relever();
    assert.deepEqual((await lire()).donnees.points.at(-1), { date: horloge, valeurs: [null, null, null, null, null] });
  } finally { await supervision.arreter(); }
});

test('DSM : température, nombre de disques, RAID, remplissage et nettoyage projetés sans identifiants', () => {
  const mesures = mesuresSynology({
    disks: [
      { name: 'Drive 1', overview_status: 'normal', temp: '55', serial: 'serie-factice' },
      { bay: 2, status: 'failing', temperature: 50 },
      { bay: 3, status: 'empty' },
      { bay: 4, location: { type: 'usb' }, temperature: 71 },
    ],
    storagePools: [{ status: 'degraded' }, { status: 13 }],
    volumes: [{ status: 'normal', size: { total: '1000', used: '900' }, id: 'volume-factice' }],
  }, { vol_info: [{ total_size: '1000', used_size: '200' }] });
  assert.deepEqual(mesures, {
    nas_count: 2, nas_t_1: 55, nas_disk_1: 0, nas_t_2: 50, nas_disk_2: 1,
    nas_volume: 90, nas_raid: 1, nas_scrub: 1,
  });
  assert.deepEqual(mesuresSynology({ disks: [{ bay: 1, status: 'inconnu', temperature: 150 }] }), { nas_count: 1 });
  assert.throws(() => mesuresSynology({ erreur: true }), /indisponible/);
});

test('DSM : authentification du coffre, cookie réutilisé, appels en lecture et session renouvelée', async () => {
  let connexions = 0, version = 0, erreur = false;
  const coffre = {
    version: () => version,
    lire: (cle) => ({
      SYNOLOGY_URL: 'https://dsm.example.test',
      SYNOLOGY_USERNAME: 'compte-factice',
      SYNOLOGY_PASSWORD: 'mot-de-passe-factice',
    })[cle],
  };
  const privees = creerSourcesPrivees({ env: { SYNOLOGY_URL_ORIGINES: 'https://dsm.example.test' }, coffre, appelerHttp: async (url, options) => {
    const chemin = new URL(url);
    assert.equal(chemin.origin, 'https://dsm.example.test');
    assert.equal(options.redirect, 'error');
    if (chemin.pathname === '/webapi/auth.cgi') {
      connexions++;
      assert.equal(options.method, 'POST');
      assert.equal(chemin.search, '');
      assert.equal(new URLSearchParams(options.body).get('account'), 'compte-factice');
      return Response.json({ success: true, data: { sid: 'session_factice_dsm' } });
    }
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Cookie, 'id=session_factice_dsm');
    assert.equal(chemin.pathname, '/webapi/entry.cgi');
    if (chemin.searchParams.get('api') === 'SYNO.Storage.CGI.Storage') {
      assert.equal(chemin.searchParams.get('method'), 'load_info');
      if (erreur) return Response.json({ success: false });
      return Response.json({ success: true, data: { disks: [{ id: 'sda', temp: 42, status: 'normal' }] } });
    }
    if (chemin.searchParams.get('api') === 'SYNO.Core.Upgrade.Server') return Response.json({ success: false });
    assert.equal(chemin.searchParams.get('api'), 'SYNO.Core.System');
    return Response.json({ success: true, data: { vol_info: [{ total_size: 100, used_size: 65 }] } });
  } });
  assert.deepEqual(await privees.lireSupervisionSynology(), { nas_count: 1, nas_t_1: 42, nas_disk_1: 0, nas_volume: 65 });
  await privees.lireSupervisionSynology();
  assert.equal(connexions, 1);
  version++;
  await privees.lireSupervisionSynology();
  assert.equal(connexions, 2);
  erreur = true;
  await assert.rejects(privees.lireSupervisionSynology(), /Stockage DSM indisponible/);
  erreur = false;
  await privees.lireSupervisionSynology();
  assert.equal(connexions, 3);
  assert.equal(await creerSourcesPrivees({ env: {} }).lireSupervisionSynology(), null);
});

test('la sonde SMB est limitée au port 445 d’une IPv4 locale configurée', async () => {
  const { EventEmitter } = await import('node:events');
  const { sonderSmbSynology } = await import('../server/supervision/synology.js');
  const connecter = (evenement) => (options) => {
    assert.deepEqual(options, { host: '192.168.1.10', port: 445 });
    const socket = new EventEmitter();
    socket.setTimeout = (delai) => assert.equal(delai, 2000);
    socket.destroy = () => {};
    queueMicrotask(() => socket.emit(evenement));
    return socket;
  };
  assert.equal(await sonderSmbSynology('https://192.168.1.10:5001', connecter('connect')), 0);
  assert.equal(await sonderSmbSynology('https://192.168.1.10:5001', connecter('timeout')), 1);
  assert.equal(await sonderSmbSynology('https://dsm.example.test', () => assert.fail('aucun appel externe')), null);
});
