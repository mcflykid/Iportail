// Le fond d'écran n'est plus une page de Réglages : l'éditeur s'ouvre depuis le menu de modification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lire = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const reglages = lire('../web/admin/fenetre-reglages.js');
const editeur = lire('../web/admin/editeur.js');

test('Réglages ne contient plus de page « Fond d’écran »', () => {
  assert.ok(!reglages.includes('Fond d’écran'));
  assert.ok(!reglages.includes('ouvrirFond'));
  assert.ok(!reglages.includes('fond/supprimer'));
  assert.ok(!/\['fond',/.test(reglages));
});

test('le menu de modification a quatre entrées dans l’ordre d’iPadOS', () => {
  const ordre = ['Ajouter un widget', 'Personnaliser', 'Modifier le fond d’écran', 'Modifier les pages']
    .map((t) => editeur.indexOf(`commande('${t}'`));
  assert.ok(ordre.every((i) => i > 0));
  assert.deepEqual([...ordre].sort((a, b) => a - b), ordre);
});

test('le panneau du fond ne propose plus d’envoyer une photo', () => {
  assert.ok(!editeur.includes("api('fond/supprimer'"));
  assert.ok(!editeur.includes('Ajouter une photo'));
  assert.ok(!editeur.includes("api('fond', {"));
});
