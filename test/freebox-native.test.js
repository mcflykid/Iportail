import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerAutorisationFreebox, creerLecteurFreeboxNatif } from '../server/prive/sources/freebox-native.js';

const repond = (result) => Response.json({ success: true, result });
const adresse = 'http://127.0.0.1:8899';

test('la Freebox découvre la version avant l’appairage et partage la découverte entre ses lectures', async () => {
  const chemins = [];
  const env = { FREEBOX_URL: adresse };
  let racineAnnoncee = '/passerelle/api/';
  let prefixe = '/passerelle/api/v12/';
  const transport = async (url, options) => {
    assert.equal(url.origin, adresse);
    assert.equal(options.redirect, 'manual');
    chemins.push(url.pathname);
    if (url.pathname === '/api_version') {
      assert.equal(options.headers?.['X-Fbx-App-Auth'], undefined);
      return Response.json({ api_version: '12.3', api_base_url: racineAnnoncee, api_domain: 'tiers.invalid' });
    }
    assert.ok(url.pathname.startsWith(prefixe), url.pathname);
    switch (url.pathname.slice(prefixe.length)) {
      case 'login/authorize/': return repond({ track_id: 42, app_token: 'jeton-fictif' });
      case 'login/authorize/42': return repond({ status: 'granted' });
      case 'login/': return repond({ challenge: 'essai' });
      case 'login/session/':
        assert.equal(JSON.parse(options.body).password, createHmac('sha1', 'jeton-fictif').update('essai').digest('hex'));
        return repond({ session_token: 'session-fictive' });
      case 'connection/':
        assert.equal(options.headers['X-Fbx-App-Auth'], 'session-fictive');
        return repond({ state: 'up' });
      case 'wifi/config/': return repond({ enabled: true });
      default: assert.fail(`Chemin inattendu : ${url.pathname}`);
    }
  };
  const autoriser = creerAutorisationFreebox(env, { ecrire: (cle, valeur) => { env[cle] = valeur; } }, transport);
  assert.deepEqual(await autoriser(), { etat: 'attente' });
  assert.deepEqual(await autoriser(), { etat: 'accorde' });
  const lecteur = creerLecteurFreeboxNatif(env, transport);
  assert.deepEqual(await Promise.all([lecteur.lire('connexion'), lecteur.lire('wifi')]), [{ state: 'up' }, true]);
  assert.deepEqual(chemins, ['/api_version', prefixe + 'login/authorize/', prefixe + 'login/authorize/42',
    '/api_version', prefixe + 'login/', prefixe + 'login/session/', prefixe + 'connection/', prefixe + 'wifi/config/']);

  racineAnnoncee = '//tiers.invalid/api/';
  prefixe = '/api/v12/';
  const lecteurProtege = creerLecteurFreeboxNatif(env, transport);
  assert.deepEqual(await lecteurProtege.lire('connexion'), { state: 'up' });
});

test('la Freebox garde le jeton d’appairage en mémoire jusqu’à l’accord physique', async () => {
  const coffre = new Map();
  let compteur = 0;
  const autoriser = creerAutorisationFreebox({ FREEBOX_URL: adresse }, { ecrire: coffre.set.bind(coffre) }, async (url, opt) => {
    assert.equal(url.origin, adresse);
    assert.equal(opt.redirect, 'manual');
    if (url.pathname === '/api_version') return Response.json({ api_version: '8.0' });
    compteur++;
    if (url.pathname.endsWith('/authorize/')) {
      assert.equal(opt.method, 'POST');
      assert.equal(JSON.parse(opt.body).app_id, 'org.iportail.app');
      return repond({ track_id: 42, app_token: 'jeton-fictif' });
    }
    assert.equal(url.pathname, '/api/v8/login/authorize/42');
    return repond({ status: compteur === 3 ? 'granted' : 'pending' });
  });
  assert.deepEqual(await autoriser(), { etat: 'attente' });
  assert.deepEqual(await autoriser(), { etat: 'attente' });
  assert.equal(coffre.size, 0);
  assert.deepEqual(await autoriser(), { etat: 'accorde' });
  assert.equal(coffre.get('FREEBOX_APP_TOKEN'), 'jeton-fictif');
});

