import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerLecteurDsm } from '../server/prive/sources/synology-native.js';
import { creerDisques } from '../server/sources/disques.js';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerLecteurFreeboxNatif } from '../server/prive/sources/freebox-native.js';
import { ouvrirStockage } from '../server/supervision/stockage.js';

const ENV_DSM = { HOME_ASSISTANT_DESACTIVE: '1', HOME_ASSISTANT_DB: '/racine-test-inexistante/home-assistant.sqlite', SYNOLOGY_URL: 'https://dsm.example.test',
  SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'mot-fictif' };
const ENV_FBX = { HOME_ASSISTANT_DESACTIVE: '1', HOME_ASSISTANT_DB: '/racine-test-inexistante/home-assistant.sqlite', FREEBOX_URL: 'https://fbx.example.test', FREEBOX_APP_TOKEN: 'mot-fictif' };
const mesure = (carte, nom) => carte.mesures.find((m) => m.libelle === nom)?.valeur;
const succes = (data) => Response.json({ success: true, data });
function dsm(anomalie) {
  return async (url, opt) => {
    assert.equal(opt.redirect, 'error');
    if (url.pathname.endsWith('/auth.cgi')) {
      assert.equal(opt.method, 'POST');
      assert.ok(!url.href.includes('mot-fictif'));
      return succes({ sid: 'session-test-64' });
    }
    assert.equal(opt.headers.Cookie, 'id=session-test-64');
    if (anomalie) return anomalie(opt);
    switch (url.searchParams.get('api')) {
      case 'SYNO.DSM.Info': return succes({ uptime: 12345, temperature: 39, serial: 'compte-fictif' });
      case 'SYNO.Core.System.Utilization': return succes({ cpu: { user_load: 12, system_load: 5, '5min_load': 37 }, memory: { real_usage: 44 } });
      case 'SYNO.Storage.CGI.Storage': return succes({ disks: [
        { id: 'sata1', model: 'Disque exemple', status: 'normal', temp: 35 },
        { id: 'sata2', model: 'absent', status: 'not_present' }, { id: 'sata3', model: 'mot-fictif', status: 'warning', temp: 38 },
        { id: 'sata4', status: 'failed', temp: 200 }, { id: 'sata5', status: 'indéterminé' },
        { id: 'sata6', status: 'normal', interface: 'usb' }, { id: 'sata1', status: 'failed' },
      ], volumes: [{ id: 'volume_1', status: 'normal', size: { total: '1000000', used: '300000' } },
        { id: 'volume_2', status: 'degraded', size: { total: '2000000', used: '500000' } },
        { id: 'volume_3', status: 'failed', size: { total: 3000000, free: 1000000 } },
        { id: 'volume_4', status: 'indéterminé', size: { total: 4000000, used: 5000000 } }] });
      default: return Response.json({ success: false });
    }
  };
}
function freebox(anomalie, avecDisque = true) {
  return async (url, opt) => {
    assert.equal(opt.redirect, 'manual');
    const res = (result) => Response.json({ success: true, result });
    if (url.pathname.endsWith('/login/')) return res({ challenge: 'defi-test' });
    if (url.pathname.endsWith('/login/session/')) return res({ session_token: 'session-test-64' });
    assert.equal(opt.headers['X-Fbx-App-Auth'], 'session-test-64');
    switch (url.pathname) {
      case '/api/v8/connection/': return anomalie ? anomalie(opt) : res({ rate_down: 3700000, rate_up: 16000 });
      case '/api/v8/call/log/': return res([{ type: 'missed', new: true, name: 'session-test-64' }, { type: 'missed', new: false }, { type: 'accepted', new: true }]);
      case '/api/v8/system/': return res({ uptime_val: 1234, sensors: [{ id: 'temp_cpum', value: 48 }, { id: 'temp_cpus', value: 51 },
        { id: 'temp_cpuap', value: 46 }, { name: 'Sonde boîtier', value: 33 }], fans: [{ name: 'Ventilateur', speed: 1200 }] });
      case '/api/v8/storage/disk/': return res(avecDisque ? [{ state: 'active', temperature: 38,
        partitions: [{ total_bytes: 1000, free_bytes: 500 }] }] : []);
      default: return res([]);
    }
  };
}

