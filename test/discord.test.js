import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { creerPasserelle } from '../server/discord/index.js';

const jeton = 'jeton-fictif-reserve-aux-tests';

function faussePasserelle() {
  const connexions = [];
  const journal = [];
  const taches = new Map();
  const client = creerPasserelle({
    jeton,
    journal: (message) => journal.push(message),
    ouvrir(url) {
      const socket = new EventTarget();
      socket.url = String(url);
      socket.trames = [];
      socket.send = (texte) => socket.trames.push(JSON.parse(texte));
      socket.close = (code) => { socket.fermeture = code; };
      socket.recoit = (op, d, autres) => socket.dispatchEvent(new MessageEvent('message', {
        data: JSON.stringify({ op, d, ...autres }),
      }));
      connexions.push(socket);
      return socket;
    },
    hasard: () => 0.5,
    planifier(fn, delai) {
      const id = Symbol();
      taches.set(id, { fn, delai });
      return id;
    },
    annuler: (id) => taches.delete(id),
  });
  function avancer(delai) {
    const tache = [...taches].find(([, entree]) => entree.delai === delai);
    assert.ok(tache, `Minuterie de ${delai} ms attendue`);
    taches.delete(tache[0]);
    tache[1].fn();
  }
  return { client, connexions, journal, taches, avancer };
}

test('Gateway : identification, heartbeat, ACK et reprise avec la dernière séquence', () => {
  const { client, connexions, taches, avancer } = faussePasserelle();
  client.demarrer();
  client.demarrer();
  assert.equal(connexions.length, 1);
  const [premiere] = connexions;
  assert.equal(premiere.url, 'wss://gateway.discord.gg/?v=10&encoding=json');
  premiere.recoit(10, { heartbeat_interval: 4000 });
  assert.equal(premiere.trames[0].op, 2);
  assert.equal(premiere.trames[0].d.intents, 0);
  assert.equal(premiere.trames[0].d.token, jeton);
  avancer(2000);
  assert.deepEqual(premiere.trames.at(-1), { op: 1, d: null });
  premiere.recoit(11);
  premiere.recoit(0, { session_id: 'session-test', resume_gateway_url: 'wss://gateway-test.discord.gg' }, { s: 7, t: 'READY' });
  premiere.recoit(0, {}, { s: 9, t: 'EVENEMENT' });
  premiere.recoit(1);
  assert.deepEqual(premiere.trames.at(-1), { op: 1, d: 9 });
  avancer(4000);
  assert.equal(premiere.fermeture, 4000);
  avancer(1500);
  const reprise = connexions[1];
  assert.equal(reprise.url, 'wss://gateway-test.discord.gg/?v=10&encoding=json');
  reprise.recoit(10, { heartbeat_interval: 4000 });
  assert.deepEqual(reprise.trames[0], { op: 6, d: { token: jeton, session_id: 'session-test', seq: 9 } });
  client.arreter();
  assert.equal(reprise.fermeture, 1000);
  assert.equal(taches.size, 0);
});

test('Gateway : URL de reprise filtrée, session invalide et fermeture fatale', () => {
  const { client, connexions, journal, taches, avancer } = faussePasserelle();
  client.demarrer();
  const [premiere] = connexions;
  premiere.recoit(10, { heartbeat_interval: 4000 });
  premiere.recoit(0, { session_id: 'session-test', resume_gateway_url: 'wss://discord.gg.invalid/' }, { s: 4, t: 'READY' });
  premiere.recoit(7);
  avancer(1500);
  assert.equal(connexions[1].url, premiere.url);
  connexions[1].recoit(10, { heartbeat_interval: 4000 });
  assert.equal(connexions[1].trames[0].op, 6);
  connexions[1].recoit(9, false);
  avancer(3000);
  connexions[2].recoit(10, { heartbeat_interval: 4000 });
  assert.equal(connexions[2].trames[0].op, 2);
  const fermeture = new Event('close');
  Object.assign(fermeture, { code: 4004, reason: jeton });
  connexions[2].dispatchEvent(fermeture);
  assert.equal(taches.size, 0);
  assert.ok(journal.length > 0);
  assert.ok(journal.every((message) => !message.includes(jeton)));
});

test('WebSocket natif de Node 22 contre un faux serveur Gateway sur la boucle locale', { timeout: 3000 }, async (t) => {
  const serveur = createServer();
  let connexion;
  let client;
  t.after(() => {
    client?.arreter();
    connexion?.destroy();
    serveur.close();
  });

  const identification = new Promise((resoudre, rejeter) => {
    serveur.once('upgrade', (requete, socket, reste) => {
      connexion = socket;
      socket.on('error', rejeter);
      const accept = createHash('sha1')
        .update(requete.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);

      // Le faux serveur envoie Hello, puis lit une seule trame texte masquée du client.
      let tampon = reste;
      socket.on('data', (fragment) => {
        tampon = Buffer.concat([tampon, fragment]);
        if (tampon.length < 4) return;
        const longueur = tampon[1] & 127;
        const debutMasque = longueur === 126 ? 4 : 2;
        const taille = longueur === 126 ? tampon.readUInt16BE(2) : longueur;
        const debut = debutMasque + 4;
        if (tampon.length < debut + taille) return;
        try {
          assert.equal(tampon[0], 0x81);
          assert.ok(tampon[1] & 128);
          const trame = tampon.subarray(debut, debut + taille).map((octet, i) => octet ^ tampon[debutMasque + i % 4]);
          resoudre(JSON.parse(trame.toString()));
        } catch (erreur) {
          rejeter(erreur);
        }
      });
      const hello = Buffer.from(JSON.stringify({ op: 10, d: { heartbeat_interval: 4000 } }));
      socket.write(Buffer.concat([Buffer.from([0x81, hello.length]), hello]));
    });
  });
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  client = creerPasserelle({
    jeton, ouvrir: () => new WebSocket(`ws://127.0.0.1:${serveur.address().port}`),
  });
  client.demarrer();
  const trame = await identification;
  assert.equal(trame.op, 2);
  assert.equal(trame.d.token, jeton);
});
