// Gabarit commun des fenêtres : un seul seuil de navigation compacte (760 px utiles),
// partagé entre CSS et JavaScript, et un seul trait d’accueil pour les apps du socle.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SEUIL_COMPACT, estCompact } from '../web/public/seuils.js';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');
const sansCommentaires = (texte) => texte.replace(/\/\*[\s\S]*?\*\//g, '');

test('le seuil compact vaut 760 px, comme le jeton --seuil-compact', () => {
  assert.equal(SEUIL_COMPACT, 760);
  assert.equal(estCompact(760), true);
  assert.equal(estCompact(761), false);
  assert.match(lire('web/public/jetons.css'), /--seuil-compact: 760px;/);
});

test('les fenêtres du socle basculent en un volet au même seuil', () => {
  // Conteneurs de navigation des fenêtres : barre latérale + détail au-dessus, un volet en dessous.
  const attendus = [
    ['web/admin/fenetre-reglages.css', /@container reglages \((max|min)-width: ?(\d+)px\)/g],
    ['web/public/style.css', /@container (?:visiteur|actualites) \((max)-width: ?(\d+)px\)/g],
    ['web/public/app-source.css', /@container app-source \((max|min)-width: ?(\d+)px\)/g],
  ];
  for (const [fichier, motif] of attendus) {
    const trouves = [...sansCommentaires(lire(fichier)).matchAll(motif)];
    assert.ok(trouves.length, `${fichier} : aucun seuil de fenêtre`);
    for (const [requete, borne, valeur] of trouves) {
      assert.equal(Number(valeur), borne === 'max' ? 760 : 761, `${fichier} : ${requete}`);
    }
  }
  for (const fichier of ['web/admin/fenetre-reglages.js', 'web/admin/composants-ios.js']) {
    const source = lire(fichier);
    assert.match(source, /from '\/app\/seuils\.js'/, `${fichier} importe le seuil commun`);
    assert.doesNotMatch(source, /<=\s*(?:720|760)\b/, `${fichier} : seuil écrit en dur`);
  }
});

test('les apps du socle gardent le trait d’accueil commun, toujours visible', () => {
  const css = sansCommentaires(lire('web/public/style.css'));
  const variantes = [...css.matchAll(/([^{}]*\.trait-accueil::before)\s*\{([^}]*)\}/g)]
    .filter(([, selecteur, corps]) => /fenetre/.test(selecteur) && /background|height/.test(corps))
    .map(([, selecteur]) => selecteur.trim());
  assert.deepEqual(variantes, [], 'aucune app du socle ne redessine le trait d’accueil');
});