test('DSM fournit toutes les mesures réseau et écarte les baies vides et les secrets', async () => {
  const sources = creerSourcesPrivees({ env: ENV_DSM, appelerHttp: dsm() });
  const carte = await sources.lire('serveur', 'synology');
  assert.equal(carte.demo, false);
  for (const [nom, v] of [['Processeur', 17], ['Charge 5m', 0.37], ['RAM', 44], ['Temp. NAS', 39]]) assert.equal(mesure(carte, nom), v);
  assert.ok(mesure(carte, 'Démarrage') > 0);
  assert.deepEqual(carte.volumes.map(({ position, etat, utilise, total, libre }) => [position, etat, utilise, total, libre]),
    [[1, 'ok', 300000, 1000000, 700000], [2, 'attention', 500000, 2000000, 1500000],
      [3, 'erreur', 2000000, 3000000, 1000000], [4, 'inconnu', null, 4000000, null]]);
  assert.deepEqual(carte.disques.map(({ position, etat }) => [position, etat]),
    [[1, 'ok'], [3, 'attention'], [4, 'erreur'], [5, 'inconnu']]);
  assert.doesNotMatch(JSON.stringify(carte), /session-test|compte-fictif|mot-fictif|example\.test/);
});

test('Freebox présente les appels et les sondes sans publier le journal brut, y compris sans disque', async () => {
  for (const avecDisque of [true, false]) {
    const sources = creerSourcesPrivees({ env: ENV_FBX, appelerHttp: freebox(null, avecDisque) });
    const carte = await sources.lire('serveur', 'freebox');
    assert.equal(mesure(carte, 'Débit ↓'), 3700000);
    assert.equal(mesure(carte, 'Manqués'), 1);
    assert.ok(mesure(carte, 'Démarrage') > 0);
    assert.deepEqual(carte.sections[0].mesures.map(({ libelle }) => libelle), ['CP maître', 'CP esclave', 'CPU AP', 'Sonde 4']);
    assert.equal(carte.sections[1].mesures[0].valeur, 1200);
    assert.equal(carte.disques.length, Number(avecDisque));
    assert.doesNotMatch(JSON.stringify(carte), /session-test|mot-fictif|example\.test/);
  }
});

test('DSM et Freebox bornent les réponses et refusent les redirections et les délais dépassés', async () => {
  for (const anomalie of [
    () => new Response(null, { status: 302, headers: { Location: 'https://dehors.invalid/' } }),
    () => new Response('x'.repeat(1024 * 1024 + 1), { headers: { 'Content-Type': 'application/json' } }),
    (opt) => {
      assert.ok(opt.signal instanceof AbortSignal);
      throw new DOMException('Délai simulé', 'TimeoutError');
    },
  ]) {
    const sources = creerSourcesPrivees({ env: ENV_DSM, appelerHttp: dsm(anomalie), journal: () => {} });
    await assert.rejects(sources.lire('serveur', 'synology'), { statut: 503 });
    const fbx = creerLecteurFreeboxNatif(ENV_FBX, freebox(anomalie));
    await assert.rejects(fbx.lire('connexion'));
  }
});

test('le stockage de supervision produit une frise 24 h et distingue une observation d’un changement', () => {
  const db = ouvrirStockage(':memory:');
  try {
    const fin = 1_800_000_000_000;
    const debut = fin - 86_400_000;
    const lampe = { id: 'hue:exemple', etat: 'off' };
    db.lampes.enregistrer(debut - 1000, [lampe]);
    assert.equal(db.lampes.frise(fin).lampes[0].dernierChangement, null);
    db.lampes.enregistrer(debut + 2000, [{ ...lampe, etat: 'on' }]);
    db.lampes.enregistrer(debut + 3000, [{ ...lampe, etat: 'on' }]);
    db.lampes.enregistrer(debut + 2500, [lampe]);
    assert.deepEqual(db.lampes.frise(fin).lampes[0], { id: lampe.id, dernierChangement: debut + 2000, periodes: [
      { etat: 'off', debut: debut / 1000, fin: debut / 1000 + 2 },
      { etat: 'on', debut: debut / 1000 + 2, fin: fin / 1000 },
    ] });
  } finally { db.fermer(); }
});


