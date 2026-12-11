// Capacités étroites d’installation locale et de fichiers éphémères pour les modules privés.
import { createHash } from 'node:crypto';
import { constants, lstatSync, unlinkSync, writeSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, open, rm, rmdir, unlink } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { dirname, join, relative as relativePath, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { cheminsDonnees } from '../chemins-donnees.js';
import { confirmerAssociation, dissocierCompte, etatDissociation } from '../stockage/dissociation-atelier3d.js';
import { cheminsMateriel, migrerMateriel } from './reprise-materiel-atelier.js';
import { CERTIFICATS_MQTT } from './coffre-materiel-atelier3d.js';

const COMPOSANT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const LIMITE_TEMPORAIRE = 8 * 1024 * 1024;
const refuser = () => Object.assign(new Error('Accès temporaire refusé.'), { code: 'OUTIL_REFUSE' });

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

async function ouvrirCanal(dossierDonnees, installer) {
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

async function creerEspaceTemporaire() {
  const prefixe = join(tmpdir(), 'atelier3d-');
  // Sur macOS, sockaddr_un réserve 104 octets, terminateur compris.
  const racine = await mkdtemp(Buffer.byteLength(prefixe + 'XXXXXX/s') >= 104 ? '/tmp/atelier3d-' : prefixe);
  await chmod(racine, 0o700);
  function decouper(chemin = '') {
    if (typeof chemin !== 'string' || chemin.length > 300) throw refuser();
    if (!chemin) return [];
    const parties = chemin.split('/');
    if (parties.some(p => !COMPOSANT.test(p))) throw refuser();
    return parties;
  }
  async function parent(parties, creer) {
    const infoRacine = await lstat(racine);
    if (!infoRacine.isDirectory() || infoRacine.isSymbolicLink() || infoRacine.uid !== process.getuid() || (infoRacine.mode & 0o777) !== 0o700) {
      throw refuser();
    }
    let courant = racine;
    for (const partie of parties) {
      courant = join(courant, partie);
      try {
        const info = await lstat(courant);
        if (info.isSymbolicLink() || !info.isDirectory()) throw refuser();
      } catch (e) {
        if (e.code !== 'ENOENT' || !creer) throw e.code === 'ENOENT' ? refuser() : e;
        try { await mkdir(courant, { mode: 0o700 }); } catch { throw refuser(); }
      }
    }
    return courant;
  }
  let ferme = false, temoin;
  const verifierOuvert = () => { if (ferme) throw refuser(); };
  return Object.freeze({
    async chemin(chemin = '') {
      verifierOuvert();
      const parties = decouper(chemin);
      const dossier = await parent(parties.slice(0, -1), false);
      const cible = join(dossier, parties.at(-1) ?? '');
      try {
        const info = await lstat(cible);
        if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()) || (info.isFile() && info.nlink !== 1)) throw refuser();
      }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
      return cible;
    },
    async stat() { verifierOuvert(); return lstat(racine); },
    async creerDossier(chemin) {
      verifierOuvert();
      const parties = decouper(chemin);
      if (!parties.length) throw refuser();
      await parent(parties, true);
    },
    async ecrire(chemin, donnees) {
      verifierOuvert();
      const parties = decouper(chemin);
      if (!parties.length) throw refuser();
      const contenu = typeof donnees === 'string' ? Buffer.from(donnees) : donnees;
      if (!Buffer.isBuffer(contenu) || contenu.length > LIMITE_TEMPORAIRE) throw refuser();
      const dossier = await parent(parties.slice(0, -1), true);
      let fichier;
      try {
        fichier = await open(join(dossier, parties.at(-1)), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
        await fichier.writeFile(contenu);
        await fichier.sync();
      } catch (e) { throw e.code === 'EEXIST' ? refuser() : e; }
      finally { await fichier?.close(); }
    },
    async creerTemoinEcriture() {
      verifierOuvert();
      const chemin = join(await parent([], false), 'quota');
      temoin = await open(chemin, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      const etats = [Buffer.from('0'), Buffer.from('1')];
      return { chemin, autoriser(actif) {
        if (writeSync(temoin.fd, etats[Number(actif)], 0, 1, 0) !== 1) throw refuser();
      } };
    },
    async fermer() {
      if (ferme) return;
      ferme = true;
      try { await temoin?.close(); }
      finally { await rm(racine, { recursive: true, force: true }); }
    },
  });
}

export function creerInstallationModule(dossierDonnees) {
  return Object.freeze({ ouvrir: (installer) => {
    if (typeof installer !== 'function') throw refuser();
    return ouvrirCanal(dossierDonnees, installer);
  }, creerTemporaire: creerEspaceTemporaire, supprimerMaterielHistorique(type, attendu) {
    let cible;
    const chemins = cheminsDonnees(dossierDonnees);
    if (type === 'profil') cible = chemins.atelierClient;
    else if (typeof type === 'string' && type.startsWith('mqtt:') && Object.hasOwn(CERTIFICATS_MQTT, type.slice(5))) {
      cible = join(chemins.atelierMqtt, CERTIFICATS_MQTT[type.slice(5)]);
    }
    if (!cible || !attendu || attendu.nlink !== 1) throw refuser();
    const racine = resolve(dossierDonnees);
    const relatif = relativePath(racine, cible).split(sep);
    if (relatif.some((p) => !p || p === '..')) throw refuser();
    let dossier = racine;
    const parents = [lstatSync(racine)];
    if (!parents[0].isDirectory() || parents[0].isSymbolicLink()) throw refuser();
    for (const partie of relatif.slice(0, -1)) {
      dossier = join(dossier, partie);
      const info = lstatSync(dossier);
      if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o022)) throw refuser();
      parents.push(info);
    }
    const info = lstatSync(cible);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 ||
        ['dev', 'ino', 'size', 'mode', 'nlink', 'ctimeMs', 'mtimeMs'].some((cle) => info[cle] !== attendu[cle])) throw refuser();
    dossier = racine;
    for (const [i, partie] of relatif.slice(0, -1).entries()) {
      dossier = join(dossier, partie);
      const courant = lstatSync(dossier);
      if (!courant.isDirectory() || courant.isSymbolicLink() || courant.dev !== parents[i + 1].dev || courant.ino !== parents[i + 1].ino) throw refuser();
    }
    unlinkSync(cible);
  } });
}

// L’Atelier reçoit son volume et ses montages, sans référence au dossier de données du portail.
export function creerInstallationAtelier(dossier, env, coffre) {
  const installation = creerInstallationModule(dossier);
  const chemins = cheminsMateriel(dossier, env);
  return Object.freeze({
    ouvrir: installation.ouvrir, creerTemporaire: installation.creerTemporaire,
    volume: resolve(chemins.atelier),
    montages: Object.freeze({ clientMonte: chemins.clientMonte, mqttMonte: chemins.mqttMonte }),
    reprendreMateriel: () => migrerMateriel(chemins, coffre.materielAtelier3d, installation),
    etatCompte: () => etatDissociation(dossier),
    confirmerCompte: dansCoffre => confirmerAssociation(dossier, dansCoffre),
    dissocierCompte: arreter => dissocierCompte(dossier, { arreter, effacerCoffre: coffre.compteAtelier3d.effacer }),
  });
}
