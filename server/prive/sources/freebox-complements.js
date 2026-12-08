import { isIP } from 'node:net';

// Projections de Freebox OS. Les libellés et listes envoyés au navigateur sont bornés.

export const listeFreebox = (v, max) => Array.isArray(v) ? v.slice(0, max).filter((x) => x && typeof x === 'object') : [];
export const idFreebox = (v) => Number.isInteger(v) && v >= 0 && v <= 9999;
export const champsFreebox = (champs) => Object.fromEntries(Object.entries(champs).filter(([, v]) => v != null));
export const bandeFreebox = (v) => etat(v, { '2d4g': '2,4', '5g': '5', '6g': '6', '6e': '6' });
const mesure = (v, min, max) => Number.isFinite(v) && v >= min && v <= max ? v : null;
const bool = (v) => typeof v === 'boolean' ? v : null;
const etat = (v, valeurs) => typeof v === 'string' && Object.hasOwn(valeurs, v) ? valeurs[v] : null;
const vitesse = (v) => mesure(typeof v === 'string' && /^\d{1,6}$/.test(v) ? Number(v) : v, 1, 100_000);
const propre = (v) => Object.keys(v).length ? v : null;

export function fibreFreebox(r) {
  if (r?.sfp_present === false) return null;
  const puissance = (v) => mesure(v, -8000, 3000) === null ? null : v / 100;
  return propre(champsFreebox({ signal: bool(r?.sfp_has_signal) ?? bool(r?.link), rx: puissance(r?.sfp_pwr_rx), tx: puissance(r?.sfp_pwr_tx) }));
}

export function systemeFreebox(r) {
  return champsFreebox({
    firmware: typeof r?.firmware_version === 'string' && /^\d{1,3}(?:\.\d{1,3}){1,4}(?:[-+][a-z\d-]{1,16})?$/i.test(r.firmware_version)
      ? r.firmware_version : null,
    miseAJour: bool(r?.update_available ?? r?.firmware_update_available),
    duree: mesure(r?.uptime_val ?? r?.uptime, 0, 315_576_000),
  });
}

const NUMERO_PORT = /^[1-9]\d{0,3}$/;

export function relevesPortsFreebox(r, dernierPort = 9999) {
  const ports = new Map();
  for (const p of listeFreebox(r, 160)) {
    const id = typeof p.id === 'string' && NUMERO_PORT.test(p.id) ? Number(p.id) : p.id;
    if (Number.isInteger(id) && id >= 1 && id <= dernierPort && !ports.has(id)) ports.set(id, { ...p, id });
  }
  return [...ports.values()].sort((a, b) => a.id - b.id);
}

export function lirePortsAgregation(v) {
  if (typeof v !== 'string' || v.length > 16 || !/^\s*[1-9]\d{0,3}\s*,\s*[1-9]\d{0,3}\s*$/.test(v)) return [];
  const numeros = v.split(',').map(Number).sort((a, b) => a - b);
  return numeros[0] !== numeros[1] ? numeros : [];
}

export function portsFreebox(r, dernierPort) {
  return relevesPortsFreebox(r, dernierPort).map((p) => champsFreebox({
    numero: p.id, lien: p.link === 'up' || p.link === true ? true : p.link === 'down' || p.link === false ? false : null,
    vitesse: p.link === 'down' || p.link === false ? null : vitesse(p.speed),
  }));
}