test('DSM vérifie le certificat avant le premier octet HTTP et lit les identifiants montés', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-certificat-test-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cle = join(dossier, 'cle.pem'), certificat = join(dossier, 'certificat.pem');
  const commande = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=portail-test', '-keyout', cle, '-out', certificat], { stdio: 'ignore' });
  if (commande.error?.code === 'ENOENT') return t.skip('OpenSSL absent');
  assert.equal(commande.status, 0);
  const cert = await readFile(certificat);
  const empreinte = new X509Certificate(cert).fingerprint256;
  const compte = join(dossier, 'compte'), mdp = join(dossier, 'mot-de-passe');
  await writeFile(compte, 'compte-test', { mode: 0o600 });
  await writeFile(mdp, 'mot-de-passe-test', { mode: 0o600 });
  let requetes = 0;
  const serveur = createServer({ cert, key: await readFile(cle) }, async (req, res) => {
    requetes++;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/nas/webapi/auth.cgi') {
      const lu = new URLSearchParams(Buffer.concat(await Array.fromAsync(req)).toString());
      assert.equal(lu.get('account'), 'compte-test');
      assert.equal(lu.get('passwd'), 'mot-de-passe-test');
      return res.end(JSON.stringify({ success: true, data: { sid: 'session-de-test' } }));
    }
    assert.equal(req.url, '/nas/webapi/entry.cgi');
    assert.equal(req.headers.cookie, 'id=session-de-test');
    res.end(JSON.stringify({ success: true, data: { ok: true } }));
  }).listen(0, '127.0.0.1');
  t.after(() => { serveur.closeAllConnections(); return new Promise((resolve) => serveur.close(resolve)); });
  await once(serveur, 'listening');
  const env = { SYNOLOGY_URL: 'https://127.0.0.1:' + serveur.address().port + '/nas',
    SYNOLOGY_USERNAME_FILE: compte, SYNOLOGY_PASSWORD_FILE: mdp };
  const projeter = (lire) => lire('/webapi/entry.cgi');
  await assert.rejects(creerLecteurDsm(env, projeter)(), /Connexion DSM indisponible/);
  await assert.rejects(creerLecteurDsm({ ...env, SYNOLOGY_CERT_SHA256: '0'.repeat(64) }, projeter)(), /Connexion DSM indisponible/);
  assert.equal(requetes, 0);
  assert.equal((await creerLecteurDsm({ ...env, SYNOLOGY_CERT_SHA256: empreinte }, projeter)()).data.ok, true);
  assert.equal(requetes, 2);
});

test('DSM conserve la vérification TLS avec un nom DNS distinct de l’URL IP', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-dsm-sni-test-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cle = join(dossier, 'cle.pem'), certificat = join(dossier, 'certificat.pem');
  const fabrication = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=nas.exemple.test', '-addext', 'subjectAltName=DNS:nas.exemple.test', '-keyout', cle, '-out', certificat], { stdio: 'ignore' });
  if (fabrication.error?.code === 'ENOENT') return t.skip('OpenSSL absent');
  assert.equal(fabrication.status, 0);
  const nomsTls = [];
  let requetes = 0;
  const serveur = createServer({ cert: await readFile(certificat), key: await readFile(cle) }, (req, res) => {
    requetes++;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.endsWith('/auth.cgi') ? { success: true, data: { sid: 'session-dns-test' } } : { success: true, data: { ok: true } }));
  }).listen(0, '127.0.0.1');
  serveur.on('secureConnection', socket => nomsTls.push(socket.servername));
  t.after(() => { serveur.closeAllConnections(); return new Promise(resolve => serveur.close(resolve)); });
  await once(serveur, 'listening');

  const source = `import { creerLecteurDsm } from ${JSON.stringify(new URL('../server/prive/sources/synology-native.js', import.meta.url).href)};\n` +
    `const lecteur = creerLecteurDsm(process.env, lire => lire('/webapi/entry.cgi'));\n` +
    `try { await lecteur(); } catch (e) { let c=e; while(c && c.code!=='ERR_TLS_CERT_ALTNAME_INVALID') c=c.cause; process.exitCode = c ? 11 : 12; }`;
  async function lancer(nom) {
    const enfant = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: 'ignore', env: {
      PATH: process.env.PATH, NODE_EXTRA_CA_CERTS: certificat,
      SYNOLOGY_URL: 'https://127.0.0.1:' + serveur.address().port + '/nas',
      SYNOLOGY_NOM_TLS: nom, SYNOLOGY_USERNAME: 'compte-factice', SYNOLOGY_PASSWORD: 'mot-de-passe-factice',
    } });
    const [code] = await once(enfant, 'exit');
    return code;
  }
  assert.equal(await lancer('autre.exemple.test'), 11, 'un SAN différent est refusé après vérification TLS');
  assert.equal(requetes, 0, 'aucune requête HTTP avant la validation du nom');
  assert.equal(await lancer('nas.exemple.test'), 0, 'le nom TLS approuvé permet la lecture');
  assert.equal(nomsTls.at(-1), 'nas.exemple.test', 'la connexion réussie envoie le nom SAN déclaré en SNI');
  assert.equal(requetes, 2);
});

