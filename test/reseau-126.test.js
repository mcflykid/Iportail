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
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerLecteurInterfacesDsm } from '../server/prive/sources/synology-native.js';
import { construireReseau, lireCommutateurNetgear, profilsReseau } from '../server/prive/sources/reseau-topologie.js';
import { creerInventaireReseau } from '../server/supervision/inventaire-reseau.js';
import { creerCentreNotifications } from '../server/supervision/centre-notifications.js';
import { cablageSimule, hoteReseau, reseauSimule } from './reseau-126-fixture.mjs';

for (const options of [{}, { nombrePorts: 8, macPartagee: true }]) {
  test(`agrégation du NAS et switch sur une box à ${options.nombrePorts ?? 4} ports`, () => {
    const d = cablageSimule(options);
    const resultat = construireReseau({ ...d, filairesViaNetgear: true });
    const ethernet = resultat.arbre.enfants[0].enfants.find(n => n.id === 'ethernet');
    const [lecteur, groupe, amont] = ethernet.enfants;
    assert.equal(lecteur.enfants[0].nom, 'Lecteur Aurore');
    assert.deepEqual(groupe.ports, [2, 3]);
    assert.equal(groupe.enfants[0].nom, 'Stockage Atlas');
    assert.equal(resultat.appareils.filter(a => a.type === 'nas').length, 1);
    assert.equal(amont.id, 'box-4');
    const switchLan = amont.enfants.find(n => n.id === 'netgear');
    assert.equal(switchLan.enfants.find(n => n.id === 'netgear-5').enfants[0].nom, 'Imprimante Quartz');
    assert.deepEqual(switchLan.enfants.filter(n => n.type !== 'port').map(n => n.nom), ['Poste Indigo', 'Console Ocre']);
    assert.ok(switchLan.enfants.filter(n => n.type !== 'port').every(n => n.portBox === null && n.portSwitch === null));
    assert.deepEqual(ethernet.enfants.flatMap(n => n.ports ?? [Number(n.id.slice(4))]),
      Array.from({ length: options.nombrePorts ?? 4 }, (_, i) => i + 1));
  });
}

test('les ports de l’agrégation peuvent être déclarés quand une adresse MAC est inconnue', () => {
  const d = cablageSimule();
  d.hotes[1].l3connectivities = [];
  d.portsBox[2].mac_list = [];
  d.hotes.splice(1, 1);
  const { appareils } = construireReseau({ ...d, portsAgregationNas: '3,2' });
  assert.deepEqual(appareils.find(a => a.nom === 'Stockage Atlas').portsBox, [2, 3]);
  for (const portsAgregationNas of ['2,2', '2,8', '2,4', '2,3,4', 'autre']) {
    const r = construireReseau({ ...d, portsAgregationNas });
    assert.equal(r.appareils.find(a => a.nom === 'Stockage Atlas').portsBox, undefined);
  }
});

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
  assert.deepEqual(commutateur.enfants.map(n => n.id), ['netgear-4']);
  assert.equal(commutateur.enfants[0].rx, 123);
  assert.equal(commutateur.enfants[0].enfants[0].nom, 'Serveur');
  assert.equal(box.enfants.find((n) => n.id === 'wifi-5').enfants[0].signal, -54);
  assert.equal(autres[0].etat, 'hors-ligne');
  assert.equal(compteurs.enLigne, 4);
  assert.doesNotMatch(JSON.stringify(arbre), /203\.0\.113\.42/);
});

