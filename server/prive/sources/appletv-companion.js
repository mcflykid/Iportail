import { setTimeout as attendre } from 'node:timers/promises';
import { archiveInsertion, identifiantClavier } from './appletv-texte.js';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { chiffrer, dechiffrer, verifierAppairage } from './appletv-hap.js';
import { decoderOpack, encoderOpack, LIMITE_OPACK } from './appletv-opack.js';

const LIMITE_TRAME = LIMITE_OPACK + 16;
const LIMITE_SESSION = 512 * 1024;
const SERVICE = 'com.apple.tvremoteservices';
const TRAME_OPACK = 8;
const REPONSE_VERIFICATION = 6;
const VOLUME = 0x100;

export const erreurCompanion = () => new Error('Apple TV Companion indisponible');
const dictionnaire = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !Buffer.isBuffer(v);
const uint32 = (n) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
function nonceCompanion(compteur) {
  // Contrairement aux nonces HAP, le compteur Companion commence au premier octet.
  const nonce = Buffer.alloc(12);
  nonce.writeUInt32LE(compteur);
  return nonce;
}

function ouvrirTransport(socket) {
  const flux = socket[Symbol.asyncIterator]();
  let reste = Buffer.alloc(0), total = 0;
  let cles, envoi = 0, reception = 0;
  async function lire(taille) {
    const octets = Buffer.alloc(taille);
    let position = 0;
    while (position < taille) {
      if (!reste.length) {
        const { value, done } = await flux.next();
        if (done || !Buffer.isBuffer(value) || (total += value.length) > LIMITE_SESSION) throw erreurCompanion();
        reste = value;
      }
      const nombre = Math.min(taille - position, reste.length);
      reste.copy(octets, position, 0, nombre);
      reste = reste.subarray(nombre);
      position += nombre;
    }
    return octets;
  }
  return {
    chiffrerAvec(c) { cles = c; },
    envoyer(type, message) {
      const octets = encoderOpack(message);
      const entete = Buffer.from([type, 0, 0, 0]);
      entete.writeUIntBE(octets.length + (cles ? 16 : 0), 1, 3);
      const contenu = cles ? chiffrer(cles.envoi, nonceCompanion(envoi++), octets, entete) : octets;
      socket.write(Buffer.concat([entete, contenu]));
    },
    async recevoir(type) {
      for (;;) {
        const entete = await lire(4);
        const taille = entete.readUIntBE(1, 3);
        if (entete[0] === 1 && taille === 0) continue; // NoOp
        if (entete[0] !== type || !taille || taille > LIMITE_TRAME) throw erreurCompanion();
        const contenu = await lire(taille);
        const clair = cles ? dechiffrer(cles.reception, nonceCompanion(reception++), contenu, entete) : contenu;
        const message = decoderOpack(clair);
        if (!dictionnaire(message)) throw erreurCompanion();
        return message;
      }
    },
  };
}

export async function avecSessionCompanion(configuration, connecter, executer, delaiMs = 4000) {
  const { host, port, family, identifiants } = configuration;
  const socket = connecter({ host, port, family });
  const delai = setTimeout(() => socket.destroy(erreurCompanion()), delaiMs);
  try {
    const transport = ouvrirTransport(socket);
    const cles = await verifierAppairage((type, message) => {
      transport.envoyer(type, { ...message, _x: randomInt(65536) });
      return transport.recevoir(REPONSE_VERIFICATION);
    }, identifiants);
    transport.chiffrerAvec(cles);

    let xid = randomInt(65536), etatPousse, volume = false;
    async function requete(nom, contenu = {}) {
      const x = xid++;
      transport.envoyer(TRAME_OPACK, { _i: nom, _t: 2, _c: contenu, _x: x });
      for (;;) {
        const message = await transport.recevoir(TRAME_OPACK);
        if (message._t === 3 && message._x === x) {
          if (Object.hasOwn(message, '_em') || message._ec) return null;
          return dictionnaire(message._c) ? message._c : {};
        }
        if (message._t !== 1 || !dictionnaire(message._c)) continue;
        if (message._i === '_iMC' && uint32(message._c._mcF)) volume = Boolean(message._c._mcF & VOLUME);
        if (['SystemStatus', 'TVSystemStatus'].includes(message._i) && [1, 2, 3, 4].includes(message._c.state)) {
          etatPousse = message._c.state;
        }
      }
    }

    // Identité stable du contrôleur pour les événements push, sans dépendre d'une interface réseau.
    const identite = createHash('sha256').update(identifiants.client).digest().subarray(0, 6);
    identite[0] = (identite[0] & 0xfc) | 2;
    const identifiant = identite.toString('hex');
    const info = await requete('_systemInfo', { _bf: 0, _cf: 512, _clFl: 128, _i: identifiant,
      _idsID: identifiants.client, _pubID: identifiant.match(/../g).join(':'), _sf: 256, _sv: '170.18',
      model: 'iPhone14,3', name: 'Iportail' });
    if (!info) throw erreurCompanion();
    const local = randomBytes(4).readUInt32LE();
    const distante = await requete('_sessionStart', { _srvT: SERVICE, _sid: local });
    if (!uint32(distante?._sid)) throw erreurCompanion();

    const session = {
      async lire() {
        await requete('TVRCSessionStart', { ProtocolVersionKey: '1.2' });
        transport.envoyer(TRAME_OPACK, { _i: '_interest', _t: 1, _x: xid++,
          _c: { _regEvents: ['_iMC', 'SystemStatus', 'TVSystemStatus'] } });
        const state = (await requete('FetchAttentionState'))?.state;
        return () => {
          const valeur = etatPousse ?? state;
          return { etat: valeur === 1 ? 'veille' : [2, 3, 4].includes(valeur) ? 'allumee' : 'inconnu', telecommande: true, volume };
        };
      },
      async alimentation(code) {
        if (!await requete('_hidC', { _hBtS: 2, _hidC: code })) throw erreurCompanion();
      },
      async texte(texte) {
        await requete('TVRCSessionStart', { ProtocolVersionKey: '1.2' });
        const reponse = await requete('_tiStart');
        try {
          const uuid = identifiantClavier(reponse?._tiD);
          if (!uuid) return false;
          transport.envoyer(TRAME_OPACK, { _i: '_tiC', _t: 1, _x: xid++,
            _c: { _tiV: 1, _tiD: archiveInsertion(uuid, texte) } });
          return true;
        } finally {
          // Le clavier se ferme aussi à la fermeture de la session Companion.
          await requete('_tiStop').catch(() => {});
        }
      },
      async touche(code, longue = false) {
        const appui = await requete('_hidC', { _hBtS: 1, _hidC: code });
        if (longue && appui) await attendre(1000);
        // Même si l’appui a été refusé, on envoie le relâchement sur cette session.
        const relachement = await requete('_hidC', { _hBtS: 2, _hidC: code });
        if (!appui || !relachement) throw erreurCompanion();
      },
    };
    const resultat = await executer(session);
    // La fermeture TCP est aussi une fin de session. Une absence d'accusé
    // de fermeture ne doit pas inciter à rejouer une touche déjà transmise.
    try {
      await requete('_sessionStop', { _srvT: SERVICE, _sid: (BigInt(distante._sid) << 32n) | BigInt(local) });
    } catch { /* La socket a été coupée ou a atteint son délai total. */ }
    return resultat;
  } finally {
    clearTimeout(delai);
    socket.destroy();
  }
}
