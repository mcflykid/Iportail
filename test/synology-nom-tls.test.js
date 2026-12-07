// #730 : les baies Synology passent par creerSources, qui ne transmettait pas SYNOLOGY_NOM_TLS au lecteur DSM.
// NAS fictif joint par son adresse IP : le certificat ne nomme que synology.example.test.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const NOM = 'synology.example.test';

test('les baies Synology vérifient le certificat avec SYNOLOGY_NOM_TLS quand le NAS est joint par IP', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-synology-nom-tls-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cle = join(dossier, 'cle.pem'), certificat = join(dossier, 'certificat.pem');
  const fabrication = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=' + NOM, '-addext', 'subjectAltName=DNS:' + NOM, '-keyout', cle, '-out', certificat], { stdio: 'ignore' });
  if (fabrication.error?.code === 'ENOENT') return t.skip('OpenSSL absent');
  assert.equal(fabrication.status, 0);
  const nomsTls = [];
  const serveur = createServer({ cert: await readFile(certificat), key: await readFile(cle) }, (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.endsWith('/auth.cgi') ? { success: true, data: { sid: 'session-fictive-tls' } }
      : { success: true, data: { disks: [{ id: 'sata1', name: 'Drive 1', model: 'Disque fictif', status: 'normal', temp: 35 }] } }));
  }).listen(0, '127.0.0.1');
  serveur.on('secureConnection', socket => nomsTls.push(socket.servername));
  t.after(() => { serveur.closeAllConnections(); return new Promise(resolve => serveur.close(resolve)); });
  await once(serveur, 'listening');

  const source = `import { creerSources } from ${JSON.stringify(new URL('../server/sources/index.js', import.meta.url).href)};\n` +
    `const sources = creerSources({ env: process.env, journal() {} });\n` +
    `try { const d = await sources.lire('disques', 'synology'); process.exitCode = d?.demo === false && d.baies?.length === 1 ? 0 : 13; }\n` +
    `catch (e) { let c = e; while (c && c.code !== 'ERR_TLS_CERT_ALTNAME_INVALID') c = c.cause; process.exitCode = c ? 11 : 12; }`;
  async function lancer(nom) {
    const enfant = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: 'ignore', env: {
      PATH: process.env.PATH, NODE_EXTRA_CA_CERTS: certificat,
      SYNOLOGY_URL: 'https://127.0.0.1:' + serveur.address().port,
      SYNOLOGY_USERNAME: 'compte-fictif', SYNOLOGY_PASSWORD: 'mot-de-passe-fictif',
      ...(nom && { SYNOLOGY_NOM_TLS: nom }),
    } });
    const [code] = await once(enfant, 'exit');
    return code;
  }
  assert.equal(await lancer(NOM), 0, 'le nom TLS déclaré permet de lire les baies');
  assert.equal(nomsTls.at(-1), NOM, 'la connexion envoie le nom déclaré en SNI');
  // La vérification reste stricte : sans nom ou avec un autre nom, le certificat est refusé.
  assert.notEqual(await lancer(null), 0, 'sans nom TLS, le certificat ne correspond pas à l’adresse IP');
  assert.notEqual(await lancer('autre.example.test'), 0, 'un nom absent du certificat est refusé');
});
