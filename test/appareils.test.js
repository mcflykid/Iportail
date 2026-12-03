import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerSondesAppareils } from '../server/prive/sources/appareils.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

test('les appareils sont sondés à des adresses fixes et ne publient que leur état et leur durée', async () => {
  const appels = [];
  const sources = creerSourcesPrivees({ env: {
    FREEBOX_URL: 'https://box.invalid/etat', NETGEAR_URL: 'http://commutateur.invalid', HP_DESKJET_URL: 'file:///non-autorise',
  }, appelerHttp: async (url, options) => {
    appels.push(url.href);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'manual');
    if (url.hostname === 'box.invalid') return new Response('Corps ignoré', { status: 401 });
    return new Response(null, { status: 302, headers: { Location: 'https://autre.invalid' } });
  } });
  const box = await sources.lire('appareil', 'freebox');
  assert.deepEqual(Object.keys(box), ['etat', 'ms']);
  assert.equal(box.etat, 'ok');
  assert.ok(Number.isSafeInteger(box.ms) && box.ms >= 0);
  assert.deepEqual(await sources.lire('appareil', 'freebox'), box, 'cache partagé');
  assert.deepEqual(await sources.lire('appareil', 'netgear'), { etat: 'hors-ligne', ms: null });
  assert.deepEqual(await sources.lire('appareil', 'hp'), { etat: 'inconnu', ms: null });
  await assert.rejects(sources.lire('appareil', 'https://autre.invalid'), { statut: 404 });
  assert.deepEqual(appels, ['https://box.invalid/etat', 'http://commutateur.invalid/']);
});

test('une sonde retourne hors ligne à l’expiration du délai ou si la connexion échoue', async () => {
  const maintien = setTimeout(() => {}, 1000);
  try {
    const attente = creerSondesAppareils({ FREEBOX_URL: 'http://appareil.invalid' }, async (_url, { signal }) => {
      await new Promise((_, refuser) => signal.addEventListener('abort', () => refuser(signal.reason), { once: true }));
    }, 10);
    assert.deepEqual(await attente.get('freebox')(), { etat: 'hors-ligne', ms: null });
    const erreur = creerSondesAppareils({ FREEBOX_URL: 'http://appareil.invalid' }, async () => { throw new Error('réseau indisponible'); });
    assert.deepEqual(await erreur.get('freebox')(), { etat: 'hors-ligne', ms: null });
  } finally { clearTimeout(maintien); }
});
