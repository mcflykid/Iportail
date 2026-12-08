// Réglages > Conteneurs ne liste que des conteneurs Docker ou des services liés à un conteneur ; jamais un appareil.
import assert from 'node:assert/strict';
import test from 'node:test';
import { entreesReglages } from '../web/public/entrees-reglages.js';

const noms = (groupes) => groupes.flatMap(([, entrees]) => entrees.map(({ w }) => w.label));
const appareil = (id) => ({ type: 'prive-appareil', label: id, config: { appareil: id } });

test('un appareil ne figure jamais dans Conteneurs', () => {
  const materiels = ['appletv', 'freebox', 'synology', 'xbox', 'playstation', 'imprimante', 'netgear', 'enedis', 'hue'];
  const widgets = Object.fromEntries(materiels.map((id) => [id, appareil(id)]));
  widgets.ancien = { type: 'prive-conteneur', label: 'ancien', config: { conteneur: 'x', service: 'hue' } };
  widgets.catalogue = { type: 'prive-catalogue', label: 'catalogue', config: { service: 'appletv', conteneur: 'y' } };
  widgets.web = { type: 'prive-conteneur', label: 'exemple-web', config: { conteneur: 'exemple-web' } };
  const { conteneurs, appareils } = entreesReglages({ widgets, pages: [] });
  assert.deepEqual(noms(conteneurs), ['exemple-web']);
  const reglables = appareils.flatMap(([, e]) => e);
  for (const id of materiels.filter((id) => id !== 'hue')) {
    assert.ok(reglables.some(({ source }) => source === id), id + ' reste réglable');
  }
  // Le service du catalogue lié à un appareil reste réglable sous sa propre entrée, avec sa source.
  assert.ok(reglables.some(({ id, w, source }) => id === 'catalogue' && w.type === 'prive-catalogue' && source === 'appletv'),
    'le service du catalogue reste réglable');
});

test('un service du catalogue n’est un conteneur que s’il en désigne un', () => {
  const { conteneurs, appareils } = entreesReglages({ pages: [], widgets: {
    lie: { type: 'prive-catalogue', label: 'lié', config: { service: 'exemple', conteneur: 'exemple' } },
    api: { type: 'prive-catalogue', label: 'api seule', config: { service: 'autre' } },
  } });
  assert.deepEqual(noms(conteneurs), ['lié']);
  assert.deepEqual(noms(appareils), ['api seule']);
});

test('un appareil à plusieurs widgets n’apparaît qu’une fois, celui posé sur une page en priorité', () => {
  const { appareils } = entreesReglages({
    widgets: { debits: appareil('freebox'), principal: appareil('freebox') },
    pages: [{ elements: [{ type: 'widget', id: 'principal' }] }],
  });
  assert.deepEqual(appareils.flatMap(([, e]) => e.map(({ id }) => id)), ['principal']);
});

// Inventaire des intrus possibles : appareils, sources réseau, services externes, formats anciens.
test('toute ligne de Conteneurs désigne un conteneur Docker, quelle que soit la famille d’intrus', () => {
  const widgets = {};
  const ajouter = (type, config) => { widgets['w' + Object.keys(widgets).length] = { type, label: 'intrus', config }; };
  for (const service of ['airvpn', 'meteo', 'enedis', 'netgear']) ajouter('prive-catalogue', { service });
  for (const service of ['freebox', 'synology', 'imprimante', 'playstation', 'xbox', 'appletv']) {
    ajouter('prive-conteneur', { conteneur: service, service });
    ajouter('prive-catalogue', { service });
  }
  ajouter('prive-appareil', { appareil: 'freebox', variante: 'debits' });
  ajouter('prive-machines', {});
  ajouter('prive-lumieres', {});
  ajouter('prive-camera', {});
  assert.deepEqual(noms(entreesReglages({ widgets, pages: [] }).conteneurs), []);
});
