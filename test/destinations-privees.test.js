import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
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
