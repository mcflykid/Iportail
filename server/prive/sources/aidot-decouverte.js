// Découverte LAN du protocole AiDot. La clé publique du protocole ne prouve pas
// l'identité de la lampe : la connexion TCP utilise ensuite sa propre clé.
import { createSocket } from 'node:dgram';
import { createCipheriv, createDecipheriv } from 'node:crypto';
import { isIPv4 } from 'node:net';

const CLE_DECOUVERTE = Buffer.alloc(32);
CLE_DECOUVERTE.write('T54uednca587');

export function adresseAiDotLocale(ip) {
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168;
}

export function chiffrerDecouverte(message) {
  const cipher = createCipheriv('aes-256-ecb', CLE_DECOUVERTE, null);
  return Buffer.concat([cipher.update(JSON.stringify(message)), cipher.final()]);
}

export function lireDecouverte(octets, ip, connus) {
  if (!adresseAiDotLocale(ip) || !octets.length || octets.length > 4096) return null;
  try {
    const cipher = createDecipheriv('aes-256-ecb', CLE_DECOUVERTE, null);
    const message = JSON.parse(Buffer.concat([cipher.update(octets), cipher.final()]).toString('utf8'));
    const id = message?.payload?.devId;
    if (!connus.has(id) || (message.service && message.service !== 'device') ||
        (message.method && !/^devDiscovery(?!Req)/i.test(message.method)) ||
        (message.ack && message.ack.code !== 200)) return null;
    return [id, ip];
  } catch { return null; }
}

export function decouvrirAiDot(connus, utilisateur) {
  const adresses = new Map();
  if (!connus.size) return Promise.resolve(adresses);
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    let termine = false;
    const fin = () => {
      if (termine) return;
      termine = true;
      clearTimeout(minuteur);
      try { socket.close(); } catch { /* Le socket n'a pas pu être ouvert. */ }
      resolve(adresses);
    };
    const minuteur = setTimeout(fin, 700);
    socket.on('error', fin);
    socket.on('message', (octets, pair) => {
      if (termine) return;
      const trouvee = lireDecouverte(octets, pair.address, connus);
      if (trouvee && !adresses.has(trouvee[0])) adresses.set(...trouvee);
      if (adresses.size === connus.size) fin();
    });
    socket.bind(0, '0.0.0.0', () => {
      if (termine) return;
      try {
        socket.setBroadcast(true);
        const tst = Date.now();
        const octets = chiffrerDecouverte({
          protocolVer: '2.0.0', service: 'device', method: 'devDiscoveryReq',
          seq: String(tst + 1).slice(-9), srcAddr: '0.' + utilisateur, tst,
          payload: { extends: {}, localCtrFlag: 1, timestamp: String(tst) },
        });
        socket.send(octets, 6666, '255.255.255.255', (erreur) => { if (erreur) fin(); });
      } catch { fin(); }
    });
  });
}