test('l’identifiant Freebox configurable est utilisé pour demander une autorisation', async () => {
  const autoriser = creerAutorisationFreebox({ FREEBOX_URL: adresse, FREEBOX_APP_ID: 'fr.example.portail' },
    { ecrire() {} }, async (_url, options) => {
      assert.equal(JSON.parse(options.body).app_id, 'fr.example.portail');
      return repond({ track_id: 8, app_token: 'jeton-fictif' });
    });
  assert.deepEqual(await autoriser(), { etat: 'attente' });
});

test('la session Freebox partage un challenge HMAC et omet les mesures absentes', async () => {
  let sessions = 0;
  const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'fictif' }, async (url, opt) => {
    const chemin = url.pathname.replace('/api/v8/', '');
    if (chemin === 'login/') return repond({ challenge: 'essai' });
    if (chemin === 'login/session/') {
      sessions++;
      assert.equal(JSON.parse(opt.body).password, createHmac('sha1', 'fictif').update('essai').digest('hex'));
      return repond({ session_token: 'session-fictive' });
    }
    assert.equal(opt.headers['X-Fbx-App-Auth'], 'session-fictive');
    assert.equal(opt.method, 'GET');
    return repond({
      'connection/': { state: 'up', rate_down: 3700000, rate_up: 1000 },
      'lan/browser/pub/': [{ active: true }, { active: false }],
      'system/': { sensors: [{ name: 'CPU A', value: 70 }, { name: 'CPU B', value: 76 }, { name: 'Disque', value: 44 }] },
    }[chemin]);
  });
  assert.deepEqual(await lecteur.valeurs(), [['État', 'En ligne'], ['Appareils', 1],
    ['Débit ↓', 3700000, 'o/s'], ['Débit ↑', 1000, 'o/s'], ['Processeur', 76, '°C'], ['Disque dur', 44, '°C']]);
  assert.equal(sessions, 1);
  await assert.rejects(lecteur.lire('../login/'), /inconnue/);
});

test('Réseau domestique conserve les trente hôtes Freebox, y compris inactifs, sans dépendre de HA', async () => {
  const ha = Array.from({ length: 30 }, (_, i) => ({
    nom: 'Appareil ' + (i + 1), etat: i % 3 === 0 ? 'home' : 'not_home', activite: 1_800_000_000 + i,
  }));
  const appeler = async (url, options) => {
    if (url.pathname === '/api/v8/login/') return repond({ challenge: 'essai' });
    if (url.pathname === '/api/v8/login/session/') return repond({ session_token: 'session-fictive' });
    assert.equal(url.origin, adresse);
    assert.equal(options.method, 'GET');
    if (url.pathname.endsWith('/interfaces/')) {
      return repond([{ name: 'pub' }, { name: 'invite' }, { name: 'vide' }, { name: 'sans-resultat' }, { name: '../autre' }]);
    }
    const fabriquerHote = (h, dernier = h.activite) => ({
      primary_name: h.nom, active: h.etat === 'home', reachable: true,
      last_activity: dernier, l2ident: { id: '02:00:00:11:22:' + (h.activite - ha[0].activite).toString(16).padStart(2, '0') },
    });
    if (url.pathname.endsWith('/pub/')) return repond(ha.slice(0, 29).map((h) => fabriquerHote(h)));
    if (url.pathname.endsWith('/vide/')) return repond(null);
    if (url.pathname.endsWith('/sans-resultat/')) return Response.json({ success: true });
    assert.equal(url.pathname, '/api/v8/lan/browser/invite/');
    return repond([fabriquerHote(ha[0], ha[0].activite - 10), fabriquerHote(ha[29])]);
  };
  const sources = creerSourcesPrivees({ env: { FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'fictif', HOME_ASSISTANT_DESACTIVE: '1' }, appelerHttp: appeler });
  const reseau = await sources.lire('reseau');
  assert.equal(reseau.demo, false);
  assert.equal(reseau.connectes, 10);
  const appareils = reseau.groupes.flatMap((g) => g.appareils).concat(reseau.autres);
  assert.equal(appareils.length, ha.length);
  const parNom = new Map(appareils.map((a) => [a.nom, a]));
  for (const h of ha) {
    const a = parNom.get(h.nom);
    assert.deepEqual([a.enLigne, Date.parse(a.derniereActivite) / 1000], [h.etat === 'home', h.activite]);
  }
  assert.doesNotMatch(JSON.stringify(reseau), /02:00:00:11:22:/);
});

