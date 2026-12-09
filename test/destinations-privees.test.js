import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import { appairerHue, creerHue } from '../server/prive/sources/hue.js';
import { appelerReseauLocal } from '../server/prive/sources/infrastructure.js';
import { creerTransportPrive, epinglerDestination } from '../server/prive/sources/destinations.js';

const destination = new URL('https://service.example.test:8443');

test('la connexion utilise l’adresse validée et refuse un changement d’origine', async () => {
  let resolutions = 0, connexions = 0;
  const transport = creerTransportPrive(destination, {
    resoudre: async () => {
      resolutions++;
      return [{ address: '10.20.30.40', family: 4 }];
    },
    https(url, options, recevoir) {
      connexions++;
      assert.equal(url.origin, destination.origin);
      assert.equal(options.rejectUnauthorized, true);
      assert.equal(options.agent, false);
      options.lookup(url.hostname, { all: true }, (e, adresses) => {
        assert.equal(e, null);
        assert.deepEqual(adresses, [{ address: '10.20.30.40', family: 4 }]);
      });
      const req = new EventEmitter();
      req.end = () => recevoir(Object.assign(Readable.from([Buffer.from('{}')]), { statusCode: 200, headers: {} }));
      return req;
    },
  });
  await assert.rejects(transport('https://autre.example.test:8443'), /Destination/);
  assert.deepEqual(await (await transport(new URL('/lecture', destination))).json(), {});
  assert.deepEqual([resolutions, connexions], [1, 1]);
});

test('une résolution réservée ou mixte ne produit aucune adresse de connexion', async () => {
  const selection = adresses => epinglerDestination(destination, { resoudre: async () => adresses });
  for (const address of ['127.0.0.1', '169.254.10.1', '::ffff:7f00:1', 'fd00:ec2::254']) {
    await assert.rejects(selection([{ address, family: address.includes(':') ? 6 : 4 }]), /Destination/);
  }
  await assert.rejects(selection([{ address: '10.20.30.40', family: 4 }, { address: '8.8.8.8', family: 4 }]), /Destination/);
});

test('les réponses redirigées ne déclenchent aucune seconde requête', async () => {
  let appels = 0;
  const transport = creerTransportPrive(destination, {
    resoudre: async () => [{ address: '10.20.30.40', family: 4 }],
    https(_url, _options, recevoir) {
      appels++;
      const req = new EventEmitter();
      req.end = () => recevoir(Object.assign(Readable.from([]), {
        statusCode: 302, headers: { location: 'https://autre.example.test/lecture' },
      }));
      return req;
    },
  });
  await assert.rejects(transport(destination), /Réponse invalide/);
  assert.equal(appels, 1);
});

test('une intégration exclusivement publique refuse même une résolution locale homogène', async () => {
  const transport = creerTransportPrive(destination, {
    publiqueSeulement: true,
    resoudre: async () => [{ address: '10.20.30.40', family: 4 }],
    https() { assert.fail('Aucune connexion ne doit être ouverte'); },
  });
  await assert.rejects(transport(destination), /Destination/);
});

test('Hue vérifie le certificat du pont joint par IP avec son nom TLS déclaré', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-hue-fictif-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cle = join(dossier, 'cle.pem'), certificat = join(dossier, 'pont.pem');
  const fabrication = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=pont.example.test', '-addext', 'subjectAltName=DNS:pont.example.test', '-keyout', cle, '-out', certificat]);
  if (fabrication.error?.code === 'ENOENT') return t.skip('OpenSSL absent');
  assert.equal(fabrication.status, 0);
  let appels = 0;
  const serveur = createServer({ cert: await readFile(certificat), key: await readFile(cle) }, (_req, res) => {
    appels++;
    res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"data":[]}');
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { serveur.close(resolve); serveur.closeAllConnections(); }));
  await once(serveur, 'listening');
  const env = { HUE_URL: 'https://127.0.0.1:' + serveur.address().port, HUE_CA_FICHIER: certificat,
    HUE_APP_KEY: 'cle-fictive-du-pont', HUE_NOM_TLS: 'pont.example.test' };
  await assert.rejects(creerHue({ ...env, HUE_NOM_TLS: 'autre.example.test' }).verifierAcces(), /Pont Hue indisponible/);
  assert.equal(appels, 0);
  assert.deepEqual(await creerHue(env).verifierAcces(), { ok: true });
  assert.equal(appels, 1);
});

