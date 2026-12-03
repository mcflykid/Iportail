import assert from 'node:assert/strict';
import test from 'node:test';
import { iconeSysteme } from '../web/public/affichage.js';
import { definirRegion } from '../web/public/region.js';

test('le lanceur Calendrier réserve son fond à la date locale et conserve son nom accessible', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-03T00:30:00Z') });
  class Element {
    enfants = [];
    attributs = {};
    classList = { add: () => {} };
    constructor(tag) { this.tag = tag; }
    append(...enfants) { this.enfants.push(...enfants); }
    setAttribute(cle, valeur) { this.attributs[cle] = valeur; }
    addEventListener() {}
  }
  globalThis.document = {
    createElement: tag => new Element(tag),
    body: { dataset: { icones: 'sombre' } },
  };
  globalThis.MutationObserver = class { observe() {} };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.MutationObserver;
    definirRegion({});
  });

  for (const [dansDock, locale, fuseau, jour, numero] of [
    [false, 'fr-FR', 'Europe/Paris', 'Jeu.', '3'],
    [true, 'en-GB', 'America/New_York', 'Wed', '2'],
  ]) {
    definirRegion({ region: { locale, fuseau } });
    const bouton = iconeSysteme('calendrier', { dansDock });
    assert.equal(bouton.attributs['aria-label'], 'Calendrier');
    const [tuile, etiquette] = bouton.enfants;
    assert.equal(tuile.attributs['aria-hidden'], 'true');
    assert.equal(etiquette?.textContent, dansDock ? undefined : 'Calendrier');
    const [date, ...motifs] = tuile.enfants;
    assert.deepEqual(motifs.map(element => element.tag), [], 'le fond ne contient aucun pictogramme');
    assert.equal(date.className, 'cal-date');
    assert.deepEqual(date.enfants.map(element => element.textContent), [jour, numero]);
  }
});
