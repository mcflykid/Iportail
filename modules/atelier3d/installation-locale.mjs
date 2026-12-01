import { createHash } from 'node:crypto';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { chmod, lstat, mkdir, rmdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export function socketInstallation(dossierDonnees) {
  const reference = createHash('sha256').update(resolve(dossierDonnees)).digest('hex').slice(0, 24);
  return join('/tmp', 'iportail-mqtt-' + reference, 's');
}

async function verifierSocket(chemin) {
  const [dossier, socket] = await Promise.all([lstat(dirname(chemin)), lstat(chemin)]);
  if (!dossier.isDirectory() || (dossier.mode & 0o777) !== 0o700 || dossier.uid !== process.getuid() ||
      !socket.isSocket() || socket.uid !== process.getuid()) throw new Error('Canal local invalide');
}

async function effacerSocketInactif(chemin) {
  try { await verifierSocket(chemin); }
  catch (e) { if (e.code === 'ENOENT') return; throw e; }
  const inactif = await new Promise((ok, echec) => {
    const client = connect(chemin);
    client.setTimeout(1000, () => client.destroy(new Error('Canal local occupé')));
    client.once('connect', () => { client.destroy(); ok(false); });
    client.once('error', e => e.code === 'ECONNREFUSED' ? ok(true) : echec(e));
  });
  if (!inactif) throw new Error('Canal local déjà actif');
  await unlink(chemin);
}

export async function ouvrirInstallationLocale(dossierDonnees, installer) {
  const chemin = socketInstallation(dossierDonnees), dossier = dirname(chemin);
  try { await mkdir(dossier, { mode: 0o700 }); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
  const info = await lstat(dossier);
  if (!info.isDirectory() || (info.mode & 0o777) !== 0o700 || info.uid !== process.getuid()) {
    throw new Error('Canal local invalide');
  }
  await effacerSocketInactif(chemin);
  const serveur = createServer({ maxHeaderSize: 1024, requestTimeout: 2000, headersTimeout: 2000 }, async (req, res) => {
    res.setHeader('Connection', 'close');
    if (req.method !== 'POST' || req.url !== '/installer' || req.headers['transfer-encoding'] ||
        Number(req.headers['content-length'] || 0) !== 0) {
      res.writeHead(400).end();
      return;
    }
    try { res.writeHead(await installer()).end(); }
    catch { res.writeHead(503).end(); }
  });
  await new Promise((ok, echec) => {
    serveur.once('error', echec);
    serveur.listen(chemin, () => { serveur.off('error', echec); ok(); });
  });
  serveur.unref();
  const fermer = async () => {
    await new Promise(ok => serveur.close(ok));
    await rmdir(dossier).catch(() => {});
  };
  try { await chmod(chemin, 0o600); }
  catch (e) { await fermer(); throw e; }
  return fermer;
}

export async function demanderInstallationLocale(dossierDonnees) {
  const socketPath = socketInstallation(dossierDonnees);
  await verifierSocket(socketPath);
  return new Promise((ok, echec) => {
    const req = request({ socketPath, path: '/installer', method: 'POST', agent: false, signal: AbortSignal.timeout(90_000) },
      res => { res.resume(); res.once('end', () => ok(res.statusCode)); res.once('error', echec); });
    req.once('error', echec).end();
  });
}
