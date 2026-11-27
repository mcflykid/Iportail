import { isIP } from 'node:net';

const NOMS = { ethernet: 'Ethernet Freebox', netgear: 'Ethernet · Netgear GS308E', wifi: 'Wi-Fi Freebox' };
const nettoyer = (v) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) : '';
const MAC = /(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|\b[0-9a-f]{12}\b/gi;
const nom = (v) => nettoyer(v).replace(MAC, '••:••:••:••:••:••');

export function presenterReseau(hotes, aliasBruts, adresseBox = '') {
  let alias;
  try { alias = typeof aliasBruts === 'string' && aliasBruts.length <= 16384 ? JSON.parse(aliasBruts) : {}; } catch { alias = {}; }
  const groupes = Object.entries(NOMS).map(([id, titre]) => ({ id, titre, appareils: [] }));
  const autres = [];
  if (!Array.isArray(hotes)) throw new Error('Réseau indisponible');
  for (const h of hotes.slice(0, 160)) {
    if (!h || typeof h !== 'object') continue;
    const adresse = [
      ...(Array.isArray(h.l3connectivities) ? h.l3connectivities.slice(0, 16).map((l) => l?.addr) : []), h.ip,
    ].filter((a) => typeof a === 'string' && isIP(a)).sort((a, b) => isIP(a) - isIP(b))[0] ?? '';
    const identifiants = Array.isArray(h.l2ident) ? h.l2ident.slice(0, 8) : [h.l2ident];
    const renomme = [adresse, h.id, h.primary_name, ...identifiants.map((x) => x?.id)]
      .find((cle) => typeof cle === 'string' && alias && Object.hasOwn(alias, cle));
    const personnalisation = renomme !== undefined ? alias[renomme] : null;
    const nomAppareil = nom(personnalisation?.nom ?? personnalisation) || nom(h.primary_name ?? h.name) || 'Appareil';
    const point = h.access_point;
    const port = h.switch_port ?? h.port;
    const type = [h.access, h.interface, point?.type, point?.kind, ...identifiants.map((x) => x?.type)]
      .filter((v) => typeof v === 'string').join(' ');
    const materiel = [typeof point === 'string' ? point : point?.name, point?.id, h.switch_name, h.switch?.name, port?.switch,
      typeof port === 'string' ? port : port?.name].filter((v) => typeof v === 'string').join(' ');
    const segment = Object.hasOwn(NOMS, personnalisation?.segment) ? personnalisation.segment
      : /wifi|wi-fi|wireless|wlan/i.test(type + ' ' + materiel) ? 'wifi'
        : /netgear|gs308e/i.test(materiel) ? 'netgear' : 'ethernet';
    // La présence et l'heure du dernier trafic suivent les champs du suivi Freebox.
    const derniereActivite = Number.isSafeInteger(h.last_activity) && h.last_activity > 0 && h.last_activity <= 4_102_444_800
      ? new Date(h.last_activity * 1000).toISOString() : null;
    const appareil = { nom: nomAppareil, adresse, enLigne: h.active === true, derniereActivite };
    if (appareil.enLigne) groupes.find((g) => g.id === segment).appareils.push(appareil);
    else autres.push(appareil);
  }
  return { adresseBox: isIP(adresseBox) ? adresseBox : '', groupes, autres,
    connectes: groupes.reduce((total, g) => total + g.appareils.length, 0) };
}

export const DEMO_RESEAU = presenterReseau([
  { primary_name: 'Serveur de démonstration', ip: '192.0.2.11', active: true },
  { primary_name: 'Poste de travail', ip: '192.0.2.12', active: true, access_point: { name: 'Netgear' } },
  { primary_name: 'Tablette', ip: '192.0.2.13', active: true, access: 'wifi' },
  { primary_name: 'Imprimante', ip: '192.0.2.14', active: false },
], '', '192.0.2.1');
