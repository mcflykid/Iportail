// Projection privée, sans découverte active. Les associations s’appuient sur les tables des équipements.
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { adresseNative, lireJsonNatif } from './natif-http.js';
import { adresseSondeAppareil } from './appareils.js';
import { texteAppareil } from './appareils-riches.js';
import { creerTransportPrive } from './destinations.js';
import { lirePortsAgregation, relevesPortsFreebox } from './freebox-complements.js';

const MAC_LIBELLE = /(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}|\b[a-f0-9]{12}\b|\b(?:[a-f0-9]{4}\.){2}[a-f0-9]{4}\b/i;
const IDENTITE_NETGEAR = /netgear|gs308e/i;
export const idReseauValide = (v) => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
const mac = (v) => typeof v === 'string' && /^(?:[a-f0-9]{2}[:-]){5}[a-f0-9]{2}$/i.test(v)
  ? v.toLowerCase().replaceAll('-', ':') : null;
const liste = (v, max = 160) => Array.isArray(v) ? v.slice(0, max) : [];
const identifiants = (h) => (Array.isArray(h.l2ident) ? liste(h.l2ident, 8) : [h.l2ident])
  .map((x) => mac(x?.id)).filter(Boolean);
const nombre = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const entier = (v, max) => {
  if (typeof v === 'string' && /^\d{1,6}$/.test(v)) v = Number(v);
  return Number.isSafeInteger(v) && v >= 0 && v <= max ? v : null;
};
const vitesse = (v) => entier(v, 100_000);
const signal = (v) => typeof v === 'number' && v >= -130 && v < 0 ? v : null;
const port = (v) => entier(v, 9999);
const LIMITE_PORTS_SWITCH = 160;
const date = (v) => Number.isSafeInteger(v) && v > 0 && v < 4_102_444_800 ? v * 1000 : null;
const estBond = (i) => /^(?:ovs_)?bond\d{1,2}$/i.test(i?.identifiant ?? '');
const idAppareil = (identite) => createHash('sha256').update(identite).digest('hex').slice(0, 32);
export const nomReseau = (v, sensibles) => {
  const texte = texteAppareil(v, sensibles);
  return texte && !MAC_LIBELLE.test(v) ? texte : null;
};

function ipLocale(v) {
  if (typeof v !== 'string') return null;
  if (isIP(v) === 4 && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/.test(v)) return v;
  if (isIP(v) === 6 && /^(?:f[cd]|fe[89ab])/i.test(v)) return v.toLowerCase();
  return null;
}

function adresseFixe(v) {
  try {
    const url = new URL(v.includes('://') ? v : 'http://' + v);
    const hote = url.hostname.replace(/^\[|\]$/g, '');
    return { hote, ip: ipLocale(hote), url: ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      && (ipLocale(hote) || /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:local|lan|home\.arpa)$/i.test(hote)) ? url.origin + '/' : null };
  } catch { return {}; }
}

function profilNetgear(env, appareilSuivi, releve, sensibles) {
  const adresse = env.NETGEAR_URL;
  const sonde = typeof adresse === 'string' && adresseSondeAppareil(adresse.includes('://') ? adresse : 'http://' + adresse);
  const lienSonde = adresseFixe(sonde?.href);
  const lienSuivi = adresseFixe(appareilSuivi?.href);
  const cible = sonde ? lienSonde : lienSuivi.url ? lienSuivi : {};
  const ip = cible.ip ?? releve?.ip ?? null;
  const macSuivie = mac(env.NETGEAR_MAC) ?? releve?.mac ?? null;
  const nom = [env.NETGEAR_NOM, appareilSuivi?.label, releve?.nom].map(v => nomReseau(v, sensibles))
    .find(v => v && v.toLowerCase() !== 'commutateur');
  const modele = nomReseau(env.NETGEAR_MODELE, sensibles) ?? nomReseau(releve?.modele, sensibles);
  if (!sonde && !appareilSuivi && !releve?.ports?.length && !ip && !macSuivie && !nom && !modele) return null;
  return { id: 'netgear', type: 'switch', nom, modele, hote: cible.hote, ip, mac: macSuivie, url: cible.url ?? null,
    ipApplication: sonde && lienSuivi.url ? lienSuivi.ip : null, urlApplication: sonde ? lienSuivi.url ?? null : null };
}

