// Transport TCP/AES AiDot. Les trames et la durée des échanges sont bornées.
import net from 'node:net';
import { createCipheriv, createDecipheriv } from 'node:crypto';
import { capacitesAiDot } from './aidot-capacites.js';

const MAGIC = 0x1eed;
const MAX_CORPS = 64 * 1024;

function cleAES(valeur) {
  if (typeof valeur !== 'string' || !valeur || Buffer.byteLength(valeur, 'utf8') > 16) throw new Error('Clé locale invalide');
  const cle = Buffer.alloc(16);
  cle.write(valeur, 'utf8');
  return cle;
}

export function chiffrerAiDot(message, cle) {
  const cipher = createCipheriv('aes-128-ecb', cleAES(cle), null);
  return Buffer.concat([cipher.update(Buffer.from(JSON.stringify(message), 'utf8')), cipher.final()]);
}

export function dechiffrerAiDot(octets, cle) {
  const decipher = createDecipheriv('aes-128-ecb', cleAES(cle), null);
  return JSON.parse(Buffer.concat([decipher.update(octets), decipher.final()]).toString('utf8'));
}

export function paquetAiDot(message, cle, type = 1) {
  const corps = chiffrerAiDot(message, cle);
  const paquet = Buffer.alloc(8 + corps.length);
  paquet.writeUInt16BE(MAGIC, 0);
  paquet.writeInt16BE(type, 2);
  paquet.writeInt32BE(corps.length, 4);
  corps.copy(paquet, 8);
  return paquet;
}

function lecteurSocket(socket) {
  let tampon = Buffer.alloc(0);
  let interruption;
  const attentes = [];
  function interrompre(erreur) {
    interruption ??= erreur;
    for (const attente of attentes.splice(0)) {
      attente.reject(interruption);
    }
  }
  const traiter = () => {
    while (attentes.length && tampon.length >= attentes[0].taille) {
      const attente = attentes.shift();
      const valeur = tampon.subarray(0, attente.taille);
      tampon = tampon.subarray(attente.taille);
      attente.resolve(valeur);
    }
  };
  socket.on('data', (bloc) => {
    if (tampon.length + bloc.length > MAX_CORPS + 8) {
      const erreur = new Error('Réponse locale trop volumineuse');
      interrompre(erreur);
      socket.destroy(erreur);
      return;
    }
    tampon = Buffer.concat([tampon, bloc]);
    traiter();
  });
  socket.on('error', interrompre);
  socket.on('close', () => interrompre(new Error('Connexion fermée')));
  return (taille) => new Promise((resolve, reject) => {
    if (interruption) return reject(interruption);
    if (!Number.isInteger(taille) || taille < 0 || taille > MAX_CORPS) return reject(new Error('Taille TCP invalide'));
    attentes.push({ taille, resolve, reject });
    traiter();
  });
}

function ecrireSocket(socket, octets) {
  return new Promise((resolve, reject) => socket.write(octets, (erreur) => erreur ? reject(erreur) : resolve()));
}

function horodatage() {
  const date = new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().replace('T', ' ').replace('Z', '');
  return local + '000';
}

function requeteConnexion(device, userId) {
  return {
    service: 'device', method: 'loginReq', seq: String(Date.now()).slice(-9), srcAddr: userId,
    deviceId: device.id,
    payload: { userId, password: device.password, timestamp: horodatage(), ascNumber: 1 },
  };
}

function requeteAction(device, userId, ascNumber, attr, method, numero) {
  const seq = `ha93${String(numero % 100000).padStart(5, '0')}`;
  const requete = { method, service: 'device', clientId: '', srcAddr: `0.${userId}`, seq,
    payload: { attr, ascNumber }, tst: Date.now(), deviceId: device.id };
  if (device.simpleVersion != null) {
    requete.clientId = `ha-${userId}`;
    requete.payload = { devId: device.id, parentId: device.id, userId, password: device.password, attr, ascNumber };
  }
  return requete;
}

async function lireTrame(lire, cle) {
  const entete = await lire(8);
  if (entete.readUInt16BE(0) !== MAGIC) throw new Error('Trame locale invalide');
  const taille = entete.readUInt32BE(4);
  if (taille < 16 || taille > MAX_CORPS) throw new Error('Trame locale invalide');
  return dechiffrerAiDot(await lire(taille), cle);
}

export function lireOnOff(attr) {
  if (attr?.OnOff === 1 || attr?.OnOff === '1') return 'on';
  if (attr?.OnOff === 0 || attr?.OnOff === '0') return 'off';
  return null;
}

