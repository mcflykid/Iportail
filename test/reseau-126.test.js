import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { creerApplication } from './serveur-fixture.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerLecteurFreeboxNatif } from '../server/prive/sources/freebox-native.js';
import { creerLecteurInterfacesDsm } from '../server/prive/sources/synology-native.js';
import { construireReseau, lirePortsNetgear } from '../server/prive/sources/reseau-topologie.js';
import { creerInventaireReseau } from '../server/supervision/inventaire-reseau.js';
import { creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { hoteReseau, reseauSimule } from './reseau-126-fixture.mjs';

const hote = (nom, fin, actif = true) => ({
  primary_name: nom, active: actif, l2ident: { id: '02:00:00:00:00:' + fin },
  l3connectivities: [{ addr: '192.168.1.' + Number(fin), active: actif }],
});

test('les associations radio et Ethernet priment, seule une preuve rattache au switch', () => {
  const { arbre, autres, compteurs } = construireReseau({
    hotes: [hote('Synology', '10'), hote('Netgear', '11'), hote('Serveur', '12'), hote('iPhone', '13'), hote('Xbox', '14', false)],
    box: { ip: '192.168.1.254', nom: 'Freebox Delta' },
    profils: [{ ip: '192.168.1.11', type: 'switch' }],
    portsBox: [{ id: 1, link: 'up', speed: '1000', mac_list: [{ mac: '02:00:00:00:00:10' }] },
      { id: 2, link: 'up', speed: '1000', mac_list: [{ mac: '02:00:00:00:00:11' }, { mac: '02:00:00:00:00:12' }] }],
    portsSwitch: [{ id: 4, link: 'up', speed: 1000, mac_list: [{ mac: '02:00:00:00:00:12' }], rx_bytes: 123 }],
    stations: [{ mac: '02:00:00:00:00:13', bande: '5g', signal: -54, rx_rate: 2048 }],
    interfacesNas: [{ mac: '02:00:00:00:00:10', ip: '192.168.1.10', identifiant: 'bond0' }],
    connexion: { rate_down: 1234, ipv4: '203.0.113.42' },
  });
  const [box] = arbre.enfants;
  const ethernet = box.enfants.find((n) => n.id === 'ethernet');
  assert.equal(ethernet.enfants[0].enfants[0].interfaceNas, 'Bond 1');
  const commutateur = ethernet.enfants[1].enfants.find((n) => n.type === 'switch');
  assert.equal(commutateur.enfants.length, 8);
  assert.equal(commutateur.enfants[3].rx, 123);
  assert.equal(commutateur.enfants[3].enfants[0].nom, 'Serveur');
  assert.equal(box.enfants.find((n) => n.id === 'wifi-5').enfants[0].signal, -54);
  assert.equal(autres[0].etat, 'hors-ligne');
  assert.equal(compteurs.enLigne, 4);
  assert.doesNotMatch(JSON.stringify(arbre), /203\.0\.113\.42/);
});


test('les trois lecteurs natifs bornent les requêtes et réutilisent les accès existants', async () => {
  const d = reseauSimule();
  const repond = (result) => Response.json({ success: true, result });
  const requetes = [];
  const freebox = creerLecteurFreeboxNatif({ FREEBOX_URL: 'http://192.168.99.254/', FREEBOX_APP_TOKEN: 'jeton-fictif' }, async (u, o) => {
    assert.equal(u.hostname, '192.168.99.254');
    assert.equal(o.redirect, 'manual');
    assert.ok(o.signal);
    requetes.push([u.pathname, o.method]);
    const p = u.pathname.replace(/^\/api\/v8\//, '');
    if (p === '/api_version') return Response.json({ device_type: 'FreeboxServer7,1' });
    if (p === 'login/') return repond({ challenge: 'challenge-fictif' });
    if (p === 'login/session/') return repond({ session_token: 'session-fictive' });
    assert.equal(o.headers['X-Fbx-App-Auth'], 'session-fictive');
    switch (p) {
      case 'lan/browser/interfaces/': return repond([{ name: 'pub' }]);
      case 'lan/browser/pub/': return repond(d.hotes);
      case 'lan/config/': return repond({ ip: d.box.ip });
      case 'connection/': return repond(d.connexion);
      case 'switch/status/': return repond(d.portsBox);
      case 'switch/port/1/stats': return repond({ rx_good_bytes: 1000, tx_bytes_rate: 25 });
      case 'wifi/ap/': return repond([{ id: 0, config: { band: '5g' } }, { id: '../' }]);
      case 'wifi/ap/0/stations/': return repond(d.stations.slice(0, 1));
      default: return new Response(null, { status: 404 });
    }
  });
  const brut = await freebox.lireTopologie();
  assert.equal(brut.box.nom, 'Freebox Delta');
  assert.equal(brut.box.ip, d.box.ip);
  assert.equal(brut.stations[0].bande, '5g');
  assert.equal(brut.portsBox[0].rx_bytes, 1000);
  assert.deepEqual(requetes.filter(([, verbe]) => verbe === 'POST'), [['/api/v8/login/session/', 'POST']]);

  const dsm = creerLecteurInterfacesDsm({ SYNOLOGY_URL: 'https://192.168.99.10:5001', SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'mot-de-passe-fictif' },
    async (u, o) => {
      assert.equal(o.redirect, 'error');
      if (u.pathname.endsWith('auth.cgi')) return Response.json({ success: true, data: { sid: 'sid-fictif' } });
      assert.equal(u.searchParams.get('api'), 'SYNO.DSM.Network');
      assert.equal(o.method, 'GET');
      return Response.json({ success: true, data: { interfaces: [
        { id: 'bond0', mac: d.interfacesNas[0].mac, ip: [{ address: d.interfacesNas[0].ip }] },
      ] } });
    });
  assert.deepEqual(await dsm(), d.interfacesNas);
  assert.deepEqual(await lirePortsNetgear('http://192.168.99.12/ports', async (url, o) => {
    assert.equal(url.pathname, '/ports');
    assert.equal(o.method, 'GET');
    assert.equal(o.redirect, 'manual');
    return Response.json({ ports: d.portsSwitch });
  }), d.portsSwitch);
  assert.equal(await lirePortsNetgear('https://example.invalid/ports', () => assert.fail('Pas de requête hors LAN')), null);

  const sansTable = construireReseau({ ...d, portsSwitch: null });
  const ethernet = sansTable.arbre.enfants[0].enfants[0];
  const sw = ethernet.enfants[1].enfants.find((n) => n.id === 'netgear');
  assert.equal(sw.portsDisponibles, false);
  assert.equal(sw.enfants.find((n) => n.nom === 'Serveur').portSwitch, null);
  assert.equal(sw.enfants.find((n) => n.nom === 'Serveur').portBox, 2);
  assert.equal(sw.enfants[0].etat, 'indisponible');
});

test('première vue, cache partagé, alertes et préférences persistent entre deux instances', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'reseau-126-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'supervision.sqlite');
  const coffre = creerCoffre({ dossier, env: {} });
  const d = reseauSimule();
  d.hotes = [hoteReseau('iPhone', 50)];
  d.stations = [];
  d.portsBox = d.portsSwitch = [];
  let maintenant = 1_800_000_000_000, lectures = 0, alerte = true;
  const options = { fichier, coffre, horloge: () => maintenant, lireSources: async () => { lectures++; return d; },
    reglages: () => ({ alertesPortail: { sources: { 'nouveaux-appareils': { autoriser: alerte, banniere: true, gravite: 'info' } } } }) };
  function centre() {
    const db = new DatabaseSync(fichier);
    try { return creerCentreNotifications(db).lire(maintenant); } finally { db.close(); }
  }
  let inventaire = creerInventaireReseau(options);
  const [v1, v2] = await Promise.all([inventaire.lire(), inventaire.lire()]);
  assert.equal(v1, v2);
  assert.equal(lectures, 1);
  const telephone = v1.appareils.find((a) => a.nom === 'iPhone');
  assert.equal(telephone.premiereVue, maintenant);
  assert.equal(telephone.nouveau, true);
  assert.equal(centre().filter((a) => a.type === 'nouvel-appareil').length, 1);
  assert.equal(centre()[0].texte, 'Nouvel appareil : iPhone');
  await assert.rejects(inventaire.modifier({ id: telephone.id, action: 'renommer', nom: '02:00:00:00:00:32' }), { statut: 400 });
  await inventaire.modifier({ id: telephone.id, action: 'renommer', nom: 'Téléphone du salon' });
  await inventaire.modifier({ id: telephone.id, action: 'connaitre' });
  await inventaire.modifier({ id: telephone.id, action: 'ignorer' });
  inventaire = creerInventaireReseau(options);
  const a = (await inventaire.lire()).appareils.find((a) => a.id === telephone.id);
  assert.equal(a.nom, 'Téléphone du salon');
  assert.equal(a.ignore, true);
  assert.equal(a.nouveau, false);
  assert.equal(centre().length, 1);
  alerte = false;
  d.hotes = [hoteReseau('iPad', 51)];
  maintenant += 31_000;
  const v3 = await inventaire.lire();
  assert.equal(v3.appareils.find((a) => a.nom === 'iPad').nouveau, true);
  assert.equal(v3.appareils.find((a) => a.id === telephone.id).etat, 'hors-ligne');
  assert.equal(centre().length, 1, 'la préférence arrête les alertes, la détection continue');
});

test('route réseau réservée à la vraie session, écritures sous CSRF et aucune projection publique', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'reseau-http-126-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const journaux = [];
  const d = reseauSimule();
  let lectures = 0;
  const app = creerApplication({ dossierDonnees: dossier, journal: (m) => journaux.push(m),
    env: { DEV: '1', AUTH_DESACTIVEE: '1', EXIGER_2FA: '0' },
    sourcesPrivees: { reseauConfigure: () => true, async lireTopologieNatif() { lectures++; return d; } },
  });
  const route = '/admin/api/prive/reseau';
  async function req(serveur, url, headers, corps) {
    const h = new Headers();
    let status, contenu;
    const request = Object.assign(Readable.from(corps ? [Buffer.from(JSON.stringify(corps))] : []), {
      method: corps ? 'POST' : 'GET', url, socket: { remoteAddress: '127.0.0.1' },
      headers: { host: 'localhost', origin: 'http://localhost', 'content-type': 'application/json', ...headers },
    });
    const res = {
      setHeader(n, v) { h.set(n, v); },
      writeHead(s, extra) { status = s; for (const [n, v] of Object.entries(extra ?? {})) h.set(n, v); },
      end(v) { this.writableEnded = true; contenu = v; },
    };
    await serveur.listeners('request')[0](request, res);
    return new Response(contenu, { status, headers: h });
  }
  assert.equal((await req(app.admin, route)).status, 401);
  assert.equal((await req(app.publique, route)).status, 404);
  assert.equal(lectures, 0);
  const { jeton } = app.auth.creerSession();
  const headers = { cookie: app.auth.nomCookie + '=' + jeton };
  const { csrf } = app.auth.session({ headers });
  assert.equal((await req(app.publique, route, headers)).status, 404);
  const res = await req(app.admin, route, headers);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const v = await res.json();
  assert.equal(v.compteurs.enLigne, 21);
  assert.equal(v.autres.length, 5);
  assert.equal(v.appareils.find((a) => a.nom === 'Synology DS1813+').mac, d.hotes[0].l2ident.id);
  assert.doesNotMatch(JSON.stringify(v), /203\.0\.113\.249/);
  const corps = { id: v.appareils.find((a) => a.type === 'nas').id, action: 'connaitre' };
  assert.equal((await req(app.admin, route, headers, corps)).status, 403);
  assert.equal((await req(app.admin, route, { ...headers, 'x-csrf': csrf }, corps)).status, 200);
  const notifications = await (await req(app.admin, '/admin/api/prive/supervision/notifications', headers)).json();
  assert.ok(notifications.sources.some((s) => s.id === 'nouveaux-appareils'));
  const centre = await (await req(app.admin, '/admin/api/prive/notifications/centre', headers)).json();
  assert.doesNotMatch(JSON.stringify(centre), /02:00:00|192\.168\.99|203\.0\.113/);
  const projection = await (await req(app.publique, '/api/disposition')).text();
  assert.doesNotMatch(projection, /02:00:00|192\.168\.99|203\.0\.113|nouveaux-appareils|Synology DS1813\+/);
  assert.doesNotMatch(journaux.join('\n'), /02:00:00|192\.168\.99|203\.0\.113/);
});