test('le service Freebox projette les noms actifs et une heure de débits sans identifiants', async () => {
  const maintenant = Math.floor(Date.now() / 1000);
  const appeler = async (url, options) => {
    const chemin = url.pathname.slice('/api/v8/'.length);
    if (chemin === 'rrd/') {
      assert.equal(options.method, 'GET');
      assert.equal(Number(url.searchParams.get('date_end')) - Number(url.searchParams.get('date_start')), 3600);
      assert.equal(url.searchParams.get('db'), 'net');
    }
    return repond({
      'login/': { challenge: 'essai' },
      'login/session/': { session_token: 'session-fictive' },
      'connection/': { state: 'up', rate_down: 1000, ipv4: '203.0.113.73', line_id: 'ligne-fictive' },
      'lan/browser/pub/': [
        { primary_name: 'Tablette', active: true, rate_down: 0, rate_up: 512, id: 'hote-fictif' },
        { primary_name: 'Imprimante', active: true },
        { primary_name: '203.0.113.73', active: true },
        { primary_name: '12:34:56:78:90:ab', active: true },
        { primary_name: 'session-fictive', active: true },
        { primary_name: 'Portable absent', active: false },
      ],
      'system/': { uptime_val: 7200 },
      'rrd/': { data: [
        { time: maintenant - 4000, rate_down: 555 },
        { time: maintenant - 120, rate_down: 2400, rate_up: 0, id: 'point-fictif' },
        { time: maintenant - 60, rate_down: -1, rate_up: 60 },
      ] },
    }[chemin]);
  };
  const sources = creerSourcesPrivees({ env: { FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'app-token-fictif' }, appelerHttp: appeler });
  const service = await sources.lire('service', 'freebox');
  const valeurs = new Map(service.valeurs.map(({ libelle, valeur }) => [libelle, valeur]));
  assert.equal(valeurs.get('Depuis'), 7200);
  assert.equal(valeurs.get('Appareils'), 5);
  assert.deepEqual(valeurs.get('Appareils actifs'), [{ nom: 'Tablette', descendant: 0, montant: 512 }, { nom: 'Imprimante' }]);
  assert.deepEqual(valeurs.get('Historique des débits'), [
    { date: (maintenant - 120) * 1000, valeurs: [2400, 0] },
    { date: (maintenant - 60) * 1000, valeurs: [null, 60] },
  ]);
  assert.doesNotMatch(JSON.stringify(service), /203\.0\.113|12:34:56|ligne-fictive|hote-fictif|session-fictive|point-fictif|Portable absent/);
});