export function profilsReseau(env, cameras, adressesLampes, { appareilSuivi, releveSwitch, sensibles } = {}) {
  const profils = [
    ['synology', 'Synology', 'nas', env.SYNOLOGY_URL, true],
    ['hue', 'Pont Philips Hue', 'domotique', env.HUE_URL, false],
    ['appletv', 'Apple TV', 'appletv', env.APPLETV_ADRESSE || env.APPLETV_HOTE, false],
    ['hp', 'HP DeskJet', 'imprimante', env.HP_DESKJET_URL, true],
    ['ipp', 'Imprimante', 'imprimante', env.IMPRIMANTE_URL, false],
    ...cameras.map((n) => ['camera-' + n, 'Caméra ' + n, 'camera', env['CAMERA_' + n.toUpperCase() + '_URL'] || env['CAMERA_' + n.toUpperCase() + '_RTSP'], false]),
    ...Object.values(adressesLampes ?? {}).slice(0, 32).map((ip) => ['lampe-' + ip, 'Lampe AiDot', 'lampe', ip, false]),
  ];
  const autres = profils.flatMap(([id, nom, type, adresse, web]) => {
    const { hote, ip, url } = adresseFixe(adresse);
    return ip || url ? [{ id, nom, type, hote, ip, url: web ? url : null }] : [];
  });
  const commutateur = profilNetgear(env, appareilSuivi, releveSwitch, sensibles);
  return commutateur ? [commutateur, ...autres] : autres;
}

function typeAppareil(nom, constructeur) {
  const types = [
    ['appletv', /apple[ _.-]?tv/], ['iphone', /iphone/], ['ipad', /ipad/], ['montre', /apple[ _.-]?watch/],
    ['mac', /mac[ _.-]?(?:mini|book|studio|pro)|imac/], ['console', /playstation|\bps[45]\b|xbox|nintendo/],
    ['imprimante', /deskjet|laserjet|epson|imprimante|anycubic|kobra/], ['nas', /synology|qnap|\bnas\b/],
    ['lampe', /lampe|ampoule|aidot|linkind/], ['camera', /caméra|camera|reolink/], ['domotique', /philips[ _.-]?hue|\bhue\b/],
    ['tv', /télé|\btv\b|webos|devialet/], ['switch', /gs308e|netgear/], ['routeur', /freebox|routeur/],
    ['ordinateur', /\basus\b|\blaptop\b|\bportable\b|\bnexus\b/],
  ];
  return types.find(([, motif]) => motif.test((nom + ' ' + constructeur).toLowerCase()))?.[0] ?? 'appareil';
}

function bandeWifi(v) {
  const s = typeof v === 'string' || typeof v === 'number' ? String(v).trim().toLowerCase() : '';
  if (/^(?:2d4g|2[.,]4(?:g|\s*ghz)?)$/.test(s)) return '2,4';
  if (/^5(?:g|\s*ghz)?$/.test(s)) return '5';
  if (/^6(?:e|g|\s*ghz)?$/.test(s)) return '6';
  return null;
}

