import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resultatsRecherche, suggestionsRecherche } from '../web/public/recherche.js';
import { valeurLissee } from '../web/public/widgets.js';
import { FORMATS_WIDGETS } from '../web/public/formats-widgets.js';
import { valider } from '../server/disposition.js';

const defaut = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));

test('Spotlight respecte les sources activées', () => {
  const disposition = {
    reglages: { recherche: { apps: false, pages: false, serveur: false } },
    dock: ['page'], apps: { page: { label: 'Page d’essai' } }, dossiers: {}, widgets: {},
    pages: [{ elements: [] }],
  };
  assert.deepEqual(resultatsRecherche(disposition, 'page'), []);
});

test('un contrôle désactivé dans Réglages porte une raison documentée', () => {
  const source = readFileSync(new URL('../web/admin/fenetre-reglages.js', import.meta.url), 'utf8');
  const documentation = readFileSync(new URL('../docs/reglages.md', import.meta.url), 'utf8');
  for (const ligne of source.split('\n').filter((l) => /(?:\.disabled\s*=|\b(?:disabled|desactive):)/.test(l))) {
    if (/\.disabled\s*=\s*false\s*;/.test(ligne)) continue;
    const raison = ligne.match(/raison-78:\s*([a-z-]+)/)?.[1];
    assert.ok(raison && documentation.includes(`\`${raison}\``), ligne.trim());
  }
});


test('les courbes lissées gardent les interruptions et les relevés bruts', () => {
  const points = [20, 38, 20, null, 40, 42].map((v) => ({ valeurs: [v] }));
  assert.deepEqual(points.map((_, i) => valeurLissee(points, i, 0)), [29, 26, 29, null, 41, 41]);
  assert.equal(points[1].valeurs[0], 38);
});

test('les suggestions sont bornées à 0, 3, 5 ou 8 et suivent la visibilité', () => {
  const apps = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['app-' + i,
    { label: 'App ' + i, href: 'https://example.org/' + i }]));
  const d = { reglages: { recherche: {} }, apps, widgets: {}, dossiers: {}, dock: [],
    pages: [{ elements: Object.keys(apps).slice(0, 8).map((id) => ({ type: 'app', id })) },
      { prive: true, elements: [{ type: 'app', id: 'app-8' }] }] };
  for (const n of [0, 3, 5, 8]) {
    d.reglages.recherche.suggestions = n;
    const lignes = suggestionsRecherche(d, { session: true, privees: false });
    assert.equal(lignes.length, n);
    assert.ok(lignes.every((l) => l.id !== 'app-8' && l.id !== 'app-9'));
  }
});

test('les formats de la tâche sont enregistrables et les placements historiques survivent', () => {
  const historique = valider(defaut, { lectureHistorique: true });
  assert.equal(historique.ok, true);
  assert.deepEqual(valider(historique.disposition).disposition.pages, historique.disposition.pages);
  const configurations = { disques: { source: 'nexus' }, 'prive-serveur': { machine: 'nexus' } };
  for (const [type, tailles] of Object.entries(FORMATS_WIDGETS)) {
    for (const [w, h] of tailles) {
      const d = structuredClone(historique.disposition);
      d.widgets.recette = { type, label: 'Recette', config: configurations[type] ?? {} };
      d.pages.push({ id: 'recette', prive: type.startsWith('prive-'), elements: [
        { type: 'widget', id: 'recette', w, h, col: 0, lig: 0 },
      ] });
      const retour = valider(d);
      assert.equal(retour.ok, true, type + ' ' + w + '×' + h + ' ' + JSON.stringify(retour.erreurs));
      assert.equal(retour.disposition.pages.at(-1).elements[0].h, h);
    }
  }
});
