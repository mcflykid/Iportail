import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { creerAiDot } from '../server/prive/sources/aidot.js';
import { creerTransportAiDot, dechiffrerAiDot, paquetAiDot } from '../server/prive/sources/aidot-tcp.js';

import { chiffrerDecouverte, lireDecouverte } from '../server/prive/sources/aidot-decouverte.js';

const ID = '0123456789abcdef0123456789abcdef';
const reponse = (donnees, statut = 200) => new Response(JSON.stringify(donnees), {
  status: statut, headers: { 'content-type': 'application/json' },
});

function scenarioAiDot({ expire = 3600, echecTcp = false, cloudSeulement = false, energie = null, cloud = {}, pieces = {}, local = { OnOff: 1, Dimming: 65, CCT: 4100, RGBW: 0x80402010 }, ip = '192.168.1.22' } = {}) {
  const appels = [], commandes = [], journaux = [];
  let maintenant = 1_800_000_000_000;
  let renouvellements = 0;
  const appeler = async (url, options = {}) => {
    const cible = new URL(url), corps = options.body ? JSON.parse(options.body) : null;
    appels.push({ chemin: cible.pathname + cible.search, headers: options.headers, corps });
    if (cible.pathname.endsWith('/users/loginWithFreeVerification')) return reponse({ id: 'uid-1', accessToken: 'jeton-test', refreshToken: 'renouvellement-test', expiresIn: expire });
    if (cible.pathname.endsWith('/users/refreshToken')) {
      renouvellements++;
      return reponse({ accessToken: 'jeton-renouvele', refreshToken: 'renouvellement-suivant', expiresIn: 3600 });
    }
    if (cible.pathname.endsWith('/energy') && energie) return reponse(energie);
    if (cible.pathname.endsWith('/houses')) return reponse([{ id: 'maison-1', isOwner: true, name: 'Maison',
      rooms: [{ id: 'chambre-1', name: 'Pièce fournisseur' }] }]);
    if (cible.pathname.endsWith('/devices')) return reponse([{
      id: ID, name: 'Lampe AiDot', type: 'light', online: true, productId: 'produit-1', roomId: 'chambre-1',
      aesKey: ['cle-appareil-16!'], password: 'mot-de-passe-appareil', simpleVersion: '2', ...cloud,
    }]);
    if (cible.pathname.endsWith('/products/produit-1')) return reponse([{
      id: 'produit-1', serviceModules: [
        { identity: 'control.light.rgbw' },
        { identity: 'control.light.cct', properties: [{ minValue: '2200', maxValue: '6500' }] },
      ],
    }]);
    throw new Error('Route inattendue');
  };
  const tcp = async (ip, device, userId, action) => {
    const info = { ip, device, userId, action };
    commandes.push(info);
    if (echecTcp) throw new Error('panne TCP confidentielle');
    if (info.action.type === 'lire') return typeof local === 'function' ? local() : local;
    return { ack: { code: 200 } };
  };
  const env = {
    AIDOT_USERNAME: 'compte-test', AIDOT_PASSWORD: 'mot-de-passe-test', AIDOT_COUNTRY: 'FR',
    AIDOT_REGION: 'eu', AIDOT_URL: 'https://prod-eu-api.arnoo.com/v35',
    AIDOT_ADRESSES: JSON.stringify({ [ID]: ip }),
    AIDOT_PIECES: JSON.stringify(pieces),
  };
  return { pilote: creerAiDot(env, { appelerHttp: appeler, echangeTcp: tcp, cloudSeulement, maintenant: () => maintenant, journal: (m) => journaux.push(m) }),
    appels, commandes, journaux, renouvellements: () => renouvellements, avancer: (ms) => { maintenant += ms; } };
}

test('AiDot découvre les lampes cloud et lit leur état sur TCP local', async () => {
  const { pilote, appels, commandes } = scenarioAiDot();
  const lampes = await pilote.lampes();
  assert.equal(lampes.length, 1);
  assert.deepEqual({ id: lampes[0].id, nom: lampes[0].nom, etat: lampes[0].etat, luminosite: lampes[0].luminosite, kelvin: lampes[0].kelvin }, {
    id: `aidot:${ID}`, nom: 'Lampe AiDot', etat: 'on', luminosite: 65,
    kelvin: { min: 2200, max: 6500, actuel: 4100 },
  });
  assert.deepEqual(lampes[0].capacites, { luminosite: true, blanc: true, couleur: true });
  assert.equal(commandes[0].ip, '192.168.1.22');
  assert.ok(appels.some((a) => a.chemin.endsWith('/houses')));
  assert.ok(appels.some((a) => a.chemin.endsWith('/devices?houseId=maison-1')));
});

