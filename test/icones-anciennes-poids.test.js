import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';

test('les six URL historiques servent le pictogramme de leur service sous 40 ko', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-icones-'));
  const { publique } = creerApplication({ role: 'public', dossierDonnees, env: {}, sources: {}, journal() {} });
  publique.listen(0, '127.0.0.1');
  await once(publique, 'listening');
  t.after(async () => {
    await new Promise(resolve => publique.close(resolve));
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const origine = 'http://127.0.0.1:' + publique.address().port;
  const sources = {
    plex: '../assets/icons-v2/plex.png',
    speedtest: '../assets/icons-v2/speedtest.png',
    gotify: '../outils/icones/sources-services/gotify.png',
  };
  const attendus = {};
  for (const [nom, source] of Object.entries(sources)) {
    attendus[nom] = await readFile(new URL(source, import.meta.url));
  }
  assert.ok(!attendus.plex.equals(attendus.speedtest), 'Plex et Speedtest ont chacun leur pictogramme');
  for (const collection of ['icons', 'icons-v2']) {
    for (const [nom, attendu] of Object.entries(attendus)) {
      const chemin = '/assets/' + collection + '/' + nom + '.png';
      const reponse = await fetch(origine + chemin);
      assert.equal(reponse.status, 200);
      assert.equal(reponse.headers.get('content-type'), 'image/png');
      const corps = Buffer.from(await reponse.arrayBuffer());
      assert.equal(corps.length, Number(reponse.headers.get('content-length')));
      assert.ok(corps.equals(attendu), `${chemin} doit servir le pictogramme de ${nom}`);
      assert.ok(corps.length <= 40_000, `${chemin} dépasse le budget : ${corps.length} octets`);
    }
  }
});
