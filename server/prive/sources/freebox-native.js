import { creerTransportPrive } from './destinations.js';
import { createHmac } from 'node:crypto';
import { texteAppareil } from './appareils-riches.js';
import {
  appelsFreebox, bandeFreebox, champsFreebox, compteursSwitch, dhcpFreebox, dmzFreebox, fibreFreebox, historiqueSwitch, idFreebox, listeFreebox,
  maisonFreebox, playerFreebox, portsFreebox, radioFreebox, redirectionsFreebox, relevesPortsFreebox, stationFreebox, systemeFreebox, upnpFreebox,
} from './freebox-complements.js';
import { adresseNative, lireJsonNatif } from './natif-http.js';

const APP = 'org.iportail.app';
const RECOLTES = Object.freeze({
  connexion: 'connection/', systeme: 'system/', hotes: 'lan/browser/pub/', disques: 'storage/disk/', appels: 'call/log/', wifi: 'wifi/config/',
});
const ETATS = { up: 'En ligne', down: 'Hors ligne', going_up: 'Connexion', going_down: 'Déconnexion' };
const PERIODES_SWITCH = { heure: 3600, jour: 86_400, semaine: 604_800, mois: 2_592_000 };
// Le switch peut exposer des interfaces au-delà des prises RJ45 numérotées.
const MODELES = {
  7: { nom: 'Freebox Delta', dernierPort: 4 },
  8: { nom: 'Freebox Pop', dernierPort: 3 },
  9: { nom: 'Freebox Ultra', dernierPort: 4 },
};

function modeleFreebox(version) {
  const numero = /^FreeboxServer([789]),/.exec(version?.device_type ?? '')?.[1]
    ?? /^Freebox v([789])\b/.exec(version?.box_model_name ?? '')?.[1];
  return MODELES[numero] ?? { nom: version?.box_model_name };
}

function api(adresse, appeler) {
  const base = adresseNative(adresse);
  let version, reessai = 0;
  function lireVersion() {
    if (Date.now() < reessai) return Promise.resolve(null);
    version ??= lireJsonNatif(new URL('/api_version', base), {}, { appeler }).catch(() => {
      reessai = Date.now() + 60_000;
      version = null;
      return null;
    });
    return version;
  }
  async function preparer() {
    const annonce = await lireVersion();
    const majeure = typeof annonce?.api_version === 'string' && /^([1-9]\d{0,2})\.\d{1,3}$/.exec(annonce.api_version)?.[1];
    // L’annonce peut changer le chemin, mais jamais l’origine configurée ni le transport.
    const racine = typeof annonce?.api_base_url === 'string' && /^\/(?:[A-Za-z0-9_-]{1,32}\/){1,4}$/.test(annonce.api_base_url)
      ? annonce.api_base_url : '/api/';
    // Garder le chemin historique si la box ne fournit pas de version exploitable.
    const prefixe = majeure ? `${racine}v${majeure}/` : '/api/v8/';
    return (chemin, corps, session) => requete(prefixe, chemin, corps, session);
  }
  async function requete(prefixe, chemin, corps, session) {
    const headers = { Accept: 'application/json', ...(session ? { 'X-Fbx-App-Auth': session } : {}) };
    if (corps) headers['Content-Type'] = 'application/json';
    const json = await lireJsonNatif(new URL(prefixe + chemin, base), {
      method: corps ? 'POST' : 'GET', headers, ...(corps ? { body: JSON.stringify(corps) } : {}),
    }, { appeler, statutsAvecCorps: [401, 403] });
    if (json?.success === true && json.result == null && chemin === 'storage/disk/') return [];
    // Freebox OS peut omettre le résultat pour une interface LAN sans équipement.
    if (json?.success === true && json.result == null && /^lan\/browser\/[a-z0-9_-]{1,32}\/$/i.test(chemin)) return [];
    if (json?.success !== true || json.result == null) {
      throw Object.assign(new Error('Freebox indisponible'), {
        reponseRecue: true,
        droitRefuse: json?.error_code === 'insufficient_rights',
        expire: json?.error_code === 'auth_required',
        sessionRefusee: chemin === 'login/session/' && ['auth_required', 'invalid_token', 'pending_token',
          'insufficient_rights', 'invalid_password', 'denied_from_external_ip', 'apps_denied'].includes(json?.error_code),
      });
    }
    return json.result;
  }
  return { lireVersion, preparer };
}

