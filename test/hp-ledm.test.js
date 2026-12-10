import test from 'node:test';
import assert from 'node:assert/strict';
import { decoderConsommablesHP } from '../server/prive/sources/hp-ledm.js';
import { creerImprimanteIPP } from '../server/prive/sources/ipp.js';
import { creerModule } from '../distribution/hp/module.mjs';

const document = (noir = '50', couleur = '40') => '<c:ConsumableConfigDyn xmlns:c="urn:hp" xmlns:d="urn:data">' +
  [['K', noir], ['CMY', couleur]].map(([code, niveau]) =>
    '<c:ConsumableInfo><d:ConsumableTypeEnum>inkCartridge</d:ConsumableTypeEnum><d:ConsumableLabelCode>' + code +
    '</d:ConsumableLabelCode><d:ConsumablePercentageLevelRemaining>' + niveau +
    '</d:ConsumablePercentageLevelRemaining></c:ConsumableInfo>').join('') + '</c:ConsumableConfigDyn>';

test('HP LEDM conserve zéro et écarte les niveaux absents, négatifs et hors limites', () => {
  assert.deepEqual(decoderConsommablesHP(document('0', '40')), { noir: 0, couleur: 40 });
  assert.deepEqual(decoderConsommablesHP(document('-2', '101')), { noir: null, couleur: null });
  assert.throws(() => decoderConsommablesHP('<!DOCTYPE x><ConsumableConfigDyn/>'));
  assert.throws(() => decoderConsommablesHP('<html>Erreur</html>'));
});

test('la HP en veille répond en LEDM sans requête IPP et partage les mesures du lecteur', async () => {
  const urls = [];
  const lire = creerImprimanteIPP({ IMPRIMANTE_URL: 'http://hp.test:631/', HP_DESKJET_URL: 'http://hp.test/' }, async (url, options) => {
    urls.push(String(url));
    assert.equal(options.redirect, 'manual');
    assert.notEqual(options.method, 'POST');
    return new Response(url.pathname.includes('Consumable') ? document() : url.pathname.includes('Usage') ? '<u:ProductUsageDyn><u:PrinterSubunit><d:TotalImpressions>626</d:TotalImpressions><u:UsageByMedia><d:TotalImpressions>622</d:TotalImpressions></u:UsageByMedia></u:PrinterSubunit></u:ProductUsageDyn>' :
      '<p:ProductStatusDyn xmlns:p="urn:hp"><p:StatusCategory>inPowerSave</p:StatusCategory></p:ProductStatusDyn>',
      { headers: { 'content-type': 'text/xml' } });
  });
  const lignes = await lire();
  assert.ok(lignes.some(([k, v]) => k === 'État' && v === 'En veille'));
  assert.ok(lignes.some(([k, v]) => k === 'Encre N.' && v === 50));
  assert.ok(lignes.some(([k, v]) => k === 'Encre coul' && v === 40));
  assert.ok(lignes.some(([k, v]) => k === 'Connexion' && v === 'En ligne'));
  assert.ok(lignes.some(([k, v]) => k === 'Impressions' && v === 626));
  assert.equal(urls.length, 3);
});

test('HP : si IPP ne répond pas, LEDM est essayé en HTTP sur le même hôte configuré', async () => {
  const urls = [];
  const lire = creerImprimanteIPP({ IMPRIMANTE_URL: 'http://hp.test:631/ipp/print' }, async (url, options) => {
    urls.push([new URL(url).origin, new URL(url).pathname, options.method ?? 'GET']);
    if (new URL(url).port === '631') throw new TypeError('fetch failed');
    assert.equal(new URL(url).origin, 'http://hp.test');
    assert.equal(options.method, undefined);
    return new Response(url.pathname.includes('Consumable') ? document('21', '63')
      : '<p:ProductStatusDyn xmlns:p="urn:hp"><p:StatusCategory>inPowerSave</p:StatusCategory></p:ProductStatusDyn>',
      { headers: { 'content-type': 'text/xml' } });
  });

  assert.deepEqual(await lire(), [['État', 'En veille'], ['Encre N.', 21, '%'],
    ['Encre coul', 63, '%'], ['Connexion', 'En ligne']]);
  assert.deepEqual(urls, [
    ['http://hp.test:631', '/ipp/print', 'POST'],
    ['http://hp.test', '/DevMgmt/ConsumableConfigDyn.xml', 'GET'],
    ['http://hp.test', '/DevMgmt/ProductStatusDyn.xml', 'GET'],
    ['http://hp.test', '/DevMgmt/ProductUsageDyn.xml', 'GET'],
  ]);
});

test('le tableau de bord HP utilise uniquement la configuration et retire le port IPP', async () => {
  const m = creerModule({ env: { IMPRIMANTE_URL: 'http://hp.test:631/ipp/print' } });
  const headers = {};
  const res = { setHeader(k,v) { headers[k] = v; }, writeHead(code, h) { this.status = code; Object.assign(headers, h); }, end() {} };
  assert.equal(m.accepte('/admin/api/prive/hp/dashboard'), true);
  await m.servir({ method:'GET', url:'/?url=https://autre.test' }, res);
  assert.equal(res.status, 302);
  assert.equal(headers.Location, 'http://hp.test/');
  await m.servir({ method:'POST' }, res);
  assert.equal(res.status, 405);
});

test('HP LEDM : sans catégorie exploitable, le relevé d’encre indique quand même une imprimante joignable', async () => {
  const lire = creerImprimanteIPP({ IMPRIMANTE_URL: 'http://hp.test:631/', HP_DESKJET_URL: 'http://hp.test/' }, async (url) =>
    new Response(url.pathname.includes('Consumable') ? document() : '<p:ProductStatusDyn xmlns:p="urn:hp"/>',
      { headers: { 'content-type': 'text/xml' } }));
  assert.deepEqual(await lire(), [['État', 'État non communiqué'], ['Encre N.', 50, '%'],
    ['Encre coul', 40, '%'], ['Connexion', 'En ligne']]);
});