test('Hue autorise seulement le certificat épinglé avant les lectures et l’appairage', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-hue-fictif-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  async function certificat(nom) {
    const cle = join(dossier, nom + '-cle.pem'), fichier = join(dossier, nom + '.pem');
    const fabrication = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=pont.example.test', '-addext', 'subjectAltName=DNS:pont.example.test', '-keyout', cle, '-out', fichier]);
    if (fabrication.error?.code === 'ENOENT') return null;
    assert.equal(fabrication.status, 0);
    return { cert: await readFile(fichier), key: await readFile(cle), fichier };
  }
  const premier = await certificat('premier');
  if (!premier) return t.skip('OpenSSL absent');
  const second = await certificat('second');
  const appels = [], messages = [];
  const serveur = createServer(premier, (req, res) => {
    appels.push([req.method, req.url, Boolean(req.headers['hue-application-key'])]);
    res.writeHead(200, { 'Content-Type': 'application/json' })
      .end(req.method === 'POST' ? '[{"error":{"type":101}}]' : '{"data":[]}');
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { serveur.close(resolve); serveur.closeAllConnections(); }));
  await once(serveur, 'listening');
  const empreinte = new X509Certificate(premier.cert).fingerprint256;
  const autreEmpreinte = new X509Certificate(second.cert).fingerprint256;
  const env = { HUE_URL: 'https://127.0.0.1:' + serveur.address().port, HUE_APP_KEY: 'cle-fictive-du-pont' };
  const options = { journal: message => messages.push(message),
    appelerLocal: (url, options, tls) => appelerReseauLocal(url, options, { ...tls, boucleLocale: true }) };
  const configurationCa = { ...env, HUE_CA_FICHIER: premier.fichier, HUE_NOM_TLS: 'pont.example.test' };
  await assert.rejects(creerHue({ ...configurationCa, HUE_CERT_SHA256: autreEmpreinte }, undefined, options).verifierAcces(),
    erreur => erreur.message === 'Pont Hue indisponible' && erreur.causeHue === 'hue-certificat');
  await assert.rejects(creerHue(env, undefined, options).verifierAcces(), /Pont Hue indisponible/);
  await assert.rejects(creerHue({ ...env, HUE_CERT_SHA256: 'invalide' }, undefined, options).verifierAcces(), /Pont Hue indisponible/);
  assert.deepEqual(appels, []);

  const configuration = { ...env, HUE_CERT_SHA256: empreinte };
  const hue = creerHue(configuration, undefined, options);
  assert.deepEqual(await hue.verifierAcces(), { ok: true });
  assert.equal(await appairerHue(configuration, null, undefined, options), 'attente');
  assert.deepEqual(appels, [['GET', '/clip/v2/resource/light', true], ['POST', '/api', false]]);

  serveur.setSecureContext(second);
  await assert.rejects(hue.verifierAcces(), /Pont Hue indisponible/);
  await assert.rejects(appairerHue(configuration, null, undefined, options), /Pont Hue indisponible/);
  assert.equal(appels.length, 2);
  assert.ok(messages.some(message => /certificat.*chang[ée]/i.test(message)));
  assert.ok(messages.every(message => !message.includes(autreEmpreinte) && !message.includes(env.HUE_APP_KEY)));
  const approuve = creerHue({ ...env, HUE_CERT_SHA256: autreEmpreinte }, undefined, options);
  assert.deepEqual(await approuve.verifierAcces(), { ok: true });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(new X509Certificate(second.cert).validTo) + 1000 });
  await assert.rejects(approuve.verifierAcces(), /Pont Hue indisponible/);
  assert.equal(appels.length, 3);
});

// #867 : sur le réseau macvlan HomeKit, l’hôte n’est plus joignable par son adresse locale. Le transport disait
// « Destination de service refusée », comme pour un refus de sécurité. Il distingue maintenant l’hôte injoignable, sans
// citer l’adresse, et le diagnostic propose l’adresse du conteneur et *_URL_ORIGINES. Les refus restent des refus.
test('hôte injoignable : erreur distincte du refus, sans adresse, avec un conseil', async () => {
  const { diagnosticPanneWidget } = await import('../server/journal-technique.js');
  const echouer = (code) => creerTransportPrive(destination, {
    resoudre: async () => [{ address: '10.20.30.40', family: 4 }],
    https() {
      const req = new EventEmitter();
      req.end = () => queueMicrotask(() => req.emit('error', Object.assign(new Error('connect ' + code + ' 10.20.30.40:8443'), { code })));
      return req;
    },
  })(new URL('/lecture', destination));
  for (const code of ['EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN']) {
    const erreur = await echouer(code).catch((e) => e);
    assert.equal(erreur.message, 'Hôte de service injoignable');
    assert.equal(erreur.cause?.code, code);
    assert.doesNotMatch(JSON.stringify({ m: erreur.message, c: erreur.cause }), /10\.20\.30\.40|service\.example/);
    const diagnostic = diagnosticPanneWidget(erreur);
    assert.match(diagnostic, /^widget_hote_injoignable · /);
    assert.match(diagnostic, /http:\/\/nom:port/);
    assert.match(diagnostic, /_URL_ORIGINES/);
  }
  // Port fermé ou délai : distincts du refus, conseil habituel.
  assert.match(diagnosticPanneWidget(await echouer('ECONNREFUSED').catch((e) => e)), /^widget_reseau · /);
  assert.match(diagnosticPanneWidget(await echouer('ETIMEDOUT').catch((e) => e)), /^widget_delai · /);
  // Autre erreur de connexion : toujours un refus, sans cause transmise.
  const autre = await echouer('EPROTO').catch((e) => e);
  assert.equal(autre.message, 'Destination de service refusée');
  assert.equal(autre.cause, undefined);
  // Les contrôles de destination restent des refus, même pour une adresse injoignable.
  await assert.rejects(epinglerDestination(destination, { resoudre: async () => [{ address: '127.0.0.1', family: 4 }] }), /refusée/);
});