export function creerAutorisationFreebox(env, coffre, appeler, horloge = Date.now) {
  let attente, enCours;
  const avancer = async () => {
    if (!coffre || !env.FREEBOX_URL) throw Object.assign(new Error('Adresse Freebox absente'), { statut: 400 });
    if (attente && (attente.fin < horloge() || attente.adresse !== env.FREEBOX_URL)) attente = null;
    if (!attente) {
      const adresse = env.FREEBOX_URL;
      const requete = await api(adresse, appeler ?? creerTransportPrive(adresse)).preparer();
      if (adresse !== env.FREEBOX_URL) return { etat: 'refuse' };
      const r = await requete('login/authorize/', {
        app_id: identifiantApp(env), app_name: 'Iportail', app_version: '1.0', device_name: 'Portail',
      });
      if (!Number.isSafeInteger(r.track_id) || r.track_id < 0 || !jetonValide(r.app_token)) throw new Error('Autorisation invalide');
      attente = { id: r.track_id, jeton: r.app_token, adresse, requete, fin: horloge() + 120_000 };
      return { etat: 'attente' };
    }
    const r = await attente.requete('login/authorize/' + attente.id);
    if (r.status === 'pending') return { etat: 'attente' };
    const accord = attente;
    attente = null;
    if (r.status !== 'granted' || accord.adresse !== env.FREEBOX_URL) return { etat: 'refuse' };
    coffre.ecrire('FREEBOX_APP_TOKEN', accord.jeton);
    return { etat: 'accorde' };
  };
  return () => {
    enCours ??= avancer().finally(() => { enCours = null; });
    return enCours;
  };
}

// Identifiant d'application : par défaut celui du portail ; réglable pour réutiliser un jeton déjà accordé à une autre application (en développement).
const identifiantApp = (env) => /^[A-Za-z0-9._-]{1,64}$/.test(env.FREEBOX_APP_ID ?? '') ? env.FREEBOX_APP_ID : APP;
const jetonValide = (v) => typeof v === 'string' && /^[\x21-\x7e]{1,512}$/.test(v);
const nombre = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;

export function temperatureFreebox(systeme) {
  const capteurs = Array.isArray(systeme?.sensors) ? systeme.sensors : [];
  const processeurs = capteurs.filter((s) => /cpu|processeur/i.test(s?.id + ' ' + s?.name));
  const valeurs = processeurs.map((s) => nombre(s.value)).filter((v) => v !== null && v <= 150);
  return valeurs.length ? Math.max(...valeurs) : null;
}

