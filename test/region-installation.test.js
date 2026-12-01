import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { valider } from '../server/disposition.js';
import { definirRegion, formaterDateRegionale, fuseauRegional, fuseauReglages, localeReglages } from '../web/public/region.js';

test('la disposition vierge conserve le choix automatique et les réglages explicites priment', () => {
  const d = JSON.parse(readFileSync(new URL('../data/disposition.defaut.json', import.meta.url), 'utf8'));
  const r = valider(d).disposition.reglages;
  assert.equal(r.region.fuseau, 'auto');
  assert.equal(r.region.locale, 'auto');
  definirRegion(r);
  assert.equal(fuseauReglages(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(localeReglages(), navigator.language);
  definirRegion({ region: { fuseau: 'America/Toronto', locale: 'en-GB' } });
  assert.equal(fuseauReglages(), 'America/Toronto');
  assert.equal(localeReglages(), 'en-GB');
});

test('la date civile du fournisseur garde son jour dans le fuseau de Toronto', () => {
  definirRegion({ region: { fuseau: 'America/Toronto', locale: 'fr-FR' } });
  const options = { day: 'numeric', month: 'short' };
  assert.equal(formaterDateRegionale('2026-01-01', options), '1 janv.');
  assert.equal(formaterDateRegionale('2026-01-01T00:30:00Z', options), '31 déc.');
});

test('sans appareil, le serveur conserve son repli régional même si Node tourne en UTC', () => {
  const precedent = process.env.TZ;
  process.env.TZ = 'UTC';
  try {
    const r = { region: { fuseau: 'auto', locale: 'auto' } };
    assert.equal(fuseauRegional(r), 'Europe/Paris');
    definirRegion(r);
    assert.equal(fuseauReglages(), 'UTC');
    assert.equal(fuseauRegional({ region: { fuseau: 'America/Toronto' } }), 'America/Toronto');
  } finally {
    if (precedent === undefined) delete process.env.TZ;
    else process.env.TZ = precedent;
  }
});