test('le port amont déclaré prime et les appareils conservent leurs segments observés', () => {
  const netgear = hoteReseau('Netgear GS308E', 12);
  const xbox = hoteReseau('Xbox Series S', 40, { switch_name: 'Netgear' });
  const lampe = hoteReseau('Lampe AiDot', 44, { access: 'wifi' });
  function relever(portAmontNetgear, detecte, ids = [2, 4]) {
    const portsBox = ids.map(id => ({ id, link: 'up', mac_list: id === detecte ? [netgear.l2ident.id] : [] }));
    const topologie = construireReseau({ hotes: [netgear, xbox, lampe], portsBox, portAmontNetgear });
    const box = topologie.arbre.enfants[0];
    const ethernet = box.enfants.find(n => n.id === 'ethernet');
    const parent = [ethernet, ...ethernet.enfants].find(n => n.enfants.some(e => e.id === 'netgear'));
    return { topologie, parent, box };
  }
  const { topologie, parent, box } = relever('4', null, []);
  assert.equal(parent.id, 'box-4', 'le port déclaré existe même sans télémétrie');
  assert.equal(topologie.diagnosticAmontNetgear, null);
  const commutateur = parent.enfants.find(n => n.id === 'netgear');
  const console = commutateur.enfants.find(n => n.nom === 'Xbox Series S');
  assert.equal(console.lien, 'netgear');
  assert.equal(console.portSwitch, null);
  assert.equal(box.enfants.find(n => n.id === 'wifi-indetermine').enfants[0].nom, 'Lampe AiDot');
  const { lien, bande, portBox, portSwitch } = topologie.appareils.find(a => a.nom === 'Lampe AiDot');
  assert.deepEqual({ lien, bande, portBox, portSwitch }, { lien: 'wifi', bande: null, portBox: null, portSwitch: null });
  assert.equal(relever('4', null).parent.id, 'box-4');
  assert.equal(relever(undefined, null).parent.id, 'ethernet');
  assert.equal(relever('', 2).parent.id, 'box-2');
  assert.equal(relever('4', 4).topologie.diagnosticAmontNetgear, null);
  const conflit = relever('4', 2);
  assert.equal(conflit.parent.id, 'box-4');
  assert.equal(conflit.topologie.appareils.find(a => a.nom === 'Netgear GS308E').portBox, 4);
  assert.match(conflit.topologie.diagnosticAmontNetgear, /port Freebox 4 déclaré, port 2 détecté/);
  for (const invalide of ['0', '2.5', '9', '2x', '3']) {
    assert.equal(relever(invalide, null).parent.id, 'ethernet');
    const repli = relever(invalide, 2);
    assert.equal(repli.parent.id, 'box-2');
    assert.match(repli.topologie.diagnosticAmontNetgear, /NETGEAR_PORT_AMONT_FREEBOX invalide/);
  }
});

test('un export limité aux ports complète le commutateur détecté par la Freebox', async () => {
  const netgear = hoteReseau('Netgear GS308E', 12);
  const poste = hoteReseau('Poste Indigo', 13);
  const releveSwitch = await lireCommutateurNetgear('http://192.168.99.20/ports', async () => Response.json({
    ports: [{ id: 7, link: 'up', mac_list: [poste.l2ident.id] }],
  }));
  const { arbre, appareils } = construireReseau({
    hotes: [netgear, poste], portsSwitch: releveSwitch.ports,
    portsBox: [{ id: 3, link: 'up', mac_list: [netgear.l2ident.id, poste.l2ident.id] }],
    profils: profilsReseau({}, [], {}, { releveSwitch }),
  });
  const fiches = appareils.filter(a => a.type === 'switch');
  assert.deepEqual(fiches.map(a => [a.nom, a.modele, a.portBox]), [['Netgear GS308E', 'GS308E', 3]]);
  const ethernet = arbre.enfants[0].enfants.find(n => n.id === 'ethernet');
  const branche = ethernet.enfants.find(n => n.id === 'box-3').enfants.find(n => n.id === 'netgear');
  assert.equal(branche?.appareil, fiches[0].id);
  assert.equal(branche.enfants.find(n => n.id === 'netgear-7').enfants[0].nom, 'Poste Indigo');
});

test('une sonde introuvable se replie sur l’IP de l’application suivie, avec priorité à la MAC', () => {
  const parIp = hoteReseau('Équipement Opale', 12);
  const parMac = hoteReseau('Équipement Azur', 13);
  const portsBox = [[3, parIp], [4, parMac]].map(([id, h]) => ({ id, link: 'up', mac_list: [h.l2ident.id] }));
  const appareilSuivi = { label: 'Commutateur Opale', href: 'http://192.168.99.12/' };
  const env = { NETGEAR_URL: 'http://sonde-opale.local/' };
  for (const [NETGEAR_MAC, port, mac] of [[undefined, 3, parIp.l2ident.id], [parMac.l2ident.id, 4, parMac.l2ident.id]]) {
    const profils = profilsReseau({ ...env, NETGEAR_MAC }, [], {}, { appareilSuivi });
    const { arbre, appareils } = construireReseau({ hotes: [parIp, parMac], portsBox, profils });
    const fiches = appareils.filter(a => a.type === 'switch');
    assert.deepEqual(fiches.map(a => [a.portBox, a.etat, a.mac]), [[port, 'en-ligne', mac]]);
    const ethernet = arbre.enfants[0].enfants.find(n => n.id === 'ethernet');
    const branche = ethernet.enfants.find(n => n.id === 'box-' + port).enfants.find(n => n.id === 'netgear');
    assert.equal(branche?.appareil, fiches[0].id);
  }
});

