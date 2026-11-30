import test from 'node:test';
import assert from 'node:assert/strict';
import { avecAppsServices } from '../server/prive/apps-services.js';
const icone = () => '/assets/icons/portail.png';

test('les services configurés ont une icône privée sans mutation de la disposition enregistrée', () => {
  const d = { apps: {}, widgets: { recents: { label: 'Plex', config: { service: 'plex' } } } };
  const original = structuredClone(d);
  const acces = { plex: [{ id: 'url', secret: false, valeur: 'https://media.example.test/' },
    { id: 'cle', secret: true, valeur: 'secret-factice-ne-doit-pas-sortir' }] };
  const r = avecAppsServices(d, acces, icone);
  assert.equal(r.apps.plex.label, 'Plex');
  assert.equal(r.apps.plex.href, 'https://media.example.test/');
  assert.equal(JSON.stringify(r).includes('secret-factice'), false);
  assert.deepEqual(d, original);
});

test('une app personnalisée est conservée et aucune icône ne reprend une adresse contenant des identifiants', () => {
  const app = { label: 'Plex', href: 'https://choisi.example.test/', icone: icone() };
  const d = { apps: { films: app }, widgets: {} };
  const acces = Object.fromEntries([
    ['plex', 'https://source.example.test/'], ['kavita', 'https://user:password@source.example.test/'],
    ['sonarr', 'https://source.example.test/?token=factice'], ['hp', 'http://hp.example.test/'],
    ['homeassistant', 'http://ancien.example.test/'],
  ].map(([id, valeur]) => [id, [{ id: 'url', secret: false, valeur }]]));
  assert.deepEqual(avecAppsServices(d, acces, icone).apps, d.apps);
});
