// Relais HLS de la caméra : chemins fixes, paramètres validés, deux caméras au plus.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { creerRelaisHls } from '../server/prive/sources/camera.js';

const faux = () => { const r = { code: null, corps: null, headersSent: false, once() {}, writeHead(c) { r.code = c; r.headersSent = true; }, end(b) { r.corps = b; }, destroy() {} }; return r; };
const erreur = (res, code) => { res.code = code; };

test('HLS : caméra inconnue, identifiant invalide et segment sans liste de lecture sont refusés', () => {
  const relais = creerRelaisHls({ GO2RTC_URL: 'http://127.0.0.1:9' }, ['chambre']);
  let r = faux(); relais('salon', 'stream.m3u8', new URLSearchParams(), r, erreur); assert.equal(r.code, 404);
  r = faux(); relais('chambre', 'hls/segment.m4s', new URLSearchParams('id=abc&n=0'), r, erreur); assert.equal(r.code, 404, 'pas de segment avant la liste');
});

test('HLS : la liste de lecture et un segment sont relayés, un identifiant invalide donne 400, la troisième caméra 429', async () => {
  const amont = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/stream.m3u8') { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end('#EXTM3U\nhls/playlist.m3u8?id=abc\n'); }
    if (u.pathname === '/api/hls/segment.m4s') { res.writeHead(200); return res.end(Buffer.from([1, 2, 3])); }
    res.writeHead(404); res.end();
  });
  await new Promise((ok) => amont.listen(0, '127.0.0.1', ok));
  const env = { GO2RTC_URL: 'http://127.0.0.1:' + amont.address().port };
  const relais = creerRelaisHls(env, ['a', 'b', 'c']);
  const appeler = (nom, f, q) => new Promise((ok) => { const r = faux(); const fin = r.end; r.end = (b) => { fin(b); ok(r); }; const e = (res, code) => { res.code = code; ok(res); }; relais(nom, f, new URLSearchParams(q), r, e); });
  const liste = await appeler('a', 'stream.m3u8', '');
  assert.equal(liste.code, 200); assert.match(String(liste.corps), /EXTM3U/);
  const seg = await appeler('a', 'hls/segment.m4s', 'id=abc&n=3');
  assert.equal(seg.code, 200); assert.deepEqual([...seg.corps], [1, 2, 3]);
  assert.equal((await appeler('a', 'hls/segment.m4s', 'id=../x&n=3')).code, 400);
  assert.equal((await appeler('b', 'stream.m3u8', '')).code, 200);
  assert.equal((await appeler('c', 'stream.m3u8', '')).code, 429);
  amont.close();
});
