import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectionPublique, valider } from '../server/disposition.js';
import { FAMILLES, familleDe, natureDe, serviceSansDocker } from '../web/public/services-modele.js';

const base = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));

test('un ancien widget conteneur qui décrit un matériel devient un widget d’appareil, sans nom Docker', () => {
  const d = base();
  d.widgets.ancienne = { type: 'prive-conteneur', label: 'Xbox du salon', config: { conteneur: 'xbox', service: 'xbox', app: 'aucune' } };
  d.widgets.hp = { type: 'prive-appareil', label: 'HP', config: { appareil: 'hp' } };
  const r = valider(d);
  assert.equal(r.ok, true, JSON.stringify(r.erreurs));
  assert.deepEqual(r.disposition.widgets.ancienne, { type: 'prive-appareil', label: 'Xbox du salon', config: { appareil: 'xbox', app: 'aucune' } });
  assert.deepEqual(r.disposition.widgets.hp.config, { appareil: 'imprimante' });
});

test('un vrai conteneur reste un widget conteneur et un appareil inconnu est refusé', () => {
  const d = base();
  d.widgets.sonarr = { type: 'prive-conteneur', label: 'Sonarr', config: { conteneur: 'sonarr', service: 'sonarr' } };
  assert.equal(valider(d).disposition.widgets.sonarr.type, 'prive-conteneur');
  d.widgets.pirate = { type: 'prive-appareil', label: 'X', config: { appareil: '192.0.2.5' } };
  assert.equal(valider(d).ok, false);
});

test('la disposition par défaut place les appareils sur une page privée et rien n’en sort publiquement', () => {
  const v = valider(base()).disposition;
  const appareils = Object.entries(v.widgets).filter(([, w]) => w.type === 'prive-appareil').map(([, w]) => w.config.appareil);
  for (const a of ['freebox', 'synology', 'imprimante', 'playstation', 'xbox', 'appletv']) assert.ok(appareils.includes(a), a);
  const publique = JSON.stringify(projectionPublique(v));
  assert.ok(!publique.includes('prive-appareil'));
});

test('le registre range chaque chose dans une nature et une famille connues', () => {
  assert.equal(natureDe('xbox'), 'materiel');
  assert.equal(natureDe('sonarr'), 'service');
  assert.equal(natureDe('conteneur'), 'conteneur');
  assert.equal(serviceSansDocker('playstation'), true);
  assert.equal(serviceSansDocker('plex'), false);
  for (const [id, famille] of [['xbox', 'Appareils'], ['playstation', 'Appareils'], ['sonarr', 'Automatisation'], ['plex', 'Médias'], ['prive-lumieres', 'Maison'], ['meteo', 'Utilitaires'], ['prive-stats-cpu', 'Serveur Nexus']]) {
    assert.equal(familleDe(id), famille, id);
    assert.ok(FAMILLES.includes(famille));
  }
  assert.equal(familleDe('inconnu', 'Domotique'), 'Maison');
});