const noeud = (id, nom, type, champs = {}) => ({ id, nom, type, ...champs, enfants: [] });
function telemetrie(p) {
  const etat = p.link === 'up' || p.link === true ? 'en-ligne' : p.link === 'down' || p.link === false ? 'hors-ligne' : 'indisponible';
  return { etat, vitesse: etat === 'hors-ligne' ? null : vitesse(p.speed), rx: nombre(p.rx_bytes),
    tx: nombre(p.tx_bytes), descendant: nombre(p.rx_bytes_rate), montant: nombre(p.tx_bytes_rate) };
}
function portsParMac(ports) {
  const index = new Map();
  for (const p of ports) for (const entree of liste(p.mac_list)) {
    const cle = mac(entree?.mac ?? entree);
    const numero = port(p.id);
    if (!cle || numero === null) continue;
    if (!index.has(cle)) index.set(cle, new Set());
    index.get(cle).add(numero);
  }
  return index;
}
const numerosParMac = (macs, index) => [...new Set(macs.flatMap(m => [...(index.get(m) ?? [])]))];
const portUnique = (numeros) => numeros.length === 1 ? numeros[0] : null;
const liensPossibles = (ports) => ports.filter(p => p.link !== 'down' && p.link !== false);
const adressesHote = (h) => [...liste(h.l3connectivities, 16)
  .sort((a, b) => Number(b?.active === true) - Number(a?.active === true)).map(l => l?.addr), h.ip].map(ipLocale).filter(Boolean);

function regrouperAgregations(lan, interfaces, macBox, ports, amont, radios, saisis) {
  const groupes = new Map(), secondaires = new Set(), idsAgreges = new Set();
  const bonds = new Map();
  for (const i of interfaces.filter(estBond)) {
    if (!bonds.has(i.identifiant)) bonds.set(i.identifiant, []);
    bonds.get(i.identifiant).push(i);
  }
  const declares = lirePortsAgregation(saisis);
  const explicites = bonds.size === 1 && declares.length === 2
    && declares.every(n => ports.some(p => p.id === n) && n !== amont) ? declares : [];
  for (const lignes of bonds.values()) {
    const macsBond = new Set(lignes.map(i => mac(i.mac)).filter(Boolean));
    const ipBond = lignes.map(i => ipLocale(i.ip)).filter(Boolean);
    const membres = lan.filter(h => h && !secondaires.has(h) && !groupes.has(h)
      && !identifiants(h).some(m => radios.has(m))
      && (identifiants(h).some(m => macsBond.has(m)) || adressesHote(h).some(ip => ipBond.includes(ip))));
    const principal = membres.find(h => h.active === true && identifiants(h).some(m => macsBond.has(m)))
      ?? membres.find(h => h.active === true) ?? membres[0];
    if (!principal) continue;
    const observes = numerosParMac(membres.flatMap(identifiants), macBox).filter(n => n !== amont).sort((a, b) => a - b);
    const numeros = explicites.length && observes.every(n => explicites.includes(n)) ? explicites : observes;
    if (numeros.length < 2) continue;
    // Une déclaration peut compléter un relevé incomplet. Seule une entrée sans IP, seule sur ce port,
    // peut alors être une carte membre qui n’a pas été rapprochée par DSM.
    for (const n of numeros.filter(p => !observes.includes(p))) {
      const entrees = [...macBox].filter(([, numerosMac]) => numerosMac.has(n)).map(([m]) => m);
      if (entrees.length !== 1) continue;
      const membre = lan.find(h => h && !adressesHote(h).length && identifiants(h).includes(entrees[0]) && !radios.has(entrees[0]));
      if (membre && !membres.includes(membre)) membres.push(membre);
    }
    groupes.set(principal, { numeros, interface: lignes[0] });
    for (const h of membres) {
      if (h === principal) continue;
      secondaires.add(h);
      for (const m of identifiants(h)) idsAgreges.add(idAppareil(m));
    }
  }
  return { groupes, secondaires, idsAgreges };
}