test('les compléments Freebox séparent le résumé des détails privés et signalent les droits refusés', async () => {
  let refus = 0;
  const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'jeton-fictif' }, async (url, options) => {
    assert.equal(url.origin, adresse);
    assert.equal(options.redirect, 'manual');
    const chemin = url.pathname.slice('/api/v8/'.length);
    if (chemin !== 'login/session/') assert.equal(options.method, 'GET');
    if (chemin === 'home/nodes') {
      refus++;
      return Response.json({ success: false, error_code: 'insufficient_rights' }, { status: 403 });
    }
    return repond({
      'login/': { challenge: 'essai' }, 'login/session/': { session_token: 'session-fictive' },
      'connection/ftth/': { sfp_present: true, sfp_has_signal: false, sfp_pwr_rx: -1580, sfp_serial: 'ligne-fictive' },
      'system/': { firmware_version: '4.9.1', update_available: true, uptime_val: 7200 },
      'wifi/ap/': [{ id: 0, config: { band: '5g' } }, { id: '../system' }],
      'wifi/ap/0/stations/': [{ hostname: 'Tablette', signal: -48, rx_rate: 25, tx_rate: 100 }],
      'switch/status/': [{ id: 1, link: 'up', speed: '1000' }, { id: 3, link: 'down' }],
      'call/log/': [{ name: 'Contact Alice', number: '0612345678', type: 'missed', new: true, datetime: 1750000000 }],
      'player': [{ id: 0 }], 'player/0/api/v6/status/': { power_state: 'standby', volume: 0 },
      'dhcp/config/': { enabled: true, ip_range_start: '192.168.99.10', ip_range_end: '192.168.99.40' },
      'dhcp/static_lease/': [], 'dhcp/dynamic_lease/': [{ ip: '192.168.99.10', lease_remaining: 20 }],
      'fw/redir/': [{ enabled: true, ip_proto: 'tcp', wan_port_start: 443, lan_ip: '192.168.99.10', lan_port: 443 }],
    }[chemin]);
  });
  const [resume, details, alertes] = await Promise.all([lecteur.lire('resume'), lecteur.lire('details'), lecteur.lire('alertes')]);
  assert.deepEqual(resume.fibre, { signal: false, rx: -15.8 });
  assert.equal(resume.bornes[0].stations[0].descendant, 100);
  assert.equal(resume.ports[0].vitesse, 1000);
  assert.equal(resume.appels[0].numero, '•••• 78');
  assert.equal(resume.appels[0].nom, 'C. A.');
  assert.equal(resume.players[0].etat, 'Veille');
  assert.equal(resume.systeme.firmware, '4.9.1');
  assert.doesNotMatch(JSON.stringify(resume), /192\.168|Contact Alice|0612345678|ligne-fictive|jeton-fictif|session-fictive/);
  assert.equal(details.appels[0].numero, '0612345678');
  assert.equal(details.redirections[0].destination, '192.168.99.10');
  assert.deepEqual(details.droits, ['home']);
  assert.deepEqual((await lecteur.lire('details')).droits, ['home']);
  assert.equal(refus, 1);
  assert.deepEqual(alertes, { horsLigne: false, fibreCoupee: true, miseAJour: true });
});

test('les relevés Ethernet natifs se limitent aux prises RJ45 du modèle connu', async () => {
  for (const [version, attendus] of [
    [{ device_type: 'FreeboxServer7,1' }, [1, 2, 3, 4]],
    [{ box_model_name: 'Freebox v8' }, [1, 2, 3]],
    [{ device_type: 'FreeboxServer9,1' }, [1, 2, 3, 4]],
    [{}, [1, 2, 3, 4, 5]],
  ]) {
    const statistiques = [];
    let lecturesVersion = 0;
    const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'jeton-fictif' }, async (url, options) => {
      if (url.pathname === '/api_version') {
        assert.equal(url.origin, adresse);
        assert.equal(options.redirect, 'manual');
        assert.equal(options.headers?.['X-Fbx-App-Auth'], undefined);
        lecturesVersion++;
        return Response.json(version);
      }
      const chemin = url.pathname.slice('/api/v8/'.length);
      if (chemin.endsWith('/stats')) {
        statistiques.push(Number(chemin.split('/')[2]));
        return repond({ rx_bytes: 128 });
      }
      return repond({
        'login/': { challenge: 'essai' },
        'login/session/': { session_token: 'session-fictive' },
        'lan/browser/pub/': [],
        'switch/status/': [5, 0, '4', 2, 1, 3, 3].map(id => ({
          id, link: id === 3 ? 'down' : 'up', speed: '1000',
        })),
      }[chemin]);
    });
    const [resume, topologie] = await Promise.all([lecteur.lire('resume'), lecteur.lireTopologie()]);
    assert.deepEqual(resume.ports.map(p => p.numero), attendus);
    assert.deepEqual(topologie.portsBox.map(p => p.id), attendus);
    assert.deepEqual(statistiques, attendus.filter(id => id !== 3));
    assert.deepEqual(resume.ports.find(p => p.numero === 3), { numero: 3, lien: false });
    assert.equal(lecturesVersion, 1);
  }
});

