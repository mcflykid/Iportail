// Figures du guide d’entretien et jeu de démonstration : contrôles sans navigateur.
import assert from 'node:assert/strict';
import test from 'node:test';
import { GUIDE } from '../portail/guide-entretien.js';
import { FIGURES } from '../portail/figures-entretien-formes.js';
import { MACHINES, carnetDemo, etatDemo, impressionsDemo, reponseDemo } from './donnees-demo.mjs';

const FORMES = new Set(['path', 'rect', 'circle']);
const CLASSES = new Set(['f', 'a', 'p']);

test('chaque étape du guide a une figure titrée, faite de formes simples et sans élément externe', () => {
  assert.deepEqual(Object.keys(FIGURES).sort(), Object.keys(GUIDE).sort());
  for (const [id, [titre, formes]] of Object.entries(FIGURES)) {
    assert.ok(titre.length > 10 && !/[<>]/.test(titre), `titre de ${id}`);
    assert.ok(formes.length >= 2, `contenu de ${id}`);
    for (const { e, c, ...attributs } of formes) {
      assert.ok(FORMES.has(e), `forme ${e} de ${id}`);
      assert.ok(c.split(' ').every((n) => CLASSES.has(n)), `classes de ${id}`);
      for (const [nom, valeur] of Object.entries(attributs)) {
        assert.ok(!/^(href|xlink:href|on)/i.test(nom), `attribut ${nom} de ${id}`);
        assert.ok(!/url\(|http|javascript:/i.test(String(valeur)), `valeur de ${nom} dans ${id}`);
      }
    }
  }
});

test('le jeu de démonstration couvre impression, repos et erreur, bobine presque vide et historique, le tout fictif', () => {
  assert.deepEqual(MACHINES.map((m) => m.scenario), ['impression', 'repos', 'erreur']);
  const statuts = MACHINES.map((m) => etatDemo(m.id).machine.statut.valeur);
  assert.deepEqual(statuts, ['en_cours', 'au_repos', 'erreur']);
  for (const m of MACHINES) {
    const etat = etatDemo(m.id);
    assert.equal(etat.demonstration, true);
    assert.match(etat.imprimantes.find((i) => i.id === m.id).nom, /Démo/);
    const restes = etat.ace.boitiers[0].emplacements.map((s) => s.mesures.quantite_pct.valeur);
    assert.ok(restes.some((v) => v < 10), 'une bobine presque vide');
  }
  assert.ok(impressionsDemo().length >= 6 && impressionsDemo().every((i) => i.nom.startsWith('Démo')));
  for (const rappel of carnetDemo().rappels) assert.ok(GUIDE[rappel.id], `rappel ${rappel.id} relié au guide`);
  assert.ok(reponseDemo('historique/detail', new URLSearchParams({ ref: impressionsDemo()[0].reference })).corps.fiche);
  assert.equal(reponseDemo('inconnue', new URLSearchParams()), null);
});
