import { sourceEditeur } from './sources-reglages.mjs';
// Noms des tailles de widget : Petit, Moyen, Grand, Énorme, dans cet ordre, depuis une seule source.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { FORMATS_WIDGETS, NOMS_TAILLES, libelleTaille, trierTailles } from '../web/public/formats-widgets.js';
import { FORMATS_MACHINES, FORMATS_SERVICES, formatsAppareil, APPAREILS_MULTIMEDIAS } from '../web/public/services-modele.js';
import { VARIANTES_WIDGETS } from '../web/public/widgets-variantes.js';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

test('les quatre noms de taille, dans l’ordre des tailles', () => {
  assert.deepEqual(NOMS_TAILLES, ['Petit', 'Moyen', 'Grand', 'Énorme']);
  assert.deepEqual(trierTailles([[4, 6], [4, 4], [2, 2], [4, 2]]).map((t) => libelleTaille(...t)), NOMS_TAILLES);
});

test('toutes les tailles proposées portent un de ces noms, sans doublon dans une même liste', () => {
  // L'éditeur importe des adresses « /app/… » que Node ne résout pas : ses listes sont lues dans la source.
  const bloc = sourceEditeur().match(/export const TAILLES_AUTORISEES = \{[\s\S]*?\n\};/)[0];
  const editeur = [...bloc.matchAll(/\[(\[\d, \d\](?:, \[\d, \d\])*)\]/g)].map(([liste]) => JSON.parse(liste));
  assert.ok(editeur.length > 10);
  const listes = [...Object.values(FORMATS_WIDGETS), ...editeur, ...Object.values(FORMATS_SERVICES), FORMATS_MACHINES,
    ...['enedis', 'synology', 'freebox', 'imprimante', ...APPAREILS_MULTIMEDIAS].map(formatsAppareil),
    ...Object.values(VARIANTES_WIDGETS).flatMap((variantes) => Object.values(variantes).map((v) => v.tailles))];
  for (const liste of listes) {
    const noms = trierTailles(liste).map((t) => libelleTaille(...t));
    assert.deepEqual(noms, NOMS_TAILLES.filter((nom) => noms.includes(nom)), JSON.stringify(liste));
  }
});

test('aucun écran ne redéfinit les noms de taille', () => {
  for (const chemin of ['web/public/menu-contextuel.js', 'web/admin/editeur.js']) {
    const source = chemin === 'web/admin/editeur.js' ? sourceEditeur() : lire(chemin);
    assert.match(source, /import \{[^}]*libelleTaille[^}]*\} from '[^']*formats-widgets\.js'/, chemin);
    assert.doesNotMatch(source, /'(Petit|Moyen|Grand|Énorme|Très grand)'/, chemin);
  }
});

test('clavier : la rangée des tailles est une seule ligne, et le focus revient au widget redimensionné', () => {
  assert.match(lire('web/public/menu-contextuel.js'), /else if \(delta\) lignes\[/);
  assert.match(sourceEditeur(), /ancreElement\(vise\.p, vise\.type, vise\.id\)\?\.focus/);
});

test('le panneau « Modifier » propose les tailles de la variante enregistrée', () => {
  assert.match(sourceEditeur(), /choixVariante \? choixVariante\.value : objet\.config\.variante/);
});

test('#942 : Grand par défaut pour le Classement, Moyen pour les Sorties et les Actualités, Petit seul pour la Consommation', () => {
  assert.deepEqual(FORMATS_WIDGETS['media-classement'], [[4, 4], [4, 2]]);
  assert.deepEqual(FORMATS_WIDGETS.sorties, [[4, 2], [4, 4]]);
  assert.deepEqual(FORMATS_WIDGETS.actualites, [[4, 2], [4, 4]]);
  assert.deepEqual(FORMATS_WIDGETS['prive-consommation'], [[2, 2]]);
});