test('le Switch lit le port choisi et un historique borné pour la période demandée', async () => {
  const chemins = [];
  const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'jeton-fictif' }, async (url, options) => {
    chemins.push(url.pathname);
    if (url.pathname === '/api_version') return Response.json({ device_type: 'FreeboxServer7,1' });
    const chemin = url.pathname.slice('/api/v8/'.length);
    if (chemin === 'login/') return repond({ challenge: 'essai' });
    if (chemin === 'login/session/') return repond({ session_token: 'session-fictive' });
    assert.equal(options.method, 'GET');
    if (chemin === 'switch/status/') return repond([{ id: 5, name: 'Freeplug', link: 'up' }, { id: 2, link: 'down' }, { id: 1, link: 'up', speed: 1000 }]);
    if (chemin === 'switch/port/2/stats') return repond({ rx_bytes_rate: 0, tx_bytes: 420, tx_late: 1, rx_fcs_packets: 0, non_documente: 25 });
    assert.equal(chemin, 'rrd/');
    assert.equal(url.searchParams.get('db'), 'switch');
    const fin = Number(url.searchParams.get('date_end'));
    assert.equal(fin - Number(url.searchParams.get('date_start')), 86_400);
    return repond({ data: [{ time: fin - 600, rx_1: 99, rx_2: 40, tx_2: 15 },
      { time: fin - 300, tx_2: 0 }, { time: fin + 1, rx_2: 200 }] });
  });
  const d = await lecteur.lire('switch-app', { periode: 'jour', port: 2 });
  assert.deepEqual(d.ports.map(p => p.numero), [1, 2]);
  assert.equal(d.port, 2);
  assert.deepEqual(d.points.map(p => p.valeurs), [[40, 15], [null, 0]]);
  assert.ok(d.groupes.flatMap(g => g.mesures).some(m => m.libelle === 'Erreurs FCS' && m.valeur === 0));
  assert.doesNotMatch(JSON.stringify(d), /Freeplug|non_documente|session-fictive/);
  const exclu = await lecteur.lire('switch-app', { periode: 'jour', port: 5 });
  assert.equal(exclu.port, undefined);
  assert.ok(!chemins.some(p => p.endsWith('/switch/port/5/stats')));
});