test('un nom court inconnu laisse la Freebox rattacher son unique commutateur au port relevé', () => {
  const netgear = hoteReseau('Netgear GS308E', 12);
  const { arbre, appareils } = construireReseau({
    hotes: [netgear],
    portsBox: [{ id: 3, link: 'up', mac_list: [netgear.l2ident.id] }],
    profils: profilsReseau({ NETGEAR_URL: 'http://commutateur-essai' }, []),
  });
  const fiches = appareils.filter(a => a.type === 'switch');
  assert.deepEqual(fiches.map(a => [a.nom, a.portBox, a.etat]), [['Netgear GS308E', 3, 'en-ligne']]);
  const ethernet = arbre.enfants[0].enfants.find(n => n.id === 'ethernet');
  assert.deepEqual(ethernet.enfants.map(n => n.id), ['box-3']);
  assert.equal(ethernet.enfants[0].enfants.find(n => n.id === 'netgear')?.appareil, fiches[0].id);
});

test('le lien du commutateur correspond à l’hôte identifié par sa MAC', () => {
  const netgear = hoteReseau('Netgear GS308E', 12, { name: 'commutateur-essai' });
  const poste = hoteReseau('Poste Indigo', 13);
  const env = { NETGEAR_MAC: netgear.l2ident.id };
  const ancienneSonde = 'http://192.168.99.13/';
  const interfaceIp = 'https://192.168.99.12:8443/';
  const interfaceNom = 'http://commutateur-essai.local/';
  for (const [NETGEAR_URL, href, attendu] of [
    [ancienneSonde, undefined, null],
    [ancienneSonde, interfaceIp, interfaceIp],
    [interfaceIp, undefined, interfaceIp],
    [interfaceNom, undefined, interfaceNom],
  ]) {
    const { arbre, appareils } = construireReseau({
      hotes: [netgear, poste],
      profils: profilsReseau({ ...env, NETGEAR_URL }, [], {}, { appareilSuivi: { href } }),
    });
    const fiche = appareils.find(a => a.type === 'switch');
    assert.equal(fiche.ip, '192.168.99.12');
    assert.equal(fiche.url, attendu);
    const ethernet = arbre.enfants[0].enfants.find(n => n.id === 'ethernet');
    assert.equal(ethernet.enfants.find(n => n.appareil === fiche.id)?.url, attendu);
  }
});

test('l’inventaire journalise un conflit de câblage sans répéter le même diagnostic', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'reseau-amont-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const d = reseauSimule();
  const messages = [];
  let date = 1_800_000_000_000;
  const inventaire = creerInventaireReseau({
    fichier: join(dossier, 'supervision.sqlite'), horloge: () => date,
    lireSources: async () => ({ ...d, portAmontNetgear: '4' }), reglages: () => ({}), journal: message => messages.push(message),
  });
  await inventaire.lire();
  date += 31_000;
  await inventaire.lire();
  assert.deepEqual(messages, ['[reseau] Netgear GS308E : port Freebox 4 déclaré, port 2 détecté. Port déclaré utilisé.']);
});

for (const [code, diagnostic] of [['insufficient_rights', 'droit Freebox refusé'], ['invalid_token', 'session Freebox refusée']]) {
  test(`un échec Freebox mémorisé conserve le diagnostic « ${diagnostic} »`, async (t) => {
    const dossier = await mkdtemp(join(tmpdir(), 'reseau-droits-'));
    t.after(() => rm(dossier, { recursive: true, force: true }));
    const journal = [];
    let refus = 0;
    const env = { FREEBOX_URL: 'http://192.168.99.254', FREEBOX_APP_TOKEN: 'jeton-fictif' };
    const sources = creerSourcesPrivees({ env, appelerHttp: async (url) => {
      assert.equal(url.origin, env.FREEBOX_URL);
      const chemin = url.pathname;
      if (chemin.endsWith('/login/')) return Response.json({ success: true, result: { challenge: 'challenge-fictif' } });
      if (chemin.endsWith('/login/session/') && code === 'insufficient_rights') {
        return Response.json({ success: true, result: { session_token: 'session-fictive' } });
      }
      if (chemin.endsWith('/lan/browser/interfaces/')) {
        return Response.json({ success: true, result: [{ name: 'pub' }] });
      }
      if (chemin.endsWith('/login/session/') || chemin.endsWith('/lan/browser/pub/')) {
        refus++;
        return Response.json({ success: false, error_code: code, msg: 'message-fictif-à-masquer' }, { status: 403 });
      }
      return new Response(null, { status: 404 });
    } });
    await assert.rejects(sources.lireTopologieNatif());
    const avant = refus;
    const inventaire = creerInventaireReseau({ fichier: join(dossier, 'supervision.sqlite'),
      lireSources: sources.lireTopologieNatif, reglages: () => ({}), journal: message => journal.push(message) });
    await assert.rejects(inventaire.lire(), { statut: 503 });
    assert.equal(refus, avant);
    assert.ok(journal[0].includes('[' + diagnostic + ']'), journal[0]);
    assert.doesNotMatch(journal.join('\n'), /message-fictif|jeton-fictif|session-fictive|192\.168/);
  });
}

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
  assert.deepEqual((await lireCommutateurNetgear('http://192.168.99.12/ports', async (url, o) => {
    assert.equal(url.pathname, '/ports');
    assert.equal(o.method, 'GET');
    assert.equal(o.redirect, 'manual');
    return Response.json({ ports: d.portsSwitch });
  })).ports, d.portsSwitch);
  assert.equal(await lireCommutateurNetgear('https://example.invalid/ports', () => assert.fail('Pas de requête hors LAN')), null);

  const sansTable = construireReseau({ ...d, portsSwitch: null });
  const ethernet = sansTable.arbre.enfants[0].enfants[0];
  const sw = ethernet.enfants[1].enfants.find((n) => n.id === 'netgear');
  assert.equal(sw.portsDisponibles, false);
  assert.equal(sw.enfants.find((n) => n.nom === 'Serveur').portSwitch, null);
  assert.equal(sw.enfants.find((n) => n.nom === 'Serveur').portBox, 2);
  assert.ok(sw.enfants.every((n) => n.type !== 'port'), 'aucun port fabriqué sans télémétrie');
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
  // La première observation sert de référence : rien de « nouveau », aucune alerte (#806).
  assert.equal(telephone.nouveau, false);
  assert.equal(v1.compteurs.nouveaux, 0);
  assert.equal(centre().length, 0);
  d.hotes = [hoteReseau('iPhone', 50), hoteReseau('Console', 52)];
  maintenant += 31_000;
  const suivant = await inventaire.lire();
  assert.equal(suivant.appareils.find((a) => a.nom === 'Console').nouveau, true);
  assert.equal(centre()[0].texte, 'Nouvel appareil : Console');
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

