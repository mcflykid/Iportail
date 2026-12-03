import { Duplex } from 'node:stream';
import { request } from 'node:http';


export function viaMemoire(serveur, chemin, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const extremite = (autre) => new Duplex({
      read() {},
      write(octets, encodage, fini) { autre().push(Buffer.from(octets)); fini(); },
      final(fini) { autre().push(null); fini(); },
      destroy(erreur, fini) { if (!autre().destroyed) autre().push(null); fini(erreur); },
    });
    const client = extremite(() => local);
    const local = extremite(() => client);
    for (const socket of [local, client]) {
      socket.setTimeout = () => socket;
      socket.setNoDelay = () => socket;
      socket.setKeepAlive = () => socket;
    }
    Object.defineProperty(local, 'remoteAddress', { value: '127.0.0.1' });
    serveur.emit('connection', local);
    const req = request({
      host: '127.0.0.1', port: 18081, path: chemin, method,
      headers: { ...headers, connection: 'close', ...(body && { 'Content-Length': Buffer.byteLength(body) }) },
      createConnection: () => client,
    }, (res) => {
      const blocs = [];
      res.on('data', (bloc) => blocs.push(bloc));
      res.on('error', reject);
      res.on('end', () => resolve({ statut: res.statusCode, entetes: res.headers, corps: Buffer.concat(blocs) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