function ouvrirSession(ip, device, userId, { port, delai, connecter, maintenant }) {
  const cle = device?.aesKey?.[0];
  if (!net.isIPv4(ip) || !device?.id || !device?.password || !userId || !cle) throw new Error('Appareil local invalide');
  const socket = connecter({ host: ip, port });
  socket.unref();
  const lire = lecteurSocket(socket);
  let attente, asc = 1, numero = 1, inactive, dernierPush, veille;
  let derniereTrame = maintenant();
  const fermer = () => socket.destroy();
  const prolonger = () => {
    clearTimeout(inactive);
    inactive = setTimeout(fermer, 75_000);
    inactive.unref();
  };
  socket.once('close', () => {
    clearTimeout(inactive);
    clearInterval(veille);
    attente?.reject(new Error('Appareil local indisponible'));
  });
  const envoyer = (requete) => ecrireSocket(socket, paquetAiDot(requete, cle));
  async function recevoir() {
    while (!socket.destroyed) {
      const trame = await lireTrame(lire, cle);
      derniereTrame = maintenant();
      const { payload, ack, method, seq, service } = trame ?? {};
      if (service === 'test' || (payload?.devId && payload.devId !== device.id) ||
          (trame?.deviceId && trame.deviceId !== device.id)) continue;
      if (Number.isInteger(payload?.ascNumber)) asc = payload.ascNumber;
      const retourLecture = /^getDevAttr(?!Req)/i.test(method ?? '');
      const reponse = attente && (seq != null ? seq === attente.seq : !method || retourLecture);
      if (reponse && ack?.code != null && ack.code !== 200) {
        attente.reject(new Error('Lecture locale refusée'));
      } else if (reponse && lireOnOff(payload?.attr)) {
        dernierPush = null;
        attente.resolve(payload.attr);
      } else if (!reponse && !retourLecture && !/^setDevAttr/i.test(method ?? '') && lireOnOff(payload?.attr) && (ack?.code == null || ack.code === 200)) {
        dernierPush = { attr: payload.attr, date: maintenant() };
      }
    }
  }

  const prete = (async () => {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
      socket.once('close', () => reject(new Error('Connexion fermée')));
    });
    await envoyer(requeteConnexion(device, userId));
    const connexion = await lireTrame(lire, cle);
    if (connexion?.ack?.code !== 200) throw new Error('Appareil local indisponible');
    asc = Number.isInteger(connexion?.payload?.ascNumber) ? connexion.payload.ascNumber + 1 : 1;
    void recevoir().catch(fermer);
    veille = setInterval(() => {
      if (maintenant() - derniereTrame >= 65_000) return fermer();
      if (device.modelId === 'lk.WIFI-RGBWLight-D0006') {
        void echanger({ type: 'lire', veille: true }).catch(fermer);
      } else {
        const ping = { service: 'test', method: 'pingreq', seq: '123456', srcAddr: '123456', payload: {} };
        void ecrireSocket(socket, paquetAiDot(ping, cle, 2)).catch(fermer);
      }
    }, device.modelId === 'lk.WIFI-RGBWLight-D0006' ? 10_000 : 30_000);
    veille.unref();
  })();

  let file = Promise.resolve();
  function echanger(action) {
    const traitement = file.then(async () => {
      if (socket.destroyed) throw new Error('Connexion fermée');
      if (!action.veille) prolonger();
      const limite = setTimeout(fermer, delai);
      try {
        await prete;
        if (action.type !== 'lire') {
          dernierPush = null;
          await envoyer(requeteAction(device, userId, asc, action.attr, 'setDevAttrReq', ++numero));
          return;
        }
        // Un rapport complet reçu à l'instant peut éviter une interrogation.
        // Pour confirmer une commande, on exige un nouveau getDevAttrReq.
        if (action.depuisPush && dernierPush && maintenant() - dernierPush.date <= 1000) return dernierPush;
        const { capacites } = capacitesAiDot(device, device.attr ?? device.attributes ?? device);
        const attributs = ['OnOff', 'Dimming'];
        if (capacites.couleur || device.modelId === 'lk.WIFI-RGBWLight-D0006') attributs.push('RGBW');
        if (capacites.blanc || device.modelId === 'lk.WIFI-RGBWLight-D0006') attributs.push('CCT');
        const requete = requeteAction(device, userId, asc, attributs, 'getDevAttrReq', ++numero);
        const date = maintenant();
        const resultat = new Promise((resolve, reject) => { attente = { seq: requete.seq, resolve, reject }; });
        const [, attr] = await Promise.all([envoyer(requete), resultat]);
        return { attr, date };
      } catch (e) {
        fermer();
        throw e;
      } finally {
        clearTimeout(limite);
        attente = null;
      }
    });
    file = traitement.catch(() => {});
    return traitement;
  }
  return { echanger, fermer, get fermee() { return socket.destroyed; } };
}

export function creerTransportAiDot({ port = 10000, delai = 3500, connecter = net.createConnection, maintenant = Date.now } = {}) {
  const sessions = new Map();
  return async (ip, device, utilisateur, action) => {
    let session = sessions.get(device.id);
    const cle = device.aesKey?.[0];
    if (!session || session.ip !== ip || session.cle !== cle || session.motDePasse !== device.password || session.utilisateur !== utilisateur || session.canal.fermee) {
      session?.canal.fermer();
      session = { ip, cle, motDePasse: device.password, utilisateur, canal: ouvrirSession(ip, device, utilisateur, { port, delai, connecter, maintenant }) };
      sessions.set(device.id, session);
      // La taille reste bornée même lorsque l'inventaire change.
      if (sessions.size > 40) {
        const [ancien, entree] = sessions.entries().next().value;
        entree.canal.fermer();
        sessions.delete(ancien);
      }
    }
    return session.canal.echanger(action);
  };
}