const COMPTEURS_SWITCH = [
  ['Réception', [
    ['rx_good_packets', 'Paquets valides'], ['rx_broadcast_packets', 'Broadcast'],
    ['rx_multicast_packets', 'Multicast'], ['rx_unicast_packets', 'Unicast'],
    ['rx_good_bytes', 'Octets valides'], ['rx_bytes_rate', 'Débit', 'o/s'], ['rx_packets_rate', 'Paquets/s'],
  ]],
  ['Émission', [
    ['tx_packets', 'Paquets'], ['tx_broadcast_packets', 'Broadcast'], ['tx_multicast_packets', 'Multicast'],
    ['tx_unicast_packets', 'Unicast'], ['tx_bytes', 'Octets'], ['tx_bytes_rate', 'Débit', 'o/s'], ['tx_packets_rate', 'Paquets/s'],
  ]],
  ['Erreurs en réception', [
    ['rx_err_packets', 'Paquets en erreur'], ['rx_bad_bytes', 'Octets en erreur'], ['rx_undersize_packets', 'Sous-taille'],
    ['rx_fragments_packets', 'Fragments'], ['rx_oversize_packets', 'Sur-taille'], ['rx_jabber_packets', 'Jabber'], ['rx_fcs_packets', 'Erreurs FCS'],
  ]],
  ['Erreurs en émission', [
    ['tx_deferred', 'Différés'], ['tx_late', 'Retardés'], ['tx_collisions', 'Collisions'],
    ['tx_excessive', 'Collisions excessives'], ['tx_fcs', 'Erreurs FCS'],
  ]],
];

export function compteursSwitch(r) {
  return COMPTEURS_SWITCH.flatMap(([titre, champs]) => {
    const mesures = champs.flatMap(([cle, libelle, unite]) => {
      const valeur = mesure(r?.[cle], 0, Number.MAX_SAFE_INTEGER);
      return valeur === null ? [] : [champsFreebox({ libelle, valeur, unite })];
    });
    return mesures.length ? [{ titre, mesures }] : [];
  });
}

export function historiqueSwitch(r, port, debut, fin) {
  const points = new Map();
  for (const p of listeFreebox(r?.data, 10_000)) {
    if (!Number.isSafeInteger(p.time) || p.time < debut || p.time > fin) continue;
    points.set(p.time, {
      date: p.time, valeurs: [mesure(p['rx_' + port], 0, 1e10), mesure(p['tx_' + port], 0, 1e10)],
    });
  }
  const ordonnes = [...points.values()].sort((a, b) => a.date - b.date);
  const pas = Math.max(1, Math.ceil(ordonnes.length / 360));
  return ordonnes.filter((_, i) => i % pas === 0 || i === ordonnes.length - 1);
}

export function stationFreebox(s, texte, detail = false) {
  const resume = {
    nom: texte(s.hostname),
    signal: mesure(s.signal ?? s.rssi, -150, -1),
    descendant: mesure(s.tx_rate, 0, 1e10), montant: mesure(s.rx_rate, 0, 1e10),
  };
  if (!detail) return champsFreebox(resume);
  const lien = (v) => mesure(v, 0, 1e6) === null ? null : v / 10;
  return champsFreebox({
    ...resume, nom: resume.nom ?? texte(s.host?.primary_name),
    authentifie: bool(s.flags?.authorized) ?? etat(s.state, { authenticated: true, associated: false }),
    duree: mesure(s.conn_duration, 0, 315_576_000), inactif: mesure(s.inactive, 0, 315_576_000),
    actif: bool(s.host?.active), type: texte(s.host?.host_type),
    lienRecu: lien(s.last_rx?.bitrate), lienEmis: lien(s.last_tx?.bitrate),
    octetsRecus: mesure(s.rx_bytes, 0, Number.MAX_SAFE_INTEGER), octetsEmis: mesure(s.tx_bytes, 0, Number.MAX_SAFE_INTEGER),
    compatibilite: s.flags?.vht === true ? '802.11ac' : s.flags?.ht === true ? '802.11n' : null,
  });
}