test('les baies DSM sont authentifiées et limitées aux positions, états connus, modèles et températures', async () => {
  const lire = creerDisques(ENV_DSM, dsm()).synology;
  assert.deepEqual(await lire(), { nom: 'Synology', baies: [
    { numero: 1, etat: 'ok', nom: 'Disque exemple', temperature: 35 }, { numero: 3, etat: 'attention', nom: null, temperature: 38 },
    { numero: 4, etat: 'erreur', nom: null, temperature: null },
  ] });
  for (const data of [{}, { volumes: [] }, { disks: [null] }]) {
    const invalide = creerDisques(ENV_DSM, dsm(() => succes(data))).synology;
    await assert.rejects(async () => invalide(), /Stockage DSM indisponible/);
  }
  const sansDisque = creerDisques(ENV_DSM, dsm(() => succes({ disks: [] }))).synology;
  assert.deepEqual(await sansDisque(), { nom: 'Synology', baies: [] });
});

test('Freebox distingue un journal vide, un journal absent et un refus', async () => {
  for (const [reponse, valeur, etat] of [
    [succesFreebox([]), 0, 'ok'], [succesFreebox(null), null, 'inconnu'],
    [Response.json({ success: false }), null, 'inconnu'],
    [succesFreebox([{ type: 'missed' }]), null, 'inconnu'],
  ]) {
    const appeler = freebox();
    const sources = creerSourcesPrivees({ env: ENV_FBX, appelerHttp: (url, opt) =>
      url.pathname.endsWith('/call/log/') ? reponse : appeler(url, opt) });
    const carte = await sources.lire('serveur', 'freebox');
    assert.deepEqual(carte.mesures.find((m) => m.libelle === 'Manqués'), { libelle: 'Manqués', valeur, etat });
  }
});

function succesFreebox(result) {
  return Response.json({ success: true, result });
}

test('les libellés des mesures d’appareils et de serveurs tiennent en dix caractères', async () => {
  const demo = creerSourcesPrivees({ env: {} });
  const cartes = [];
  for (const nom of ['freebox', 'imprimante', 'playstation', 'xbox', 'appletv']) cartes.push(await demo.lire('service', nom));
  for (const nom of ['nexus', 'synology', 'freebox']) cartes.push(await demo.lire('serveur', nom));
  cartes.push(await creerSourcesPrivees({ env: ENV_DSM, appelerHttp: dsm() }).lire('serveur', 'synology'));
  cartes.push(await creerSourcesPrivees({ env: ENV_FBX, appelerHttp: freebox() }).lire('serveur', 'freebox'));
  const libelles = [];
  for (const carte of cartes) {
    const mesures = [...(carte.valeurs ?? carte.mesures), ...(carte.sections ?? []).flatMap((s) => s.mesures)];
    libelles.push(...mesures.map((m) => m.libelle));
  }
  for (const libelle of libelles) assert.ok([...libelle].length <= 10, JSON.stringify(libelle));
});