test('AiDot applique la pièce locale à la lampe ciblée et garde la pièce fournisseur pour la remise à zéro', async () => {
  const { pilote } = scenarioAiDot({ pieces: { [ID]: 'Pièce personnalisée' } });
  const [lampe] = await pilote.lampes();
  assert.equal(lampe.piece, 'Pièce personnalisée');
  const [inventaire] = await pilote.decouvrir();
  assert.equal(inventaire.piece, 'Pièce fournisseur');
  const fournisseur = scenarioAiDot();
  assert.equal((await fournisseur.pilote.lampes())[0].piece, 'Pièce fournisseur');
});

test('AiDot renouvelle les jetons en mémoire et transmet une commande sans exposer le secret', async () => {
  const s = scenarioAiDot();
  await s.pilote.lampes();
  s.avancer(3_600_000);
  await s.pilote.lampes();
  await s.pilote.commander(`aidot:${ID}`, 'blanc', 5200);
  assert.equal(s.renouvellements(), 1);
  assert.equal(s.commandes.at(-1).action.attr.CCT, 5200);
  assert.ok(s.appels.every((a) => !JSON.stringify(a).includes('mot-de-passe-test')));
  assert.ok(s.journaux.every((j) => !String(j).includes('mot-de-passe')));
});

test('AiDot refuse les adresses LAN non RFC1918 et rend les erreurs génériques', async () => {
  const { pilote, journaux } = scenarioAiDot({ echecTcp: true });
  const lampes = await pilote.lampes();
  assert.equal(lampes[0].etat, 'indisponible');
  assert.ok(journaux.every((j) => !String(j).includes('panne TCP confidentielle')));
  const mauvaiseAdresse = scenarioAiDot({ ip: '169.254.169.254' });
  const resultat = await mauvaiseAdresse.pilote.lampes();
  assert.equal(resultat.length, 1);
  assert.equal(resultat[0].etat, 'indisponible');
  assert.equal(mauvaiseAdresse.commandes.length, 0);
});

test('le transport AES écoute les rapports et confirme les lectures sur la même connexion', async () => {
  const cle = '0123456789abcdef', actions = [];
  let connexions = 0, maintenant = 100, socket;
  function recevoir(message) {
    const paquet = paquetAiDot(message, cle);
    socket.emit('data', paquet.subarray(0, 3));
    socket.emit('data', paquet.subarray(3));
  }
  const connecter = ({ host, port }) => {
    assert.equal(host, '192.168.1.22');
    assert.equal(port, 10000);
    connexions++;
    socket = Object.assign(new EventEmitter(), {
      destroyed: false,
      unref() {},
      destroy() {
        if (this.destroyed) return;
        this.destroyed = true;
        this.emit('close');
      },
      write(paquet, finir) {
        assert.equal(paquet.readUInt16BE(0), 0x1eed);
        assert.equal(paquet.readUInt32BE(4), paquet.length - 8);
        const message = dechiffrerAiDot(paquet.subarray(8), cle);
        actions.push(message);
        if (message.method === 'loginReq') recevoir({ ack: { code: 200 }, payload: { ascNumber: 4 } });
        if (message.method === 'getDevAttrReq') {
          recevoir({ method: 'getDevAttrRsp', seq: 'obsolet', payload: { attr: { OnOff: 1 } } });
          recevoir({ method: 'getDevAttrRsp', seq: message.seq, payload: { devId: 'autre', attr: { OnOff: 1 } } });
          recevoir({ method: 'getDevAttrRsp', seq: message.seq, payload: { devId: ID, ascNumber: 5, attr: { OnOff: 0, Dimming: 40, CCT: 3000 } } });
        }
        finir();
      },
    });
    queueMicrotask(() => socket.emit('connect'));
    return socket;
  };
  const echanger = creerTransportAiDot({ connecter, maintenant: () => maintenant });
  const device = { id: ID, password: 'local-device-secret', aesKey: [cle], product: { serviceModules: [{ identity: 'control.light.cct' }] } };
  try {
    assert.deepEqual(await echanger('192.168.1.22', device, 'user-1', { type: 'lire' }), {
      attr: { OnOff: 0, Dimming: 40, CCT: 3000 }, date: 100,
    });
    maintenant++;
    recevoir({ method: 'devAttrReport', payload: { devId: ID, attr: { OnOff: 1 } } });
    await new Promise(setImmediate);
    assert.deepEqual(await echanger('192.168.1.22', device, 'user-1', { type: 'lire', depuisPush: true }),
      { attr: { OnOff: 1 }, date: 101 });
    assert.equal(actions.length, 2);
    await echanger('192.168.1.22', device, 'user-1', { type: 'commander', attr: { OnOff: 0 } });
    assert.equal((await echanger('192.168.1.22', device, 'user-1', { type: 'lire' })).attr.OnOff, 0);
    assert.equal(connexions, 1);
    assert.equal(actions[0].payload.password, 'local-device-secret');
    assert.deepEqual(actions[1].payload.attr, ['OnOff', 'Dimming', 'CCT']);
    assert.equal(actions[2].method, 'setDevAttrReq');
    assert.deepEqual(actions[2].payload.attr, { OnOff: 0 });
    assert.notEqual(actions[1].seq, actions[3].seq);
    socket.destroy();
    await echanger('192.168.1.22', device, 'user-1', { type: 'lire' });
    assert.equal(connexions, 2);
  } finally { socket?.destroy(); }
});