export function radioFreebox(stat, bande, canaux, ht) {
  const entier = (v, min, max) => {
    const n = typeof v === 'string' && /^\d{1,3}$/.test(v) ? Number(v) : v;
    return Number.isInteger(n) ? mesure(n, min, max) : null;
  };
  const canal = entier(stat?.primary_channel, 1, 255);
  const occupation = canal !== null && bande
    ? listeFreebox(canaux, 256).find(c => c.channel === canal && bandeFreebox(c.band) === bande) : null;
  const normes = [ht?.ht_enabled === true ? '802.11n' : null, ht?.ac_enabled === true ? '802.11ac' : null].filter(Boolean).join(' / ');
  return champsFreebox({
    canal, secondaire: entier(stat?.secondary_channel, 0, 255), largeur: entier(stat?.channel_width, 1, 320),
    occupation: mesure(occupation?.rx_busy_percent, 0, 100), bruit: mesure(occupation?.noise_level, -150, 0), normes: normes || null,
    etat: etat(stat?.state, { active: 'Active', disabled: 'Désactivée', disabled_planning: 'Désactivée par la planification',
      failed: 'Indisponible', dfs: 'Sélection du canal', acs: 'Sélection du canal', scanning: 'Analyse des canaux' }),
  });
}

export function appelsFreebox(r, texte, detail = false) {
  return listeFreebox(r, 80).flatMap((a) => {
    const type = etat(a.type, { missed: 'Manqué', accepted: 'Reçu', outgoing: 'Émis', rejected: 'Refusé' });
    if (!type) return [];
    const numero = typeof a.number === 'string' && /^\+?[\d .()-]{2,28}$/.test(a.number) ? texte(a.number) : null;
    const chiffres = numero?.replace(/\D/g, '');
    // Sans fiche contact, la box recopie le numéro dans le nom.
    const nom = /\p{L}/u.test(a.name ?? '') ? texte(a.name) : null;
    const initiales = nom ? [...nom.matchAll(/(?:^|[\s-])(\p{L})/gu)].slice(0, 3)
      .map(([, lettre]) => lettre.toUpperCase() + '.').join(' ') : null;
    return [champsFreebox({
      type, date: mesure(a.datetime, 1, 4_102_444_800),
      nom: detail ? nom : initiales || null,
      numero: detail ? numero : chiffres ? '••••' + (chiffres.length > 2 ? ' ' + chiffres.slice(-2) : '') : null,
    })];
  }).sort((a, b) => (b.date ?? 0) - (a.date ?? 0)).slice(0, detail ? 12 : 4);
}

export function playerFreebox(r, texte) {
  return champsFreebox({
    etat: etat(r?.power_state, { running: 'Allumé', on: 'Allumé', standby: 'Veille', off: 'Éteint' }),
    source: texte(r?.foreground_app?.package ?? r?.media?.package ?? r?.package ?? r?.source),
    volume: mesure(r?.volume?.level ?? r?.volume, 0, 100),
  });
}

// Seules les IPv4 privées sont admises dans les détails DHCP et NAT.
function ipPrivee(v) {
  if (typeof v !== 'string' || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(v)) return null;
  const [a, b, ...suite] = v.split('.').map(Number);
  return [a, b, ...suite].every((n) => n <= 255) &&
    (a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31) ? v : null;
}
const port = (v) => Number.isInteger(v) ? mesure(v, 1, 65535) : null;

export function dhcpFreebox(config, statiques, dynamiques, texte) {
  const baux = (r, reservation) => listeFreebox(r, 64).flatMap(b => {
    const ip = ipPrivee(b.ip);
    if (!ip) return [];
    return [champsFreebox({
      ip, fixe: reservation ? true : bool(b.is_static),
      nom: texte(b.hostname ?? b.host?.primary_name, b.mac), type: texte(b.host?.host_type, b.mac),
      restant: mesure(b.lease_remaining, 0, 31_536_000),
      attribution: mesure(b.assign_time, 1, 4_102_444_800), actualisation: mesure(b.refresh_time, 1, 4_102_444_800),
    })];
  });
  return champsFreebox({
    actif: bool(config?.enabled), debut: ipPrivee(config?.ip_range_start), fin: ipPrivee(config?.ip_range_end),
    baux: Array.isArray(dynamiques) ? baux(dynamiques, false) : null,
    reservations: Array.isArray(statiques) ? baux(statiques, true) : null,
  });
}

