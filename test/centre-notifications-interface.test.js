import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { apercuNonLues, creerBanniere, regrouperEntrees } from '../web/public/centre-notifications.js';

test('les sections suivent minuit à Paris et les groupes suivent la source ou le réglage', () => {
  const date = Date.parse('2026-11-24T23:15:00Z');
  const a = { id: 1, date, source: 'serveur', type: 'raid' };
  const b = { id: 2, date, source: 'serveur', type: 'memoire' };
  const c = { id: 3, date, source: 'services', type: 'service-plex' };
  const d = { id: 4, date: date - 30 * 60_000, source: 'serveur', type: 'raid' };
  const e = { ...a, id: 5 };
  const f = { ...c, id: 6, type: 'service-sonarr' };
  const groupes = (regroupement) => [...regrouperEntrees([a, b, c, d, e, f].map((entree) =>
    ({ ...entree, regroupement })), date)].map(([section, groupes]) =>
    [section, [...groupes.values()].map((g) => g.map((e) => e.id))]);
  assert.deepEqual(groupes('auto'), [['Récentes', [[6], [5, 2, 1], [3]]], ['Plus tôt', [[4]]]]);
  assert.deepEqual(groupes('type'), [['Récentes', [[6], [5, 1], [3], [2]]], ['Plus tôt', [[4]]]]);
  assert.deepEqual(groupes('aucun'), [['Récentes', [[6], [5], [3], [2], [1]]], ['Plus tôt', [[4]]]]);
});

test('une bannière DOM annonce la gravité, dure 5 s, se met en pause et se ferme au glissement', (t) => {
  class Element extends EventTarget {
    constructor(tag) { super(); this.tagName = tag; this.attributs = new Map(); this.enfants = []; }
    setAttribute(k, v) { this.attributs.set(k, v); }
    getAttribute(k) { return this.attributs.get(k); }
    append(...enfants) { this.enfants.push(...enfants); }
    contains() { return false; }
    setPointerCapture() {}
  }
  const precedent = globalThis.document;
  globalThis.document = { createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag) };
  t.after(() => { if (precedent) globalThis.document = precedent; else delete globalThis.document; });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const entree = { titre: 'RAID', texte: 'Dégradé', nomSource: 'Serveur', gravite: 'critique' };
  let fermees = 0;
  const fermer = () => { fermees++; };
  const banniere = creerBanniere(entree, fermer);
  assert.equal(banniere.noeud.enfants[0].getAttribute('role'), 'alert');
  const ordinaire = creerBanniere({ ...entree, gravite: 'avertissement' }, fermer);
  assert.equal(ordinaire.noeud.enfants[0].getAttribute('role'), 'status');
  ordinaire.annuler();
  t.mock.timers.tick(1000);
  banniere.noeud.dispatchEvent(new Event('pointerenter'));
  t.mock.timers.tick(8000);
  assert.equal(fermees, 0);
  banniere.noeud.dispatchEvent(new Event('pointerleave'));
  t.mock.timers.tick(3999);
  assert.equal(fermees, 0);
  t.mock.timers.tick(1);
  assert.equal(fermees, 1);

  const autre = creerBanniere(entree, fermer);
  const pointeur = (type, x) => Object.assign(new Event(type), { isPrimary: true, button: 0, pointerId: 2, clientX: x, clientY: 5 });
  autre.noeud.dispatchEvent(pointeur('pointerdown', 10));
  autre.noeud.dispatchEvent(pointeur('pointerup', 100));
  assert.equal(fermees, 2);

  const css = readFileSync(new URL('../web/public/style.css', import.meta.url), 'utf8');
  assert.match(css, /body\.reduire-animations \.notifications-bannieres \.notification-banniere \{\s*animation: none/);
});

test('minuit à Paris ne change pas la section tant que le jour du portail continue à New York', async () => {
  const { definirRegion } = await import('../web/public/region.js');
  const maintenant = Date.parse('2026-11-30T23:01:00Z');
  const entrees = [{ id: 1, date: maintenant - 120_000, source: 'serveur', type: 'raid' }];
  try {
    definirRegion({ region: { fuseau: 'America/New_York' } });
    assert.deepEqual([...regrouperEntrees(entrees, maintenant).keys()], ['Récentes']);
  } finally {
    definirRegion({});
  }
  assert.deepEqual([...regrouperEntrees(entrees, maintenant).keys()], ['Plus tôt']);
});

test('l’aperçu rapide ne garde que les trois dernières non lues', () => {
  const date = Date.parse('2026-12-02T09:00:00Z');
  const n = (id, minutes, lu = false) => ({ id, date: date - minutes * 60_000, lu });
  const entrees = [n(1, 50), n(2, 5, true), n(3, 40), n(4, 10), n(5, 10), n(6, 1, true), n(7, 30)];
  assert.deepEqual(apercuNonLues(entrees).map((e) => e.id), [5, 4, 7]);
  assert.deepEqual(apercuNonLues(entrees.filter((e) => e.lu)), []);
  assert.equal(apercuNonLues([n(8, 1), n(9, 2)]).length, 2);
});
