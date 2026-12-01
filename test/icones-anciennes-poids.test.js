import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { creerApplication } from './serveur-fixture.mjs';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const sha256 = (octets) => createHash('sha256').update(octets).digest('hex');

function blocsPng(png) {
  assert.deepEqual(png.subarray(0, 8), signature);
  const image = [];
  const autres = [];
  for (let debut = 8; debut < png.length;) {
    const longueur = png.readUInt32BE(debut);
    const fin = debut + longueur + 12;
    assert.ok(fin <= png.length);
    if (png.toString('ascii', debut + 4, debut + 8) === 'IDAT') {
      image.push(png.subarray(debut + 8, fin - 4));
    } else {
      autres.push(png.subarray(debut, fin));
    }
    debut = fin;
  }
  return { image: inflateSync(Buffer.concat(image)), autres: Buffer.concat(autres) };
}

test('les six icônes historiques sont servies sous 40 ko avec les mêmes données PNG', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-icones-'));
  const { publique } = creerApplication({ role: 'public', dossierDonnees, env: {}, sources: {}, journal() {} });
  publique.listen(0, '127.0.0.1');
  await once(publique, 'listening');
  t.after(async () => {
    await new Promise(resolve => publique.close(resolve));
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const origine = 'http://127.0.0.1:' + publique.address().port;
  for (const collection of ['icons', 'icons-v2']) {
    for (const nom of ['plex', 'speedtest', 'gotify']) {
      const chemin = '/assets/' + collection + '/' + nom + '.png';
      const reponse = await fetch(origine + chemin);
      assert.equal(reponse.status, 200);
      assert.equal(reponse.headers.get('content-type'), 'image/png');
      const corps = Buffer.from(await reponse.arrayBuffer());
      assert.equal(corps.length, Number(reponse.headers.get('content-length')));
      const { image, autres } = blocsPng(corps);
      assert.equal(sha256(image), 'd466ac09fbb4ac35115e52ddabfea7946fe9fb71b7ca70b2f764c87bb85fe39a');
      assert.equal(sha256(autres), '0e96ac55583fbd3a37f2bf883415876f7d63b2585a8548af4e658a301223085d');
      assert.ok(corps.length <= 40_000, `${chemin} dépasse le budget : ${corps.length} octets`);
    }
  }
});
