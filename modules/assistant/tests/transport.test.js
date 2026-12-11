import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { creerOutils } from '../../../server/prive/outils-modules.js';
import { lireManifestesModules } from '../../../server/prive/modules.js';
import { join } from 'node:path';

const meta = lireManifestesModules(join(import.meta.dirname, '../../..', 'modules')).get('assistant');
const origine = 'https://api.deepseek.com';
test('le transport réel refuse un autre hôte, HTTP, un résultat DNS local ou mixte, refuse les redirections et vérifie TLS', async () => {
  let resolutions = 0, connexions = 0, adresses = ['127.0.0.1'];
  const { transport } = creerOutils('assistant', meta, {});
  const appeler = transport(origine, {
    resoudre: async hote => { resolutions++; assert.equal(hote, 'api.deepseek.com'); return adresses.map(address => ({ address, family: 4 })); },
    https: (url, options, recevoir) => {
      connexions++;
      assert.equal(url.origin, origine);
      assert.equal(options.rejectUnauthorized, true);
      assert.equal(options.minVersion, 'TLSv1.2');
      options.lookup(url.hostname, {}, (_, adresse) => assert.equal(adresse, adresses[0]));
      return Object.assign(new EventEmitter(), { end() {
        recevoir(Object.assign(Readable.from([]), { statusCode: 307, headers: { location: 'https://autre.invalid' } }));
      } });
    },
  });
  const avecIdentifiant = new URL(origine);
  avecIdentifiant.username = 'fictif';
  for (const url of ['http://api.deepseek.com', 'https://ailleurs.invalid', 'https://api.deepseek.com:444', avecIdentifiant.href]) {
    await assert.rejects(appeler(url));
  }
  assert.equal(resolutions, 0);
  for (const ips of [['127.0.0.1'], ['11.0.0.1', '10.0.0.1']]) {
    adresses = ips;
    await assert.rejects(appeler(origine));
  }
  assert.equal(connexions, 0);
  adresses = ['11.0.0.1'];
  await assert.rejects(appeler(origine), /invalide/);
  assert.equal(connexions, 1);
});

test('la permission coffre ne permet d’écrire que la clé du module et uniquement dans le coffre', () => {
  const valeurs = new Map(), cle = 'MODULE_ASSISTANT_API_KEY';
  const contexte = { lireValeurPrivee: () => 'autre-source', coffre: { lire: k => valeurs.get(k), ecrire: (k,v) => valeurs.set(k,v) } };
  const { coffre } = creerOutils('assistant', meta, contexte);
  assert.equal(coffre.lire(cle), undefined);
  assert.throws(() => coffre.ecrire('AUTRE_API_KEY', 'fictive'));
  assert.throws(() => coffre.lire('AUTRE_API_KEY'));
  coffre.ecrire(cle, 'fictive');
  assert.equal(valeurs.get(cle), 'fictive');
  const autre = creerOutils('autre', { permissions: ['coffre'], cles: [cle] }, contexte);
  assert.equal(autre.coffre.ecrire, undefined);
  assert.throws(() => autre.coffre.lire(cle));
});
