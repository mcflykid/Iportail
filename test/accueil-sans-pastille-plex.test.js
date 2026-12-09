// #871 : l'accueil n'a plus de pastille « Plex · En cours de lecture » ; le widget Plex montre toujours la lecture en cours.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { rendreLecture } from '../web/public/widget-lecture.js';

const lire = (chemin) => readFileSync(new URL(chemin, import.meta.url), 'utf8');

test('l’accueil ne contient plus la pastille d’activité Plex', () => {
  for (const fichier of ['../web/public/index.html', '../web/public/main.js']) {
    assert.doesNotMatch(lire(fichier), /activite-accueil|ActiviteAccueil/, fichier);
  }
  for (const orphelin of ['activite-accueil.js', 'activite-accueil.css']) {
    assert.equal(existsSync(new URL('../web/public/' + orphelin, import.meta.url)), false, orphelin);
  }
});

test('le widget Plex affiche toujours la lecture en cours', (t) => {
  class Element {
    enfants = [];
    attributs = {};
    style = { setProperty() {} };
    constructor(tag) { this.tag = tag; }
    append(...enfants) { this.enfants.push(...enfants); }
    setAttribute(cle, valeur) { this.attributs[cle] = valeur; }
    addEventListener() {}
    get texte() { return [this.textContent ?? '', ...this.enfants.map((e) => e.texte ?? '')].join(' '); }
  }
  globalThis.document = { createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag), body: { dataset: {} } };
  t.after(() => { delete globalThis.document; });
  const noeuds = rendreLecture({ lectures: [{ titre: 'Une nuit à l’observatoire', etat: 'lecture', progression: 42, restant: 51 }] }, 'moyen');
  const texte = noeuds.map((n) => n.texte).join(' ');
  assert.match(texte, /Une nuit à l’observatoire/);
  assert.match(texte, /51 min restantes/);
  assert.doesNotMatch(texte, /Aucune lecture en cours/);
});
