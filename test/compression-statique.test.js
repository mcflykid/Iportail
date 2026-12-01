import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { creerApplication } from './serveur-fixture.mjs';

async function lire(origine, chemin, { method = 'GET', headers = {} } = {}) {
  const req = request(new URL(chemin, origine), { method, headers });
  const reponse = once(req, 'response');
  req.end();
  const [res] = await reponse;
  const morceaux = [];
  for await (const morceau of res) morceaux.push(morceau);
  return { statut: res.statusCode, entetes: res.headers, corps: Buffer.concat(morceaux) };
}

test('la feuille de style publique compresse au moins 70 % du corps sans changer ses octets décompressés', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'compression-iportail-'));
  const { publique } = creerApplication({ role: 'public', dossierDonnees, env: {}, sources: {}, journal() {} });
  publique.listen(0, '127.0.0.1');
  await once(publique, 'listening');
  t.after(async () => {
    await new Promise(resolve => publique.close(resolve));
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const origine = 'http://127.0.0.1:' + publique.address().port;
  const chemin = '/app/style.css';
  const gzip = { 'accept-encoding': 'br, gzip;q=0.8' };
  const brut = await lire(origine, chemin);
  const compresse = await lire(origine, chemin, { headers: gzip });

  assert.equal(brut.statut, 200);
  assert.equal(compresse.statut, 200);
  assert.ok(compresse.corps.length <= brut.corps.length * 0.30,
    `budget CSS dépassé : ${compresse.corps.length} transférés pour ${brut.corps.length} octets bruts`);
  assert.ok(compresse.corps.length <= 110_000,
    `budget CSS gzip de 110 000 octets dépassé : ${compresse.corps.length} octets transférés`);
  assert.equal(compresse.entetes['content-encoding'], 'gzip');
  assert.equal(Number(compresse.entetes['content-length']), compresse.corps.length);
  assert.deepEqual(gunzipSync(compresse.corps), brut.corps);
  assert.notEqual(compresse.entetes.etag, brut.entetes.etag);
  for (const nom of ['content-type', 'cache-control', 'content-security-policy']) {
    assert.equal(compresse.entetes[nom], brut.entetes[nom]);
  }
  assert.equal(compresse.entetes.vary, 'Accept-Encoding');
  assert.equal(brut.entetes.vary, 'Accept-Encoding');

  const tete = await lire(origine, chemin, { method: 'HEAD', headers: gzip });
  assert.equal(tete.statut, 200);
  assert.equal(tete.entetes['content-encoding'], 'gzip');
  assert.equal(tete.entetes['content-length'], compresse.entetes['content-length']);
  assert.equal(tete.entetes.etag, compresse.entetes.etag);
  assert.equal(tete.corps.length, 0);

  const revalide = await lire(origine, chemin, { headers: { ...gzip, 'if-none-match': compresse.entetes.etag } });
  assert.equal(revalide.statut, 304);
  assert.equal(revalide.entetes.etag, compresse.entetes.etag);
  assert.equal(revalide.entetes.vary, 'Accept-Encoding');
  assert.equal(revalide.corps.length, 0);

  const autreVariante = await lire(origine, chemin, { headers: { ...gzip, 'if-none-match': brut.entetes.etag } });
  assert.equal(autreVariante.statut, 200);

  for (const encodage of ['gzip;q=0, *;q=1', 'gzip;q=non', 'gzip;q=0.2, identity;q=1']) {
    const reponse = await lire(origine, chemin, { headers: { 'accept-encoding': encodage } });
    assert.equal(reponse.entetes['content-encoding'], undefined);
    assert.deepEqual(reponse.corps, brut.corps);
  }
  const generique = await lire(origine, chemin, { headers: { 'accept-encoding': '*;q=0.5' } });
  assert.equal(generique.entetes['content-encoding'], 'gzip');

  const html = await lire(origine, '/', { headers: gzip });
  assert.equal(html.entetes['content-encoding'], undefined);
  assert.equal(html.entetes['cache-control'], 'private, no-store');
  assert.equal(html.entetes.vary, undefined);
});
