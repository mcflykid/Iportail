import assert from 'node:assert/strict';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerLumieres, commanderLumiere } from '../server/prive/sources/lumieres.js';

test('les anciennes clés HA ne déclenchent ni passerelles ni appels réseau dans les sources appareils', async () => {
  const appels = [];
  const env = {
    HOME_ASSISTANT_DB: '/ancienne-installation/home-assistant.sqlite',
    HOME_ASSISTANT_ENTITY_REGISTRY: '/ancienne-installation/entities.json',
    HOME_ASSISTANT_DEVICE_REGISTRY: '/ancienne-installation/devices.json',
    HOME_ASSISTANT_AREA_REGISTRY: '/ancienne-installation/areas.json',
    HOMEASSISTANT_URL: 'https://ha.example.invalid', HOMEASSISTANT_TOKEN: 'ancien-jeton-fictif',
  };
  const sources = creerSourcesPrivees({ env, journal() {}, appelerHttp(url) { appels.push(url); throw new Error('appel inattendu'); } });
  for (const nom of ['freebox', 'imprimante', 'playstation', 'xbox', 'appletv']) {
    const resultat = await sources.lire('service', nom);
    assert.equal(resultat.demo, true, `${nom} garde un état de démonstration si aucun lecteur natif n’est configuré`);
  }
  await assert.rejects(sources.lire('service', 'homeassistant'), { statut: 404 });
  assert.equal(creerLumieres(env), null);
  await assert.rejects(commanderLumiere(env, 'light.ancienne', 'eteindre', undefined, [], (...args) => appels.push(args)), { statut: 404 });
  assert.deepEqual(appels, []);
});
