// #741 : le contrôle de version ne vise qu'un ancien proxy de lecture Iportail. Un socket-proxy tiers (amont de #764,
// ou proxy partagé lu directement avec DOCKER_PROXY_PARTAGE=1) n'envoie aucun en-tête Iportail : jamais d'alerte.
// Fichier séparé : la construction relevée est un état du module, qui doit partir de zéro.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { creerProxyDocker, lireAmontDocker } from '../server/docker-proxy.js';
import { creerConteneurs, creerFichesConteneurs, creerProxyDockerPartage, proxyDockerPerime } from '../server/prive/sources/docker.js';
import { creerVerificateurImages } from '../server/prive/sources/maj-images.js';

const ID_IMAGE = 'sha256:' + '7'.repeat(64);
const IMAGE = 'ghcr.io/exemple/service:stable';
const fermer = (s) => new Promise((r) => { s.close(r); s.closeAllConnections?.(); });

// Faux socket-proxy tiers en lecture seule : réponses brutes de Docker, aucun en-tête Iportail, écritures refusées.
function repondreTiers(req, res) {
  if (req.method !== 'GET') return res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
  const corps = req.url === '/containers/json?all=true' ? [{ Id: 'c1', Names: ['/exemple-web'], State: 'running', Status: 'Up', Created: 1 }]
    : req.url === '/images/json' ? [{ Id: ID_IMAGE, Created: 1, RepoTags: [IMAGE], RepoDigests: ['ghcr.io/exemple/service@sha256:' + '1'.repeat(64)], Labels: {} }]
      : req.url === '/containers/exemple-web/json' ? { Name: '/exemple-web', Id: 'c1', Image: ID_IMAGE, State: { Status: 'running' }, RestartCount: 0, Config: { Image: IMAGE } }
        : {};
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(corps));
}

async function dossier(t) {
  const d = await mkdtemp('/tmp/iportail-tiers-');
  t.after(() => rm(d, { recursive: true, force: true }));
  return d;
}
async function ecouter(t, serveur, ...cible) {
  serveur.listen(...cible);
  await once(serveur, 'listening');
  t.after(() => fermer(serveur));
  return serveur;
}
// Registre injoignable : la raison des « inconnu » vient alors du réseau, jamais d'un proxy prétendu périmé.
const sansRegistre = () => creerVerificateurImages({ transport: () => async () => { throw new Error('hors ligne'); } });

async function verifierSansAlerte(socket, appeler) {
  const journal = [];
  const majImages = sansRegistre();
  const fiches = creerFichesConteneurs(socket, appeler, Date.now, undefined, { journal: (l) => journal.push(l), majImages });
  assert.equal((await fiches.resume()).proxyPerime, undefined);
  await majImages.attendre();
  const { elements, proxyPerime } = await fiches.resume();
  assert.equal(proxyPerime, undefined);
  assert.deepEqual([elements[0].maj, elements[0].majMotif], ['inconnu', 'injoignable'], 'empreintes lues : pas de motif « proxy périmé »');
  assert.equal((await creerConteneurs(socket, appeler)()).proxyPerime, undefined, 'Réglages lit prive/conteneurs');
  assert.equal(proxyDockerPerime(), false);
  assert.deepEqual(journal.filter((l) => l.startsWith('[docker] Proxy')), []);
}

test('proxy partagé lu directement (DOCKER_PROXY_PARTAGE=1) : jamais proxyPerime', async (t) => {
  const socket = join(await dossier(t), 'socket-proxy.sock');
  await ecouter(t, createServer(repondreTiers), socket);
  const partage = creerProxyDockerPartage(socket, () => {});
  await verifierSansAlerte(socket, partage.appeler);
});

test('lecture via amont tiers et lecteur interne : jamais proxyPerime', async (t) => {
  const tiers = await ecouter(t, createServer(repondreTiers), 0, '127.0.0.1');
  // Amont tel que lu dans IPORTAIL_DOCKER_AMONT, résolu vers une adresse privée fictive et connecté au faux proxy tiers.
  const amont = { ...lireAmontDocker('tcp://socket-proxy-fictif:2375'), resoudre: async () => [{ address: '10.0.0.7', family: 4 }],
    connecter: () => connect({ host: '127.0.0.1', port: tiers.address().port }) };
  const socket = join(await dossier(t), 'lecteur.sock');
  await ecouter(t, creerProxyDocker({ amont }), socket);
  await verifierSansAlerte(socket);
});