test('le Wi-Fi détaille chaque radio et lit l’occupation de son canal actif', async () => {
  const cartes = [{ id: 0, bande: '2d4g', canal: 6 }, { id: 1, bande: '5g', canal: 36 }, { id: 2, bande: '5g', canal: 104 }];
  const requetes = [];
  const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'jeton-fictif' }, async (url, options) => {
    const chemin = url.pathname.slice('/api/v8/'.length);
    requetes.push(chemin);
    if (chemin === 'login/') return repond({ challenge: 'essai' });
    if (chemin === 'login/session/') return repond({ session_token: 'session-fictive' });
    assert.equal(options.method, 'GET');
    if (chemin === 'wifi/ap/') return repond(cartes.map(({ id, bande, canal }) => ({
      id, config: { band: bande }, status: { state: 'active', primary_channel: canal, secondary_channel: id ? canal + 4 : 0, channel_width: id ? '80' : '20' },
    })));
    const m = /^wifi\/ap\/(\d)\/(stations|channel_usage)\/$/.exec(chemin);
    if (!m) return new Response(null, { status: 404 });
    const { id, bande, canal } = cartes[Number(m[1])];
    if (m[2] === 'channel_usage') return repond([
      { band: bande, channel: canal + 4, rx_busy_percent: 66 },
      { band: bande, channel: canal, rx_busy_percent: id * 20 },
    ]);
    return repond([{ hostname: 'Terminal de test', signal: -52, conn_duration: 3700, inactive: 0,
      flags: { authorized: true, vht: true }, last_rx: { bitrate: 1200 }, last_tx: { bitrate: -1 },
      tx_rate: 35, rx_rate: 160, rx_bytes: 4200, tx_bytes: 8400, secret: 'à exclure' }]);
  });
  const resume = await lecteur.lire('resume');
  assert.equal(resume.bornes.length, 3);
  assert.ok(requetes.every(chemin => !chemin.endsWith('/channel_usage/')));

  const wifi = await lecteur.lire('wifi-app');
  assert.deepEqual(wifi.cartes.map(({ numero, bande, canal, secondaire, largeur, occupation, total }) =>
    [numero, bande, canal, secondaire, largeur, occupation, total]),
  [[0, '2,4', 6, 0, 20, 0, 1], [1, '5', 36, 40, 80, 20, 1], [2, '5', 104, 108, 80, 40, 1]]);
  assert.deepEqual(wifi.cartes[0].stations[0], { nom: 'Terminal de test', signal: -52, descendant: 35, montant: 160,
    authentifie: true, duree: 3700, inactif: 0, lienRecu: 120, octetsRecus: 4200, octetsEmis: 8400, compatibilite: '802.11ac' });
  assert.doesNotMatch(JSON.stringify(wifi), /à exclure|session-fictive|jeton-fictif/);
});

test('une session refusée ou des champs absents ne valent pas une panne de fibre', async () => {
  const env = { FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'jeton-fictif' };
  const horsLigne = creerLecteurFreeboxNatif(env, async () => { throw new TypeError('fetch failed'); });
  assert.deepEqual(await horsLigne.lire('alertes'), { horsLigne: true });
  const refus = creerLecteurFreeboxNatif(env, async (url) => url.pathname.endsWith('/login/')
    ? repond({ challenge: 'essai' }) : Response.json({ success: false, error_code: 'invalid_token' }, { status: 403 }));
  assert.deepEqual(await refus.lire('alertes'), { horsLigne: null });
  const partiel = creerLecteurFreeboxNatif(env, async (url) => repond({
    '/api/v8/login/': { challenge: 'essai' }, '/api/v8/login/session/': { session_token: 'session-fictive' },
    '/api/v8/system/': {}, '/api/v8/connection/ftth/': { sfp_present: false },
  }[url.pathname]));
  assert.deepEqual(await partiel.lire('alertes'), { horsLigne: false });
  assert.deepEqual(await partiel.lire('resume'), {});
});

test('la maison connectée respecte le droit de session et projette uniquement les relevés prévus', async () => {
  for (const home of [false, true]) {
    const requetes = [];
    const lecteur = creerLecteurFreeboxNatif({ FREEBOX_URL: adresse, FREEBOX_APP_TOKEN: 'jeton-fictif' }, async (url) => {
      const chemin = url.pathname.slice('/api/v8/'.length);
      requetes.push(chemin);
      return repond({
        'login/': { challenge: 'essai' },
        'login/session/': { session_token: 'session-fictive', permissions: { home } },
        'home/secmod': { state: 'alarm1_armed', pin: 1234 },
        'home/nodes': [{ label: 'Entrée', category: 'dws', show_endpoints: [
          { name: 'opening', ep_type: 'signal', value: false },
          { name: 'pin', ep_type: 'signal', value: 1234 },
        ] }],
      }[chemin]);
    });
    const donnees = await lecteur.lire('details');
    assert.equal(requetes.some((p) => p.startsWith('home/')), home);
    assert.deepEqual(donnees.droits, home ? [] : ['home']);
    assert.deepEqual(donnees.maison, home ? { alarme: 'Armée (principale)',
      capteurs: [{ nom: 'Entrée', mesures: [{ libelle: 'Ouverture', valeur: false }] }] } : {});
  }
});