export function construireReseau({ hotes, box = {}, connexion, portsBox, portsSwitch, stations, interfacesNas,
  profils = [], alias, portAmontNetgear, filairesViaNetgear, portsAgregationNas, sensibles = [] }) {
  if (!Array.isArray(hotes)) throw new Error('Réseau indisponible');
  const racine = noeud('internet', 'Internet', 'internet', {
    etat: connexion?.state === 'up' ? 'en-ligne' : connexion?.state === 'down' ? 'hors-ligne' : 'indisponible',
    descendant: nombre(connexion?.rate_down), montant: nombre(connexion?.rate_up),
  });
  const boxIp = ipLocale(box.ip);
  const routeur = noeud('freebox', nomReseau(box.nom, sensibles) ?? 'Freebox', 'routeur', {
    ip: boxIp, url: adresseFixe(box.url).url ?? (boxIp && 'http://' + (isIP(boxIp) === 6 ? '[' + boxIp + ']' : boxIp) + '/'),
    etat: 'en-ligne',
  });
  racine.enfants.push(routeur);
  const ethernet = noeud('ethernet', 'Ethernet Freebox', 'ethernet');
  routeur.enfants.push(ethernet);
  const ports = relevesPortsFreebox(portsBox);
  const macBox = portsParMac(liensPossibles(ports));
  const portsReseau = new Map();
  const portBox = (numero) => {
    if (!portsReseau.has(numero)) {
      const branche = noeud('box-' + numero, 'Port ' + numero, 'port', telemetrie(ports.find((p) => Number(p.id) === numero) ?? {}));
      portsReseau.set(numero, branche);
      ethernet.enfants.push(branche);
    }
    return portsReseau.get(numero);
  };
  ports.forEach(p => portBox(p.id));
  const portReleve = (n) => portsReseau.has(n) ? n : null;

  const portsCommutateur = new Map();
  for (const releve of liste(portsSwitch, LIMITE_PORTS_SWITCH)) {
    const id = port(releve?.id);
    if (id > 0 && !portsCommutateur.has(id)) portsCommutateur.set(id, { ...releve, id });
  }
  const donneesSwitch = [...portsCommutateur.values()].sort((a, b) => a.id - b.id);
  const macSwitch = portsParMac(liensPossibles(donneesSwitch));
  const radios = new Map(liste(stations, 320).filter((s) => mac(s?.mac) && s.flags?.authorized !== false)
    .sort((a, b) => (signal(a.signal) ?? -Infinity) - (signal(b.signal) ?? -Infinity)).map((s) => [mac(s.mac), s]));
  const lan = [...liste(hotes, 320)];
  const macLan = new Set(lan.flatMap((h) => h ? identifiants(h) : []));
  for (const [id, station] of radios) {
    if (!macLan.has(id) && lan.length < 384) {
      lan.push({ ...station.host, primary_name: station.host?.primary_name ?? station.hostname, active: true, l2ident: { id } });
      macLan.add(id);
    }
  }
  for (const p of [...ports, ...donneesSwitch]) {
    if (p.link !== 'up' && p.link !== true) continue;
    for (const entree of liste(p.mac_list)) {
      const id = mac(entree?.mac ?? entree);
      if (!id || macLan.has(id) || (parseInt(id.slice(0, 2), 16) & 1) || lan.length >= 384) continue;
      lan.push({ primary_name: entree?.name ?? entree?.hostname, l2ident: { id }, persistent: false });
      macLan.add(id);
    }
  }
  const hotesSwitch = lan.filter((h) => h && [h.primary_name, h.name, h.vendor_name].some((v) => IDENTITE_NETGEAR.test(v ?? '')));
  const profilSwitch = profils.find((p) => p.type === 'switch');
  const signales = liensPossibles(ports).flatMap((p) => liste(p.mac_list)
    .map((e) => ({ mac: mac(e?.mac), nom: nomReseau(e?.name ?? e?.hostname, sensibles), port: p.id }))
    .filter((e) => IDENTITE_NETGEAR.test(e.nom ?? '')));
  const macsSignalees = new Set(signales.map((e) => e.mac).filter(Boolean));
  const normaliserHote = (v) => typeof v === 'string' ? v.toLowerCase().replace(/\.local$/, '') : null;
  const correspondNomHote = (h, nom) => nom && [h.primary_name, h.name].some(v => normaliserHote(v) === nom);
  const hoteDeclare = profilSwitch?.hote;
  const hoteConfigure = normaliserHote(hoteDeclare);
  const macConfiguree = mac(profilSwitch?.mac);
  const ipApplication = profilSwitch?.ipApplication;
  const compatibleMac = h => h && (!macConfiguree || !identifiants(h).length);
  // Une MAC connue prime sur une IP réattribuée.
  const trouveConfigure = profilSwitch
    ? (macConfiguree ? lan.find(h => h && identifiants(h).includes(macConfiguree)) : null)
      ?? lan.find(h => compatibleMac(h)
        && (profilSwitch.ip && adressesHote(h).includes(profilSwitch.ip)
          || correspondNomHote(h, hoteConfigure)))
      ?? (ipApplication ? lan.find(h => compatibleMac(h) && adressesHote(h).includes(ipApplication)) : null)
    : null;
  const detectionAuto = !trouveConfigure && !macConfiguree && !profilSwitch?.ip && !ipApplication
    && (!hoteDeclare || /^[a-z0-9-]+$/i.test(hoteDeclare));
  const trouveSwitch = detectionAuto
    ? (macsSignalees.size === 1 ? lan.find((h) => h && identifiants(h).some((m) => macsSignalees.has(m))) : null)
      ?? (hotesSwitch.length === 1 ? hotesSwitch[0] : null)
    : trouveConfigure;
  const macsSwitch = trouveSwitch ? identifiants(trouveSwitch) : [];
  const signalements = !detectionAuto || trouveSwitch
    ? signales.filter((e) => macsSwitch.includes(e.mac) || (detectionAuto && !e.mac)) : signales;
  const amontDetecte = portUnique(numerosParMac(macsSwitch, macBox))
    ?? portReleve(port(trouveSwitch?.switch_port?.id ?? trouveSwitch?.switch_port))
    ?? portUnique([...new Set(signalements.map((e) => e.port))]);
  const nomPrincipalSwitch = nomReseau(trouveSwitch?.primary_name, sensibles);
  const autreNomSwitch = nomReseau(trouveSwitch?.name, sensibles);
  const nomHoteSwitch = nomPrincipalSwitch ?? autreNomSwitch;
  const constructeurSwitch = nomReseau(trouveSwitch?.vendor_name, sensibles);
  const nomSurPort = signalements.length === 1 ? signalements[0].nom : null;
  const nomSwitchDeclare = nomReseau(profilSwitch?.nom, sensibles);
  const nomSwitchObserve = IDENTITE_NETGEAR.test(nomHoteSwitch ?? '') ? nomHoteSwitch
    : nomSurPort ?? (hotesSwitch.includes(trouveSwitch) ? nomHoteSwitch ?? constructeurSwitch : null);
  const nomSwitch = (nomSwitchDeclare !== 'Commutateur' ? nomSwitchDeclare : null) ?? nomSwitchObserve
      ?? (profilSwitch || trouveSwitch || donneesSwitch.length ? 'Netgear' : 'Commutateur');
  const modeleSwitch = nomReseau(profilSwitch?.modele, sensibles)
    ?? /\bgs308e\b/i.exec([nomSwitch, nomPrincipalSwitch, autreNomSwitch, nomSurPort, constructeurSwitch].join(' '))?.[0].toUpperCase();
  const modele = modeleSwitch ? { modele: modeleSwitch } : {};
  const amontSaisi = String(portAmontNetgear ?? '').trim();
  const amontDeclare = port(amontSaisi) > 0 && (!ports.length || portsReseau.has(Number(amontSaisi)))
    ? Number(amontSaisi) : null;
  const amont = amontDeclare ?? amontDetecte;
  let diagnosticAmontNetgear = null;
  if (amontSaisi && amontDeclare === null) {
    diagnosticAmontNetgear = 'NETGEAR_PORT_AMONT_FREEBOX invalide ou absent des ports remontés. Détection automatique utilisée.';
  } else if (amontDeclare !== null && amontDetecte !== null && amontDeclare !== amontDetecte) {
    diagnosticAmontNetgear = `${nomSwitch} : port Freebox ${amontDeclare} déclaré, port ${amontDetecte} détecté. Port déclaré utilisé.`;
  }
  let commutateur;
  const branchesSwitch = new Map();
  function switchLocal(porte) {
    if (!commutateur) {
      commutateur = noeud('netgear', nomSwitch, 'switch', { ip: profilSwitch?.ip ?? null, url: trouveSwitch ? null : profilSwitch?.url ?? null,
        etat: trouveSwitch?.active === true ? 'en-ligne' : 'indisponible', portsDisponibles: donneesSwitch.length > 0,
        ...modele });
      for (const releve of donneesSwitch) {
        const branche = noeud('netgear-' + releve.id, 'Port ' + releve.id, 'port', telemetrie(releve));
        branchesSwitch.set(releve.id, branche);
        commutateur.enfants.push(branche);
      }
      (porte !== null ? portBox(porte) : ethernet).enfants.push(commutateur);
    }
    return commutateur;
  }
  if (profilSwitch || trouveSwitch || donneesSwitch.length || amont !== null) switchLocal(amont);
  const interfaces = liste(interfacesNas, 48);
  const { groupes, secondaires, idsAgreges } = regrouperAgregations(lan, interfaces, macBox, ports, amont, radios, portsAgregationNas);
  const branchesAgregees = [];

  let aliasParCle;
  try { aliasParCle = typeof alias === 'string' && alias.length <= 16384 ? JSON.parse(alias) : null; }
  catch { aliasParCle = null; }
  const autres = [], appareils = [], vus = new Set(), profilsVus = new Set();
  if (boxIp || routeur.url) {
    const { nom, type, ip, url, etat } = routeur;
    routeur.appareil = createHash('sha256').update('infrastructure:freebox').digest('hex').slice(0, 32);
    appareils.push({ id: routeur.appareil, nom, type, ip, url, etat, infrastructure: true, lien: 'ethernet', constructeur: 'Free',
      descendant: racine.descendant, montant: racine.montant });
  }
  const segments = new Map();
  function segment(id, titre, type) {
    if (!segments.has(id)) {
      const branche = noeud(id, titre, type);
      routeur.enfants.push(branche);
      segments.set(id, branche);
    }
    return segments.get(id);
  }
  for (const h of lan) {
    if (!h || typeof h !== 'object' || secondaires.has(h)) continue;
    const macs = identifiants(h);
    const adresses = adressesHote(h);
    const ip = adresses.find((a) => isIP(a) === 4) ?? adresses[0] ?? (h === trouveSwitch ? profilSwitch?.ip : null) ?? null;
    if (ip && ip === boxIp) {
      if (routeur.appareil) appareils[0].mac = macs[0] ?? null;
      continue;
    }
    const brut = h.primary_name ?? h.name;
    const personnalisation = [ip, h.id, brut, ...macs].map((cle) => aliasParCle && typeof cle === 'string' && Object.hasOwn(aliasParCle, cle) ? aliasParCle[cle] : null).find(Boolean);
    const profil = (h === trouveSwitch ? profilSwitch : null) ?? profils.find((p) => p !== profilSwitch
      && (p.ip && adresses.includes(p.ip) || p.hote && typeof brut === 'string'
        && brut.toLowerCase() === p.hote.replace(/\.local$/i, '').toLowerCase()));
    if (profil) profilsVus.add(profil.id);
    const agregation = groupes.get(h);
    const nas = agregation?.interface ?? interfaces.find((n) => n?.ip && adresses.includes(n.ip))
      ?? interfaces.find((n) => /bond/i.test(n?.identifiant ?? '') && macs.includes(mac(n?.mac)))
      ?? interfaces.find((n) => macs.includes(mac(n?.mac)));
    const constructeur = nomReseau(h.vendor_name ?? h.vendor, sensibles);
    const nom = nomReseau(personnalisation?.nom ?? personnalisation, sensibles)
      ?? (h === trouveSwitch ? nomSwitch : nomReseau(brut, sensibles) ?? profil?.nom ?? 'Appareil');
    const type = h === trouveSwitch ? 'switch' : profil?.type
      ?? (nas ? 'nas' : typeAppareil([nom, typeof brut === 'string' ? brut : ''].join(' '), constructeur ?? ''));
    const identite = macs[0] ?? (profil ? 'profil:' + profil.id : ip ?? nomReseau(h.id, sensibles));
    if (!identite || vus.has(identite)) continue;
    vus.add(identite);
    const station = macs.map((m) => radios.get(m)).find((s) => s && s.flags?.authorized !== false);
    const point = h.access_point;
    const points = [h.access, h.interface, typeof point === 'string' ? point : point?.name, point?.type, point?.kind, h.switch_name]
      .filter((v) => typeof v === 'string').join(' ');
    const bande = bandeWifi(station?.bande ?? h.band ?? point?.band);
    const direct = portUnique(numerosParMac(macs, macBox));
    const local = h === trouveSwitch ? amont : direct
      ?? (filairesViaNetgear ? null : portReleve(port(h.switch_port?.id ?? h.switch_port ?? h.port)));
    const aval = portUnique(numerosParMac(macs, macSwitch));
    const wifi = Boolean(station || bande || /wifi|wi-fi|wireless|wlan/i.test(points) || personnalisation?.segment === 'wifi');
    const filaire = /ethernet|filaire/i.test(points) || personnalisation?.segment === 'ethernet';
    const viaSwitch = !wifi && !agregation && (aval !== null || local !== null && local === amont
      || /netgear|gs308e/i.test(points) || personnalisation?.segment === 'netgear'
      || (filairesViaNetgear && commutateur && local === null && filaire));
    const categorie = wifi ? 'wifi' : viaSwitch ? 'netgear' : agregation || local !== null || filaire ? 'ethernet' : 'inconnu';
    const actif = h.active === true || Boolean(station);
    const etat = actif ? 'en-ligne' : h.unavailable === true ? 'indisponible'
      : h.active === false && (h.last_activity || h.last_time_reachable || h.persistent !== false) ? 'hors-ligne' : 'decouvert';
    const url = h === trouveSwitch ? [profilSwitch?.url, profilSwitch?.urlApplication].find(lien => {
      if (!lien) return false;
      const cible = adresseFixe(lien);
      return cible.url && (cible.ip ? adresses.includes(cible.ip) : correspondNomHote(h, normaliserHote(cible.hote)));
    }) : profil?.url;
    const appareil = { id: idAppareil(identite), type, nom, constructeur, ip, ...(h === trouveSwitch ? modele : {}),
      mac: macs[0] ?? null, etat, lien: categorie, bande, portBox: wifi ? null : local, portSwitch: wifi ? null : aval,
      ...(agregation ? { portsBox: agregation.numeros, portBox: null, portSwitch: null } : {}),
      signal: signal(station?.signal ?? h.signal), vitesse: wifi ? (nombre(station?.last_tx?.bitrate) === null ? null : station.last_tx.bitrate / 10)
        : vitesse(donneesSwitch.find((p) => Number(p.id) === aval)?.speed ?? (!viaSwitch ? ports.find((p) => Number(p.id) === local)?.speed : null)),
      descendant: nombre(h.rate_down ?? station?.tx_rate), montant: nombre(h.rate_up ?? station?.rx_rate),
      premiereVue: date(h.first_seen), derniereVue: date(h.last_time_reachable) ?? date(h.last_activity),
      derniereActivite: date(h.last_activity),
      interfaceNas: estBond(nas) ? 'Bond ' + (Number(nas.identifiant.split(/bond/i)[1]) + 1)
        : nomReseau(nas?.identifiant, sensibles),
      url: url ?? null };
    if (h === trouveSwitch) {
      const branche = switchLocal(amont);
      Object.assign(branche, { ip, url: appareil.url, etat, vitesse: appareil.vitesse ?? (amont !== null ? portBox(amont).vitesse : null) });
      // Le switch possède une fiche, tout en gardant ses ports comme branche.
      branche.appareil = appareil.id;
    }
    appareils.push(appareil);
    if (!actif) { autres.push(appareil); continue; }
    if (h === trouveSwitch) continue;
    if (agregation) {
      const numeros = agregation.numeros;
      const branche = noeud('agregation-' + numeros.join('-'), 'Ports ' + numeros.join(' + ') + ' (agrégation)',
        'agregation', { ports: numeros });
      branche.enfants.push(appareil);
      branchesAgregees.push(branche);
      continue;
    }
    if (viaSwitch) switchLocal(amont);
    const branche = wifi ? segment('wifi-' + (bande ?? 'indetermine'), bande ? 'Wi-Fi ' + bande + ' GHz' : 'Wi-Fi · bande inconnue', 'wifi')
      : viaSwitch ? branchesSwitch.get(aval) ?? commutateur
        : local !== null ? portBox(local) : categorie === 'ethernet' ? ethernet : segment('inconnu', 'Connexion indéterminée', 'inconnu');
    branche.enfants.push(appareil);
  }

  for (const branche of branchesAgregees) {
    const premier = portBox(branche.ports[0]);
    ethernet.enfants.splice(ethernet.enfants.indexOf(premier), 0, branche);
    for (const n of branche.ports) {
      const liaison = portBox(n);
      const position = ethernet.enfants.indexOf(liaison);
      if (position >= 0 && !liaison.enfants.length) ethernet.enfants.splice(position, 1);
    }
  }

  for (const profil of profils) {
    if (profilsVus.has(profil.id) || profil.type === 'switch' && trouveSwitch || appareils.some((a) => profil.ip && a.ip === profil.ip)) continue;
    const appareil = { id: createHash('sha256').update('profil:' + profil.id).digest('hex').slice(0, 32),
      nom: profil.type === 'switch' ? nomSwitch : profil.nom, ...(profil.type === 'switch' ? modele : {}),
      type: profil.type, ip: profil.ip, url: profil.url, etat: 'indisponible', lien: 'inconnu' };
    if (profil.type === 'switch' && commutateur) commutateur.appareil = appareil.id;
    appareils.push({ ...appareil, observe: false });
    autres.push(appareil);
  }
  return { arbre: racine, appareils, autres, compteurs: compterReseau(appareils), diagnosticAmontNetgear, idsAgreges };
}

// Un export déjà disponible sur le LAN peut donner la télémétrie des ports. Pas d’authentification ni de commande.
export async function lireCommutateurNetgear(adresse, appeler) {
  if (!adresse) return null;
  try {
    const url = adresseNative(adresse);
    if (!ipLocale(url.hostname.replace(/^\[|\]$/g, ''))) return null;
    const r = await lireJsonNatif(url, { method: 'GET' }, { appeler: appeler ?? creerTransportPrive(url, { localeSeulement: true }), limite: 65_536 });
    return { nom: nomReseau(r?.nom ?? r?.name), modele: nomReseau(r?.modele ?? r?.model), mac: mac(r?.mac), ip: ipLocale(r?.ip),
      ports: liste(r?.ports, LIMITE_PORTS_SWITCH) };
  } catch { return null; }
}

export function compterReseau(appareils) {
  const clients = appareils.filter((a) => !a.infrastructure);
  return {
    enLigne: clients.filter((a) => a.etat === 'en-ligne').length,
    horsLigne: clients.filter((a) => a.etat === 'hors-ligne').length,
    nouveaux: clients.filter((a) => a.nouveau && !a.ignore).length,
  };
}
