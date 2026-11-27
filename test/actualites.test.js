import assert from 'node:assert/strict';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

test('Actualités affiche sa démonstration hors ligne malgré une ancienne configuration FreshRSS', async () => {
  const env = { FRESHRSS_URL: 'https://lecteur.example.test/rss', FRESHRSS_TOKEN: 'jeton-fictif' };
  let appels = 0;
  const sources = creerSourcesPrivees({ env, appelerHttp: () => { appels++; return Response.json({}); } });
  const actualites = await sources.lire('actualites');
  assert.equal(actualites.demo, true);
  assert.deepEqual(actualites.sections.map(({ id }) => id), ['non-lus', 'favoris']);
  assert.ok(actualites.sections.every(({ elements }) => elements.length > 0));
  actualites.sections[0].elements.pop();
  assert.notDeepEqual(await sources.lire('actualites'), actualites);
  await assert.rejects(sources.lire('service', 'freshrss'), { statut: 404 });
  assert.equal(appels, 0);
});
