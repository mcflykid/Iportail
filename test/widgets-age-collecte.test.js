import assert from 'node:assert/strict';
import test from 'node:test';
import { lireEnteteReleve } from '../web/public/dom.js';
import { marquerReleve } from '../web/public/releve.js';

test('le pied des listes se met à jour avec la collecte et affiche Indisponible sans date', (t) => {
  const elements = [];
  const carte = {
    matches: selecteur => selecteur === '.avec-age-collecte' || selecteur === '#pages .carte',
    querySelector: selecteur => selecteur === ':scope > .widget-releve' ? elements[0] : null,
    append: element => elements.push(element),
    dataset: {},
  };
  const precedent = globalThis.document;
  globalThis.document = {
    createElement: localName => ({
      localName, attributs: {}, dataset: {}, append() {},
      setAttribute(nom, valeur) { this.attributs[nom] = valeur; },
      replaceWith(element) { elements.splice(0, 1, element); },
    }),
  };
  t.after(() => { globalThis.document = precedent; });

  marquerReleve(carte, undefined, 120_000);
  assert.equal(elements.length, 1);
  assert.equal(elements[0].className, 'widget-releve');
  assert.equal(elements[0].textContent, 'Indisponible');
  const info = lireEnteteReleve(new Headers({ 'X-Releve-Age': '60', 'X-Releve-Cycle': '120' }), 120_000);
  marquerReleve(carte, info, 150_000);
  assert.equal(elements.length, 1);
  assert.equal(elements[0].localName, 'time');
  assert.equal(elements[0].attributs.datetime, '1970-01-01T00:01:00.000Z');
  assert.equal(elements[0].textContent, '2 min');
  assert.equal(elements[0].dataset.releve, 'frais');
  marquerReleve(carte, { ...info, age: 241_000 }, 150_000);
  assert.equal(elements[0].dataset.releve, 'perime');
  marquerReleve(carte, undefined, 150_000);
  assert.equal(elements.length, 1);
  assert.equal(elements[0].localName, 'span');
  assert.equal(elements[0].textContent, 'Indisponible');
});

test('un cycle seul ne donne pas une date de collecte', () => {
  assert.equal(lireEnteteReleve(new Headers({ 'X-Releve-Cycle': '120' })), null);
});

test('Plex et Kavita datent le résultat conservé en cache et la démonstration reste sans date', async (t) => {
  const { creerMedias } = await import('../server/medias/index.js');
  const { avecReleves, entetesReleve } = await import('../server/releve.js');
  let instant = 100_000;
  t.mock.method(Date, 'now', () => instant);
  t.mock.method(globalThis, 'fetch', async url => new URL(url).pathname.startsWith('/library/')
    ? Response.json({ MediaContainer: { Metadata: [{ title: 'Film fictif', addedAt: 1 }] } })
    : Response.json([{ name: 'Livre fictif' }]));
  const medias = creerMedias({ env: {
    PLEX_URL: 'http://127.0.0.1', PLEX_TOKEN: 'plex-fictif',
    KAVITA_URL: 'http://127.0.0.1', KAVITA_KEY: 'kavita-fictif',
  } });
  const demo = creerMedias({ env: {} });
  async function verifier(lecteur, age) {
    for (const sorte of ['recents', 'livres']) {
      await avecReleves(async () => {
        assert.ok((await lecteur.lister(sorte)).elements.length);
        assert.equal(entetesReleve()['X-Releve-Age'], age);
      });
    }
  }
  await verifier(demo, undefined);
  await verifier(medias, '0');
  instant += 40_000;
  await verifier(medias, '40');
});