export function creerLecteurFreeboxNatif(env, appeler) {
  if (!env.FREEBOX_URL || !jetonValide(env.FREEBOX_APP_TOKEN)) return null;
  const base = adresseNative(env.FREEBOX_URL);
  const transport = appeler ?? creerTransportPrive(base);
  const { lireVersion, preparer } = api(base, transport);
  const appToken = env.FREEBOX_APP_TOKEN;
  let session, permissions, datePermissions;
  const refus = new Map(), lectures = new Map(), occupations = new Map();
  const droitDe = (chemin) => chemin.startsWith('home/') ? 'home'
    : (chemin === 'player' || chemin.startsWith('player/')) ? 'player' : chemin === 'call/log/' ? 'calls' : 'settings';
  const texte = (v, jeton, sensibles = [], masquer = true) => {
    const nom = texteAppareil(v, [jeton, appToken, ...sensibles]);
    return nom && !/(?:[\da-f]{2}[:-]){5}[\da-f]{2}/i.test(nom)
      && (!masquer || !/\d(?:[ .()-]*\d){5}/.test(nom)) ? nom : null;
  };
  const ouvrir = () => (session ??= (async () => {
    const requete = await preparer();
    const { challenge } = await requete('login/');
    if (!jetonValide(challenge)) throw new Error('Session Freebox indisponible');
    const password = createHmac('sha1', appToken).update(challenge).digest('hex');
    const r = await requete('login/session/', { app_id: identifiantApp(env), password });
    if (!jetonValide(r.session_token)) throw new Error('Session Freebox indisponible');
    permissions = r.permissions;
    datePermissions = Date.now();
    return { jeton: r.session_token, requete };
  })().catch((e) => { session = null; throw e; }));
  async function lireChemin(chemin, projeter = (resultat) => resultat) {
    const enCours = ouvrir();
    const charger = async ({ jeton, requete }) => projeter(await requete(chemin, undefined, jeton), jeton);
    try { return await charger(await enCours); }
    catch (e) {
      if (!e.expire) throw e;
      if (session === enCours) session = null;
      return charger(await ouvrir());
    }
  }
  function lire(cle, options) {
    if (cle === 'resume') return lireResume();
    if (cle === 'details') return lireDetails();
    if (cle === 'wifi-app') return lireWifiApp();
    if (cle === 'wifi-occupation') return lireOccupationWifi();
    if (cle === 'alertes') return lireAlertes();
    if (cle === 'switch-app') return lireSwitchApp(options);
    if (!Object.hasOwn(RECOLTES, cle)) return Promise.reject(new Error('Mesure Freebox inconnue'));
    return lireChemin(RECOLTES[cle], (r, jeton) => {
      if (cle === 'appels') {
        if (!Array.isArray(r) || !r.every((a) => typeof a?.type === 'string'
          && (a.type !== 'missed' || typeof a.new === 'boolean'))) return null;
        return r.filter((a) => a.type === 'missed' && a.new).length;
      }
      if (cle === 'wifi') return typeof r?.enabled === 'boolean' ? r.enabled : null;
      if (cle !== 'systeme') return r;
      const projeterCapteurs = (capteurs) => Array.isArray(capteurs) ? capteurs.slice(0, 24).map((c) => ({
        id: texteAppareil(c?.id, [jeton, appToken]), name: texteAppareil(c?.name, [jeton, appToken]),
        value: nombre(c?.value ?? c?.speed),
      })) : [];
      const sensors = projeterCapteurs(r?.sensors);
      for (const [id, name] of [['temp_cpum', 'CP maître'], ['temp_cpub', 'Boîtier'], ['temp_sw', 'Commutateur']]) {
        const value = nombre(r?.[id]);
        if (value !== null && !sensors.some((s) => s.id === id && s.value !== null)) sensors.push({ id, name, value });
      }
      const fans = projeterCapteurs(r?.fans);
      if (!fans.some((f) => f.value !== null) && nombre(r?.fan_rpm) !== null) fans.push({ value: r.fan_rpm });
      return { ...systemeFreebox(r), uptime_val: nombre(r?.uptime_val), uptime: nombre(r?.uptime), sensors, fans };
    });
  }

  // Les appels simultanés se partagent un relevé. Un refus expire pour permettre la prise en compte d'un droit accordé.
  function optionnel(chemin, stockage = lectures) {
    const maintenant = Date.now();
    for (const [cle, entree] of stockage) if (entree.fin <= maintenant) stockage.delete(cle);
    for (const [cle, fin] of refus) if (fin <= maintenant) refus.delete(cle);
    const cache = stockage.get(chemin);
    if (cache) return cache.promesse;
    const entree = { fin: Infinity };
    entree.promesse = lireChemin(chemin, (r, jeton) => ({ r, jeton })).then((v) => {
      refus.delete(chemin);
      const releve = Date.now();
      entree.fin = releve + 10_000;
      return { ...v, releve };
    }).catch((e) => {
      if (stockage === lectures && e.droitRefuse && !e.sessionRefusee) refus.set(chemin, Date.now() + 60_000);
      if (refus.size > 64) refus.delete(refus.keys().next().value);
      const occupationIndisponible = stockage === occupations && [403, 404].includes(e.statutHttp);
      entree.fin = Date.now() + (e.droitRefuse || occupationIndisponible ? 60_000 : 10_000);
      return { horsLigne: !e.reponseRecue && !e.statutHttp };
    });
    if (stockage.size < 64) stockage.set(chemin, entree);
    return entree.promesse;
  }

  async function lireCartesWifi() {
    const { r } = await optionnel('wifi/ap/');
    const cartes = new Map(listeFreebox(r, 4).filter(ap => idFreebox(ap.id)).map(ap => [ap.id, ap]));
    return [...cartes.values()];
  }

  async function lireBornes() {
    const cartes = await lireCartesWifi();
    return Promise.all(cartes.map(async (ap) => ({
      id: ap.id, bande: ap.config?.band ?? ap.band, statut: ap.status, ht: ap.config?.ht,
      ...await optionnel('wifi/ap/' + ap.id + '/stations/'),
    })));
  }

  const occupationCarte = (id, statut) => statut?.state === 'active'
    ? optionnel('wifi/ap/' + id + '/channel_usage/', occupations) : {};

  async function lireOccupationWifi() {
    const cartes = await lireCartesWifi();
    const releves = await Promise.all(cartes.map(async ap => {
      const bande = bandeFreebox(ap.config?.band ?? ap.band);
      const { r, releve } = await occupationCarte(ap.id, ap.status);
      const { canal, bruit, occupation } = radioFreebox(ap.status, bande, r);
      return occupation != null || bruit != null ? champsFreebox({ numero: ap.id, bande, canal, bruit, occupation, releve }) : null;
    }));
    return { cartes: releves.filter(Boolean) };
  }

  async function lireWifiApp() {
    const bornes = await lireBornes();
    const cartes = await Promise.all(bornes.map(async ({ id, bande, statut, ht, r, jeton }) => {
      const { r: canaux } = await occupationCarte(id, statut);
      const bandeRadio = bandeFreebox(bande);
      return champsFreebox({
        numero: id, bande: bandeRadio, ...radioFreebox(statut, bandeRadio, canaux, ht),
        total: Array.isArray(r) ? r.length : null,
        stations: Array.isArray(r) ? listeFreebox(r, 40).map(s =>
          stationFreebox(s, v => texte(v, jeton, [s.mac, s.bssid]), true)) : null,
      });
    }));
    return { cartes };
  }

  async function lirePlayers() {
    const { r } = await optionnel('player');
    return (await Promise.all(listeFreebox(r, 4).filter((p) => idFreebox(p.id)).map(async (p) => {
      if (p.api_available === false) return null;
      const annonce = typeof p.api_version === 'string' ? p.api_version : '';
      const version = /^([6-9])(?:\.\d{1,3}){0,2}$/.exec(annonce)?.[1] ?? '6';
      const { r: statut, jeton } = await optionnel('player/' + p.id + '/api/v' + version + '/status/');
      const player = playerFreebox(statut, (v) => texte(v, jeton));
      return Object.keys(player).length ? { numero: p.id, ...player } : null;
    }))).filter(Boolean);
  }

  async function lireResume() {
    const [fibre, systeme, bornes, switchBox, journal, players, versionBox] = await Promise.all([
      optionnel('connection/ftth/'), optionnel('system/'), lireBornes(), optionnel('switch/status/'),
      optionnel('call/log/'), lirePlayers(), lireVersion(),
    ]);
    const ports = portsFreebox(switchBox.r, modeleFreebox(versionBox).dernierPort);
    const radios = bornes.flatMap(({ id, bande, r, jeton }) => {
      const valeur = bandeFreebox(bande);
      if (!valeur) return [];
      const associes = Array.isArray(r) ? r.filter((s) => s && typeof s === 'object' && s.flags?.authorized !== false) : null;
      const stations = associes?.slice(0, 40).map((s) => stationFreebox(s, (v) => texte(v, jeton, [s.mac])));
      return [champsFreebox({ numero: id, bande: valeur, total: associes?.length, stations })];
    });
    const appels = appelsFreebox(journal.r, (v) => texte(v, journal.jeton, [], false));
    // Le modèle vient de la version annoncée par la box : la lecture système ne le porte pas.
    const identiteSysteme = champsFreebox({ ...systemeFreebox(systeme.r), modele: texteAppareil(modeleFreebox(versionBox).nom, [appToken]) });
    return champsFreebox({
      fibre: fibreFreebox(fibre.r), ports: ports.length ? ports : null, bornes: radios.length ? radios : null,
      appels: appels.length ? appels : null, players: players.length ? players : null,
      systeme: Object.keys(identiteSysteme).length ? identiteSysteme : null,
    });
  }

  async function lireMaison() {
    if (permissions?.home === false && Date.now() - datePermissions >= 60_000) {
      permissions = null;
      session = null;
    }
    await ouvrir().catch(() => null);
    if (permissions?.home === false) return {};
    const [noeuds, alarme] = await Promise.all([optionnel('home/nodes'), optionnel('home/secmod')]);
    return maisonFreebox(noeuds.r, alarme.r, (v) => texte(v, noeuds.jeton ?? alarme.jeton));
  }

  async function lireDetails() {
    const [journal, config, statiques, dynamiques, redirections, maison, resume, dmz, igd, redirectionsIgd] = await Promise.all([
      optionnel('call/log/'), optionnel('dhcp/config/'), optionnel('dhcp/static_lease/'), optionnel('dhcp/dynamic_lease/'),
      optionnel('fw/redir/'), lireMaison(), lireResume(),
      optionnel('fw/dmz/'), optionnel('upnpigd/config/'), optionnel('upnpigd/redir/'),
    ]);
    const droits = new Set();
    for (const [chemin, fin] of refus) {
      if (fin <= Date.now()) refus.delete(chemin);
      else droits.add(droitDe(chemin));
    }
    if (permissions?.home === false) droits.add('home');
    return {
      ...champsFreebox({ fibre: resume.fibre, systeme: resume.systeme }), droits: [...droits].sort(),
      appels: appelsFreebox(journal.r, (v) => texte(v, journal.jeton, [], false), true),
      dhcp: dhcpFreebox(config.r, statiques.r, dynamiques.r, (v, mac) => texte(v, dynamiques.jeton, [statiques.jeton, mac])),
      redirections: redirectionsFreebox(redirections.r, v => texte(v, redirections.jeton)), maison,
      dmz: dmzFreebox(dmz.r) ?? undefined, upnp: upnpFreebox(igd.r, redirectionsIgd.r, v => texte(v, redirectionsIgd.jeton)) ?? undefined,
    };
  }

  async function lireAlertes() {
    try { await ouvrir(); }
    catch (e) { return { horsLigne: e.statutHttp || e.sessionRefusee || e.droitRefuse || e.expire ? null : true }; }
    const [systeme, optique] = await Promise.all([optionnel('system/'), optionnel('connection/ftth/')]);
    if (systeme.horsLigne && optique.horsLigne) return { horsLigne: true };
    const fibre = fibreFreebox(optique.r);
    return champsFreebox({ horsLigne: false, fibreCoupee: typeof fibre?.signal === 'boolean' ? !fibre.signal : null,
      miseAJour: systemeFreebox(systeme.r).miseAJour });
  }

  async function lireHotes() {
    const interfaces = await lireChemin('lan/browser/interfaces/').catch(() => null);
    const noms = [...new Set((Array.isArray(interfaces) ? interfaces : [])
      .map((i) => i?.name).filter((nom) => typeof nom === 'string' && /^[a-z0-9_-]{1,32}$/i.test(nom)))].slice(0, 8);
    if (!noms.length) return lire('hotes'); // Anciens micrologiciels : l’interface publique de la box.
    const listes = await Promise.all(noms.map((nom) => lireChemin('lan/browser/' + nom + '/')));
    const uniques = new Map();
    for (const liste of listes) {
      if (!Array.isArray(liste)) throw new Error('Réseau Freebox indisponible');
      for (const hote of liste.slice(0, 160)) {
        if (!hote || typeof hote !== 'object') continue;
        const id = [hote.l2ident].flat().map((i) => i?.id)
          .find((v) => typeof v === 'string' && /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(v))?.toLowerCase();
        const cle = id ?? Symbol();
        const connu = uniques.get(cle);
        // Un hôte présent sur plusieurs interfaces garde le relevé actif ou le plus récent.
        if (!connu || hote.active === true && connu.active !== true
          || hote.active === connu.active && (nombre(hote.last_activity) ?? 0) > (nombre(connu.last_activity) ?? 0)) {
          uniques.set(cle, hote);
        }
      }
    }
    return [...uniques.values()];
  }

  async function lireTopologie() {
    const lireOuOmettre = (chemin) => lireChemin(chemin).catch(() => null);
    const [hotes, connexion, ports, radios, versionBox, lan] = await Promise.all([
      lireHotes(), lireOuOmettre('connection/'), optionnel('switch/status/').then(({ r }) => r), lireBornes(),
      lireVersion(), lireOuOmettre('lan/config/'),
    ]);
    const modele = modeleFreebox(versionBox);
    const [portsBox, stations, connexionSession] = await Promise.all([
      Promise.all(relevesPortsFreebox(ports, modele.dernierPort).map(async (p) => {
        if (p.link !== 'up' && p.link !== true) return p;
        const stats = await lireOuOmettre('switch/port/' + p.id + '/stats');
        return { ...p, rx_bytes: stats?.rx_good_bytes ?? stats?.rx_bytes, tx_bytes: stats?.tx_bytes,
          rx_bytes_rate: stats?.rx_bytes_rate, tx_bytes_rate: stats?.tx_bytes_rate };
      })),
      radios.map(({ r, bande }) => listeFreebox(r, 40).map((s) => ({ ...s, bande }))),
      session?.catch(() => null),
    ]);
    return { hotes, connexion, portsBox, bandesWifi: radios.map(({ bande }) => bandeFreebox(bande)).filter(Boolean), stations: stations.flat(), sensibles: [appToken, connexionSession?.jeton, connexion?.ipv4, connexion?.ipv6],
      box: { nom: modele.nom, ip: lan?.ip ?? base.hostname.replace(/^\[|\]$/g, ''), url: base.origin } };
  }

  function lireDebits(fin) {
    const query = new URLSearchParams({ db: 'net', date_start: String(fin - 3600), date_end: String(fin) });
    return lireChemin('rrd/?' + query, (r) => {
      const points = new Map();
      for (const p of Array.isArray(r?.data) ? r.data : []) {
        if (!Number.isSafeInteger(p?.time) || p.time < fin - 3600 || p.time > fin) continue;
        points.set(p.time, { date: p.time * 1000, valeurs: [nombre(p.rate_down), nombre(p.rate_up)] });
      }
      return [...points.values()].sort((a, b) => a.date - b.date).slice(-360);
    });
  }

  async function lireSwitchApp({ periode = 'heure', port } = {}) {
    if (!Object.hasOwn(PERIODES_SWITCH, periode)) return { ports: [] };
    const [{ r }, versionBox] = await Promise.all([optionnel('switch/status/'), lireVersion()]);
    const ports = portsFreebox(r, modeleFreebox(versionBox).dernierPort);
    const selection = port == null ? ports[0] : ports.find(p => p.numero === port);
    if (!selection) return { ports };

    const fin = Math.floor(Date.now() / 60_000) * 60;
    const debut = fin - PERIODES_SWITCH[periode];
    const query = new URLSearchParams({ db: 'switch', date_start: String(debut), date_end: String(fin) });
    const [{ r: compteurs }, { r: historique }] = await Promise.all([
      optionnel('switch/port/' + selection.numero + '/stats'), optionnel('rrd/?' + query),
    ]);
    return { ports, port: selection.numero, debut, fin,
      groupes: compteursSwitch(compteurs), points: historiqueSwitch(historique, selection.numero, debut, fin) };
  }

  return {
    async verifierAcces() { await lireChemin('system/'); return { ok: true }; },
    lire, lireHotes, lireTopologie,
    async valeurs() {
      const lireOuOmettre = (cle) => lire(cle).catch(() => null);
      const [connexion, systeme, wifi, stockage, appels, hotes, historique] = await Promise.all([
        ...['connexion', 'systeme', 'wifi', 'disques', 'appels'].map(lireOuOmettre),
        lireHotes().catch(() => null), lireDebits(Math.floor(Date.now() / 1000)).catch(() => null),
      ]);
      if ([connexion, hotes, systeme, wifi, stockage, appels].every((v) => v === null)) throw new Error('Freebox indisponible');

      const disques = Array.isArray(stockage) ? stockage.slice(0, 8) : [];
      const partitions = disques.flatMap((d) => Array.isArray(d?.partitions) ? d.partitions.slice(0, 12) : [])
        .filter((p) => nombre(p?.total_bytes) > 0 && nombre(p?.free_bytes) !== null && p.free_bytes <= p.total_bytes);
      const total = partitions.reduce((s, p) => s + p.total_bytes, 0);
      const libre = partitions.reduce((s, p) => s + p.free_bytes, 0);
      const temperatures = [...(systeme?.sensors ?? []).filter((s) => /hdd|disk|disque/i.test(s.id + ' ' + s.name)).map((s) => s.value),
        ...disques.map((d) => nombre(d?.temperature))].filter((v) => Number.isFinite(v) && v <= 150);
      const actifs = Array.isArray(hotes) ? hotes.filter((h) => h?.active === true) : null;
      const jeton = (await session?.catch(() => null))?.jeton;
      const appareils = actifs?.slice(0, 160).flatMap((h) => {
        const nom = texteAppareil(h.primary_name, [jeton, appToken, h.id]);
        if (!nom || /(?:[\da-f]{2}[:-]){5}[\da-f]{2}/i.test(nom)) return [];
        const descendant = nombre(h.rate_down), montant = nombre(h.rate_up);
        return [{ nom, ...(descendant === null ? {} : { descendant }), ...(montant === null ? {} : { montant }) }];
      });
      return [['État', Object.hasOwn(ETATS, connexion?.state) ? ETATS[connexion.state] : 'Inconnu'],
        ['Appareils', actifs?.length ?? null],
        ['Débit ↓', nombre(connexion?.rate_down), 'o/s'], ['Débit ↑', nombre(connexion?.rate_up), 'o/s'],
        ['Processeur', temperatureFreebox(systeme), '°C'], ['Wi-Fi', wifi === true ? 'Allumé' : wifi === false ? 'Éteint' : null],
        ...(systeme?.fans ?? []).slice(0, 2).map((f, i) => [`Ventilo ${i + 1}`, f.value, 'tr/min']),
        ['Disque dur', temperatures.length ? Math.max(...temperatures) : null, '°C'],
        ['Libre', total > 0 ? Math.round(libre / total * 10_000) / 100 : null, '%'],
        ['Manqués', appels],
        ['Depuis', systeme?.uptime_val ?? systeme?.uptime ?? null, 's'],
        ['Appareils actifs', appareils?.length ? appareils : null],
        ['Historique des débits', historique?.some(({ valeurs }) => valeurs.some(Number.isFinite)) ? historique : null],
      ].filter(([, valeur]) => valeur !== null);
    },
  };
}