test('la découverte associe uniquement un appareil inventorié à l’émetteur IPv4 privé', () => {
  const message = { service: 'device', method: 'devDiscoveryRsp', ack: { code: 200 },
    payload: { devId: ID, ip: '127.0.0.1' } };
  const octets = chiffrerDecouverte(message);
  assert.deepEqual(lireDecouverte(octets, '192.168.1.22', new Set([ID])), [ID, '192.168.1.22']);
  assert.equal(lireDecouverte(octets, '127.0.0.1', new Set([ID])), null);
  assert.equal(lireDecouverte(octets, '192.168.1.22', new Set(['autre'])), null);
  assert.equal(lireDecouverte(Buffer.alloc(4097), '192.168.1.22', new Set([ID])), null);
});

test('la recette découverte seule ignore les adresses configurées et ne renvoie aucune clé', async () => {
  const { pilote, commandes } = scenarioAiDot({ cloudSeulement: true });
  const resultat = await pilote.decouvrir();
  assert.deepEqual(resultat, [{ id: ID, nom: 'Lampe AiDot', produit: 'produit-1', adresseRenseignee: true, piece: 'Pièce fournisseur' }]);
  assert.equal(commandes.length, 0);
  assert.doesNotMatch(JSON.stringify(resultat), /jeton|cle-appareil|mot-de-passe|192\.168/);
});

test('AiDot lit les puissances de sa maison, les borne et les garde six heures', async () => {
  const s = scenarioAiDot({ energie: [{ deviceId: ID, workingPower: 230, standbyPower: '0.5' },
    { deviceId: 'autre-lampe', workingPower: 42, standbyPower: 0 }] });
  assert.deepEqual([...await s.pilote.puissances()], [[`aidot:${ID}`, { marche: 200, veille: 0.5 }]]);
  const lectures = () => s.appels.filter((a) => a.chemin.endsWith('/energy?houseId=maison-1'));
  assert.equal(lectures()[0].headers.Token, 'jeton-test');
  s.avancer(6 * 3600_000 - 1);
  await s.pilote.puissances();
  assert.equal(lectures().length, 1);
  s.avancer(1);
  await s.pilote.puissances();
  assert.equal(lectures().length, 2);
  assert.equal((await scenarioAiDot().pilote.puissances()).size, 0);
});

test('AiDot donne la priorité à une lampe locale éteinte face à un cloud allumé', async () => {
  const { pilote } = scenarioAiDot({ cloud: { attr: { OnOff: 1 }, lastUpdate: 1_800_000_000 }, local: { OnOff: 0 } });
  assert.equal((await pilote.lampes())[0].etat, 'off');
});

test('AiDot écarte un état cloud hors ligne, ambigu ou périmé', async () => {
  for (const cloud of [
    { online: false, lastUpdate: 1_800_000_000 },
    { lastUpdate: 1_799_999_900 },
    { lastUpdate: '2027-01-15 08:00:00' },
    { lastUpdate: 1_800_000_001 },
  ]) {
    const { pilote } = scenarioAiDot({ echecTcp: true, cloud: { attr: { OnOff: 1 }, ...cloud } });
    assert.equal((await pilote.lampes())[0].etat, 'indisponible');
  }
});

test('AiDot expose la date du relevé cloud récent et ne la rafraîchit pas en relisant le cache', async () => {
  const s = scenarioAiDot({ echecTcp: true, cloud: { attr: { OnOff: 1 }, lastUpdate: 1_799_999_999 } });
  assert.equal((await s.pilote.lampes())[0].observeLe, 1_799_999_999_000);
  s.avancer(16_000);
  assert.equal((await s.pilote.lampes())[0].etat, 'indisponible');
});
