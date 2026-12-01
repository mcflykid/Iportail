import test from 'node:test';
import assert from 'node:assert/strict';
import { creerSourcesAirvpn } from '../sources.mjs';

const origineAirvpn = 'https://airvpn.org';
const origineGluetun = 'http://gluetun.test:8000';
const cleFictive = 'cle-fictive-airvpn';
const session = {
  server_name: 'Serveur Démo', server_country_code: 'fr', exit_ip: '203.0.113.42',
  connected_since_unix: 1_800_000_000, bytes_read: '42', bytes_write: 0,
};

function sources() {
  let cle = cleFictive;
  const appels = [];
  const reponses = {
    '/v1/vpn/status': { status: 'running' },
    '/v1/publicip/ip': { public_ip: '203.0.113.42' },
    '/v1/portforward': { port: 42424 },
    '/api/userinfo/': { result: 'ok', user: { premium: true, expiration_unix: 1_810_000_000, login: cle }, sessions: [session] },
    '/api/status/': { result: 'ok', servers: [{ public_name: 'Serveur Démo', currentload: 38, health: 'ok' }] },
  };
  const appeler = async (cible, options) => {
    const url = new URL(cible);
    appels.push([url, options]);
    return Response.json(reponses[url.pathname] ?? {}, { status: reponses[url.pathname] ? 200 : 503 });
  };
  return {
    appels, reponses, changerCle: valeur => { cle = valeur; },
    lire: creerSourcesAirvpn({
      env: { GLUETUN_URL: origineGluetun, GLUETUN_API_KEY: 'cle-fictive-gluetun' },
      lireCle: () => cle, appelerAirvpn: appeler, appelerGluetun: appeler, horloge: () => 1_800_001_000_000,
    }),
  };
}

test('la collecte projette les données de lecture et applique un cache commun', async () => {
  const { lire, appels } = sources();
  const [donnees, concurrent] = await Promise.all([lire(), lire()]);
  assert.deepEqual(donnees, concurrent);
  assert.equal(appels.length, 5);
  assert.deepEqual(donnees.gluetun, {
    etat: 'actif', ip: '203.0.113.42', port: 42424, serveur: 'Serveur Démo', pays: 'FR', depuis: 1_800_000_000,
  });
  assert.deepEqual(donnees.compte, { etat: 'disponible', actif: true, expiration: 1_810_000_000 });
  assert.deepEqual(donnees.sessions, [{
    serveur: 'Serveur Démo', pays: 'FR', depuis: 1_800_000_000, envoyes: 42, recus: 0,
  }]);
  assert.deepEqual(donnees.serveurs, [{ nom: 'Serveur Démo', charge: 38, etat: 'ok' }]);
  assert.doesNotMatch(JSON.stringify(donnees), /cle-fictive/);
  for (const [url, options] of appels) {
    assert.equal(url.search, '');
    assert.equal(options.redirect, 'error');
    if (url.pathname === '/api/userinfo/') {
      assert.equal(url.origin, origineAirvpn);
      assert.equal(options.method, 'POST');
      assert.equal(options.body.get('key'), cleFictive);
      assert.equal(options.headers['content-type'], 'application/x-www-form-urlencoded');
    } else {
      assert.equal(options.method, 'GET');
      assert.equal(options.body, undefined);
      if (url.pathname.startsWith('/v1/')) {
        assert.equal(url.origin, origineGluetun);
        assert.equal(options.headers['X-API-Key'], 'cle-fictive-gluetun');
      } else {
        assert.equal(url.origin, origineAirvpn);
        assert.equal(options.headers['X-API-Key'], undefined);
      }
    }
  }
});

test('plusieurs sessions sur une même IP ne désignent pas la session Gluetun', async () => {
  const { lire, reponses } = sources();
  reponses['/api/userinfo/'].sessions.push({ ...session, server_name: 'Autre Démo' });
  delete reponses['/v1/portforward'];
  const { gluetun, sessions } = await lire();
  assert.equal(gluetun.etat, 'actif');
  assert.equal(gluetun.port, null);
  assert.equal(gluetun.serveur, null);
  assert.equal(gluetun.depuis, null);
  assert.equal(sessions.length, 2);
});

test('Gluetun peut remplacer son champ port historique par une liste', async () => {
  const { lire, reponses } = sources();
  reponses['/v1/portforward'] = { ports: [42425, 42426] };
  assert.equal((await lire()).gluetun.port, 42425);
});

test('un retrait ou changement de clé rend immédiatement l’ancien compte inaccessible', async () => {
  const { lire, changerCle, appels, reponses } = sources();
  assert.equal((await lire()).compte.etat, 'disponible');
  changerCle('autre-cle-fictive');
  reponses['/api/userinfo/'] = { error: 'Réponse de test avec autre-cle-fictive' };
  const refuse = await lire();
  assert.equal(refuse.compte.etat, 'indisponible');
  assert.deepEqual(refuse.sessions, []);
  assert.doesNotMatch(JSON.stringify(refuse), /cle-fictive/);
  changerCle(undefined);
  assert.equal((await lire()).compte.etat, 'non-configure');
  assert.equal(appels.filter(([url]) => url.pathname === '/api/userinfo/').length, 2);
});
