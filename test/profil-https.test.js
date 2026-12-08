import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ipClient, listeAutorisee } from '../server/securite.js';
import { creerApplication } from './serveur-fixture.mjs';

async function creerPortail(t, env) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-profil-https-'));
  const app = creerApplication({ role: 'prive', dossierDonnees, env, journal() {} });
  t.after(async () => {
    await app.arreterModules();
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  return app;
}

function demander(app, chemin, { host, pair = '127.0.0.1' }) {
  return new Promise((resolve, reject) => {
    const req = { url: chemin, method: 'GET', headers: { host }, socket: { remoteAddress: pair } };
    let statut;
    const res = { setHeader() {}, writeHead(code) { statut = code; }, end() { resolve(statut); } };
    app.admin.listeners('request')[0](req, res).catch(reject);
  });
}

test('le Compose local accepte les hôtes que le navigateur envoie avec le port publié', async t => {
  const compose = await readFile(new URL('../compose.yaml', import.meta.url), 'utf8');
  const [, modele] = /^\s+HOTES_ADMIN: "([^"]+)"$/m.exec(compose);
  for (const port of ['8081', '8082', '18082']) {
    const hotes = modele.replaceAll('${PORTAIL_PORT_ADMIN:-8081}', port);
    const app = await creerPortail(t, { HOTES_ADMIN: hotes });
    for (const host of ['localhost', '127.0.0.1']) {
      assert.equal(await demander(app, '/health', { host: host + ':' + port }), 200);
    }
    assert.equal(await demander(app, '/health', { host: 'autre.example.test:' + port }), 403);
  }
});

test('les canaux Compose utilisent des hôtes distincts pour les sessions', async t => {
  const compose = await readFile(new URL('../deploiement/developpement/canaux.yaml', import.meta.url), 'utf8');
  const [, modele] = /^\s+HOTES_ADMIN: "([^"]+)"$/m.exec(compose) ?? [];
  assert.ok(modele?.includes('IPORTAIL_HOTE_ADMIN'));
  for (const [hote, autre, port] of [['127.0.0.1', 'localhost', '8081'], ['localhost', '127.0.0.1', '8082']]) {
    const hotes = modele.replace(/\$\{IPORTAIL_HOTE_ADMIN:[^}]*\}/, hote).replace('${PORTAIL_PORT_ADMIN:-8081}', port);
    const app = await creerPortail(t, { HOTES_ADMIN: hotes });
    assert.equal(await demander(app, '/health', { host: hote + ':' + port }), 200);
    assert.equal(await demander(app, '/health', { host: autre + ':' + port }), 403);
  }
});

test('le profil HTTPS accepte les requêtes administratives du seul pair configuré', async t => {
  const host = 'admin.example.test:8443';
  const pair = '192.0.2.2';
  const app = await creerPortail(t, { COOKIE_SECURE: '1', EXIGER_2FA: '1', HOTES_ADMIN: host, ADMIN_PROXY_AUTORISES: pair });
  assert.equal(await demander(app, '/admin/api/etat', { host, pair: '192.0.2.3' }), 403);
  assert.equal(await demander(app, '/admin/api/etat', { host }), 403);
  assert.equal(await demander(app, '/admin/api/etat', { host, pair: '::ffff:' + pair }), 200);
  assert.equal(await demander(app, '/admin/api/etat', { host: 'autre.example.test:8443', pair }), 403);
  assert.equal(await demander(app, '/health', { host }), 200);
});

test('le profil HTTPS distingue les clients du proxy et ignore une adresse transmise par un autre pair', async () => {
  const compose = await readFile(new URL('../deploiement/https/compose.yaml', import.meta.url), 'utf8');
  const valeurs = Object.fromEntries([...compose.matchAll(/^\s+(TRUST_PROXY|PROXY_AUTORISES): "([^"]*)"$/gm)].map(([, cle, valeur]) => [cle, valeur]));
  const confiance = { proxyFiable: valeurs.TRUST_PROXY === '1', autorises: listeAutorisee(valeurs.PROXY_AUTORISES) };
  const adresse = (pair, client) => ipClient({ socket: { remoteAddress: pair }, headers: { 'cf-connecting-ip': client } }, confiance);
  assert.equal(adresse('192.0.2.2', '198.51.100.10'), '198.51.100.10');
  assert.equal(adresse('192.0.2.2', '198.51.100.11'), '198.51.100.11');
  assert.equal(adresse('192.0.2.3', '198.51.100.10'), '192.0.2.3');
  const caddy = await readFile(new URL('../deploiement/https/Caddyfile', import.meta.url), 'utf8');
  assert.match(caddy, /^\s+header_up CF-Connecting-IP \{remote_host\}$/m);
});
