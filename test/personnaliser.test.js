import { sourceEditeur } from './sources-reglages.mjs';
// Personnaliser (feuille basse), annuler / rétablir pas à pas, Transparent et Teinté sur les widgets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hexDepuisTeinte, teinteDepuisHex } from '../web/admin/couleur-teinte.js';

const lire = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const editeur = sourceEditeur();
const feuille = lire('../web/admin/personnaliser.js');
const style = lire('../web/public/style.css');
const css = lire('../web/admin/editeur.css');

test('la teinte du curseur arc-en-ciel survit à l’aller-retour couleur', () => {
  for (const h of [0, 20, 60, 120, 180, 240, 300, 355]) {
    const hex = hexDepuisTeinte(h);
    assert.match(hex, /^#[a-f0-9]{6}$/);
    assert.ok(Math.abs(teinteDepuisHex(hex) - h) <= 1, `teinte ${h} -> ${hex} -> ${teinteDepuisHex(hex)}`);
  }
  assert.equal(teinteDepuisHex('#808080'), 0, 'un gris n’a pas de teinte');
});

test('« Personnaliser » ouvre la feuille basse et non plus Réglages > Apparence', () => {
  assert.ok(editeur.includes('creerPersonnaliser('));
  assert.ok(editeur.includes('const ouvrirPersonnaliser = () => personnalisation.ouvrir();'));
  assert.ok(!editeur.includes("fenetre.ouvrir('apparence')"));
  for (const nom of ['Par défaut', 'Sombre', 'Transparent', 'Teinté']) assert.ok(feuille.includes(`'${nom}'`), nom);
  for (const nom of ['Clair', 'Sombre', 'Automatique']) assert.ok(feuille.includes(`'${nom}'`), nom);
});

test('la feuille respecte les règles du projet (pas de innerHTML, pas de style en ligne, pas de !important)', () => {
  assert.ok(!/innerHTML|insertAdjacentHTML|\.style\.|setAttribute\('style'/.test(feuille));
  assert.ok(!/!important/.test(css.slice(css.indexOf('/* Feuille « Personnaliser »'))));
  assert.ok(!/!important/.test(style.slice(style.indexOf('/* Personnaliser (25/11/2026)'))));
});

test('annuler et rétablir pas à pas remplacent le seul « Annuler » global', () => {
  assert.ok(editeur.includes('function pasHistorique(sens)'));
  assert.ok(editeur.includes('pasHistorique(-1)') && editeur.includes('pasHistorique(1)'));
  assert.ok(editeur.includes("'Annuler la dernière modification'") && editeur.includes("'Rétablir la modification annulée'"));
  // Le retour à l'état enregistré reste accessible : appui long ou Maj + clic sur ↶.
  assert.ok(editeur.includes('e.shiftKey') && editeur.includes('void annuler()'));
  // L'historique se nourrit de redessiner() : aucune fonction de modification n'a à le connaître.
  assert.ok(/majPoints\(\); surVue\(modele, privees\);\n\s+if \(!enEdition\) return;\n\s+noterChangement\(\);/.test(editeur));
});

test('Transparent et Teinté s’appliquent aussi aux widgets', () => {
  const fin = style.slice(style.indexOf('/* Personnaliser (25/11/2026)'));
  for (const sorte of ['transparent', 'teinte']) assert.ok(fin.includes(`[data-icones="${sorte}"] #pages .carte.carte`), sorte);
  assert.ok(fin.includes('--lum-noir') && fin.includes('--lum-blanc'));
  assert.ok(lire('../web/public/affichage.js').includes("'--lum-noir'"));
});