test('un inventaire antérieur au repère perd ses « Nouveau » posés en bloc, une seule fois', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'reseau-806-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'supervision.sqlite');
  const d = reseauSimule();
  d.hotes = [hoteReseau('iPhone', 50)];
  d.stations = [];
  d.portsBox = d.portsSwitch = [];
  let maintenant = 1_800_000_000_000;
  const options = { fichier, coffre: creerCoffre({ dossier, env: {} }), horloge: () => maintenant,
    lireSources: async () => d, reglages: () => ({}) };
  await creerInventaireReseau(options).lire();
  const db = new DatabaseSync(fichier);
  db.exec('UPDATE inventaire_reseau SET connu=0; DROP TABLE inventaire_reseau_reference');
  db.close();
  maintenant += 31_000;
  assert.equal((await creerInventaireReseau(options).lire()).compteurs.nouveaux, 0);
  d.hotes.push(hoteReseau('iPad', 51));
  maintenant += 31_000;
  assert.equal((await creerInventaireReseau(options).lire()).compteurs.nouveaux, 1);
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
  const acces = '/admin/api/prive/acces/freebox';
  const reglages = { champs: { 'port-netgear': '4', 'ports-agregation': ' 2, 3 ', 'filaires-netgear': '1' } };
  assert.equal((await req(app.admin, acces, { 'x-csrf': 'essai' }, reglages)).status, 401);
  assert.equal(lectures, 0);
  const { jeton } = app.auth.creerSession();
  const headers = { cookie: app.auth.nomCookie + '=' + jeton };
  const { csrf } = app.auth.session({ headers });
  assert.equal((await req(app.admin, acces, headers, reglages)).status, 403);
  const protege = { ...headers, 'x-csrf': csrf };
  const enregistrement = await req(app.admin, acces, protege, reglages);
  assert.equal(enregistrement.status, 200);
  assert.equal(enregistrement.headers.get('cache-control'), 'no-store');
  const ids = Object.keys(reglages.champs);
  const champs = (await enregistrement.json()).champs.filter(c => ids.includes(c.id));
  assert.deepEqual(champs.map(c => [c.id, c.valeur, c.etat]), [
    ['port-netgear', '4', 'coffre'], ['ports-agregation', '2,3', 'coffre'], ['filaires-netgear', '1', 'coffre'],
  ]);
  const lecture = await (await req(app.admin, '/admin/api/prive/acces', headers)).json();
  assert.deepEqual(lecture.services.freebox.filter(c => ids.includes(c.id)), champs);
  const sansSession = await req(app.admin, '/admin/api/prive/acces');
  if (sansSession.ok) assert.ok(!(await sansSession.json()).services.freebox.some(c => ids.includes(c.id)));
  for (const [id, valeur] of [['port-netgear', 'https://exemple.invalid'], ['ports-agregation', '2,2'], ['filaires-netgear', 'oui']]) {
    assert.equal((await req(app.admin, acces, protege, { champs: { [id]: valeur } })).status, 400);
  }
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
