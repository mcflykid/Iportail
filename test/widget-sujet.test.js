import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { projectionPublique, valider } from '../server/disposition.js';
import { varianteWidget, sujetsActualites } from '../web/public/widgets-variantes.js';
import { rubriquesActualites } from '../modules/actualites/portail/rubriques-widget.js';

test('Grand distingue les deux premiers titres des non lus ou de la suite', () => {
  const elements = [1, 2, 3, 4, 5].map(id => ({ id }));
  const sections = [{ id: 'recents', elements }, { id: 'non-lus', elements: elements.slice(1) }];
  assert.deepEqual(rubriquesActualites({ sections }), [
    { titre: 'À la une', elements: elements.slice(0, 2) }, { titre: 'Non lus', elements: elements.slice(2, 4) },
  ]);
  assert.deepEqual(rubriquesActualites({ elements })[1], { titre: 'À suivre', elements: elements.slice(2, 4) });
  assert.deepEqual(rubriquesActualites({ elements: [] }), []);
});

test('Sujet propose la première rubrique puis les chaînes, sans choix inventé', () => {
  assert.deepEqual(sujetsActualites({ categories: ['Arts'], sources: [{ id: 2, titre: 'Journal' }] }),
    [['categorie:Arts', 'Arts'], ['source:2', 'Journal']]);
  assert.deepEqual(sujetsActualites({}), []);
  assert.deepEqual(varianteWidget('actualites', 'sujet').tailles, [[4, 2], [4, 4]]);
});

test('Sujet est relu sur une page privée et exclu de la projection publique', () => {
  const d = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
  const config = { variante: 'sujet', sujet: 'categorie:Arts' };
  d.widgets.journal = { type: 'actualites', label: 'Sujet', config };
  const page = { id: 'titres-prives', prive: true, elements: [{ type: 'widget', id: 'journal', col: 0, lig: 0, w: 4, h: 2 }] };
  d.pages.push(page);
  for (const choix of ['categorie:Arts', 'source:2']) {
    config.sujet = choix;
    const v = valider(d);
    assert.ok(v.ok, JSON.stringify(v.erreurs));
    assert.deepEqual(valider(v.disposition).disposition.widgets.journal.config, config);
    assert.equal(projectionPublique(v.disposition).widgets.journal, undefined);
  }
  page.prive = false;
  assert.equal(valider(d).ok, false);
  page.prive = true;
  config.sujet = 'source:0';
  assert.equal(valider(d).ok, false);
});

test('Grand place les images à droite et limite les titres à deux lignes', () => {
  const lire = fichier => readFileSync(new URL('../' + fichier, import.meta.url), 'utf8');
  const css = lire('modules/actualites/portail/actualites.css');
  assert.match(css, /\.actu-rubriques \.actu-miniature \{[^}]*grid-column: 2;[^}]*place-self: center/);
  assert.match(css, /\.actu-rubriques \.actu-titre \{[^}]*-webkit-line-clamp: 2/);
  assert.match(css, /\.actu \.actu-rubriques \{[^}]*overflow: hidden/);
  assert.match(lire('web/admin/editeur-widgets.js'), /champ\('Sujet ou chaîne', choix\)/);
});

test('Sujet vide centre le message et le filtre ne change pas si le sujet disparaît', () => {
  const css = readFileSync(new URL('../modules/actualites/portail/actualites.css', import.meta.url), 'utf8');
  assert.match(css, /\.actu-moyen \.actu-vide \{ grid-row: 1 \/ -1;/);
  const code = readFileSync(new URL('../modules/actualites/portail/widgets/actualites.js', import.meta.url), 'utf8');
  assert.match(code, /w.config.sujet \? choix.find/);
  assert.match(code, /vide: 'Aucun article'/);
});
