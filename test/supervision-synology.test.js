import assert from 'node:assert/strict';
import test from 'node:test';
import { mesuresSynology } from '../server/supervision/synology.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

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