const adresseSource = v => typeof v === 'string' && isIP(v) ? v : null;

export function redirectionsFreebox(r, texte) {
  return listeFreebox(r, 48).flatMap(p => {
    const destination = ipPrivee(p.lan_ip), debut = port(p.wan_port_start), local = port(p.lan_port);
    const protocole = etat(p.ip_proto, { tcp: 'TCP', udp: 'UDP' });
    return destination && debut && local && protocole ? [champsFreebox({
      destination, debut, fin: port(p.wan_port_end), local, protocole, active: bool(p.enabled),
      source: adresseSource(p.src_ip), commentaire: texte(p.comment),
    })] : [];
  });
}

export function dmzFreebox(r) {
  return propre(champsFreebox({ actif: bool(r?.enabled), destination: ipPrivee(r?.ip) }));
}

export function upnpFreebox(config, releves, texte) {
  const regles = listeFreebox(releves, 48).flatMap(p => {
    const destination = ipPrivee(p.int_ip), externe = port(p.ext_port), local = port(p.int_port);
    const protocole = etat(p.proto, { tcp: 'TCP', udp: 'UDP' });
    return p.enabled === true && destination && externe && local && protocole ? [champsFreebox({
      destination, externe, local, protocole, source: adresseSource(p.ext_src_ip),
      description: texte(p.desc), restant: mesure(p.remaining, 0, Number.MAX_SAFE_INTEGER),
    })] : [];
  });
  return propre(champsFreebox({
    actif: bool(config?.enabled), version: [1, 2].includes(config?.version) ? config.version : null,
    regles: Array.isArray(releves) ? regles : null,
  }));
}

export function maisonFreebox(noeuds, securite, texte) {
  const liste = listeFreebox(noeuds, 32);
  const signaux = (n) => listeFreebox(n?.show_endpoints ?? n?.endpoints, 24).filter((e) => e.ep_type !== 'slot');
  const libelles = { motion: 'Mouvement', detected: 'Détection', open: 'Ouverture', opening: 'Ouverture',
    cover_open: 'Boîtier ouvert', battery: 'Batterie', battery_level: 'Niveau de batterie',
    temperature: 'Température', humidity: 'Humidité', smoke: 'Fumée', state: 'État' };
  const capteurs = liste.filter((n) => ['pir', 'dws', 'sensor', 'smoke'].includes(n.category ?? n.type)).flatMap((n) => {
    const mesures = signaux(n).flatMap((e) => {
      const libelle = etat(e.name, libelles);
      const valeur = e.value;
      return libelle && (typeof valeur === 'boolean' || mesure(valeur, -100_000, 100_000) !== null)
        ? [{ libelle, valeur }] : [];
    });
    const nom = texte(n.label ?? n.name);
    return nom || mesures.length ? [champsFreebox({ nom, mesures })] : [];
  });
  const alarme = Array.isArray(securite) ? securite[0] : securite;
  return champsFreebox({
    alarme: etat(alarme?.state ?? alarme?.alarm_state ?? signaux(liste.find((n) => n.category === 'alarm')).find((e) => e.name === 'state')?.value, {
      armed: 'Armée', disarmed: 'Désarmée', triggered: 'Déclenchée', alert: 'Déclenchée',
      alarm1: 'Armée (principale)', alarm2: 'Armée (partielle)', idle: 'Désarmée',
      alarm1_armed: 'Armée (principale)', alarm2_armed: 'Armée (partielle)',
      alarm1_arming: 'Armement en cours', alarm2_arming: 'Armement en cours',
      alarm1_alert_timer: 'Alerte imminente', alarm2_alert_timer: 'Alerte imminente',
    }),
    capteurs: Array.isArray(noeuds) ? capteurs : null,
  });
}
