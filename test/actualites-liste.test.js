// Affichage « Cartes / Liste » d’Actualités (#882) : mémorisation locale, widget synchronisé, feuille de style propre au module.
// Le rendu (aucune <img>, aucune requête /image/, clavier) est joué par test/actualites-liste-rendu.mjs dans Chromium et WebKit.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

test('le choix d’affichage est mémorisé, annoncé et conservé après rechargement', async () => {
  const stockage = new Map();
  const evenements = [];
  globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, v) };
  globalThis.dispatchEvent = (e) => evenements.push(e.detail);
  const { lireAffichage, memoriserAffichage } = await import('../modules/actualites/portail/actualites-affichage.js');
  assert.equal(lireAffichage(), 'cartes');
  assert.equal(memoriserAffichage('liste'), 'liste');
  assert.equal(lireAffichage(), 'liste');
  assert.equal(memoriserAffichage('n’importe quoi'), 'cartes');
  assert.deepEqual(evenements, ['liste', 'cartes']);
  stockage.set([...stockage.keys()][0], 'valeur inconnue');
  assert.equal(lireAffichage(), 'cartes');
  globalThis.localStorage = { getItem() { throw new Error('bloqué'); }, setItem() { throw new Error('bloqué'); } };
  assert.equal(lireAffichage(), 'cartes');
  assert.equal(memoriserAffichage('liste'), 'liste');
  delete globalThis.localStorage;
  delete globalThis.dispatchEvent;
});

test('l’app et le widget partagent la même clé, et le CSS reste dans la feuille du module', () => {
  const affichage = lire('modules/actualites/portail/actualites-affichage.js');
  const cle = /const CLE = '([^']+)'/.exec(affichage)?.[1];
  const evenement = /EVENEMENT_AFFICHAGE = '([^']+)'/.exec(affichage)?.[1];
  assert.ok(cle && evenement);
  // Le widget vit dans l’app (portail/widgets/) et lit le choix par le même module que l’app : même clé, même événement.
  const widget = lire('modules/actualites/portail/widgets/actualites.js');
  assert.match(widget, /import \{ EVENEMENT_AFFICHAGE, lireAffichage \} from '\.\.\/actualites-affichage\.js';/);
  assert.ok(widget.includes('lireAffichage()') && widget.includes('(EVENEMENT_AFFICHAGE, suivreAffichage)'), 'le widget lit le choix et suit l’événement de l’app');
  assert.ok(lire('modules/actualites/portail/actualites.js').includes("chargerFeuille('/app/modules/actualites/actualites.css')"));
  assert.equal(/actualites-|\.actu-/.test(lire('web/public/style.css').replace(/\.tuile\.actualites-icone|actualites-pastille(?![\w-])|\.actualites-fenetre \*|\.actu(?:-etat)?\b/g, '')), false,
    'le style d’Actualités vit dans modules/actualites/portail/actualites.css');
  const css = lire('modules/actualites/portail/actualites.css');
  assert.equal(/#[0-9a-f]{3,8}\b|rgba?\(|\bhsla?\(/i.test(css), false, 'aucune couleur en dur');
  assert.equal(/border-radius:[^;]*\d+px/.test(css.replace(/calc\((?:[^()]|\([^()]*\))*\)/g, '')), false, 'aucun rayon en dur');
});
