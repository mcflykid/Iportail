// Disposition personnalisée du Centre de contrôle : stockée par appareil, relue de façon sûre et bornée (données fictives).
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CATALOGUE, CLE_STOCKAGE, appliquerDispositionCentre, chargerDispositionCentre, deplacerTuile, ecrireDispositionCentre,
  enregistrerDispositionCentre, lireDispositionCentre, memeDisposition, tailleSuivante,
} from '../web/public/centre-controle-disposition.js';
import { tuilesActives } from '../web/public/centre-controle.js';

const stockage = () => {
  const m = new Map();
  return { m, getItem: (c) => m.get(c) ?? null, setItem: (c, v) => m.set(c, String(v)), removeItem: (c) => m.delete(c) };
};

test('le catalogue couvre chaque tuile du Centre, avec des tailles que la grille sait poser', () => {
  const toutes = tuilesActives(() => true).map((t) => t.cle);
  assert.deepEqual(toutes.filter((cle) => !Object.hasOwn(CATALOGUE, cle)), []);
  for (const { tailles } of Object.values(CATALOGUE)) assert.ok(tailles.every((t) => ['1x1', '2x1', '2x2', '4x1'].includes(t)));
  // La taille par défaut de chaque tuile est permise : rétablir puis enregistrer ne perd rien.
  for (const t of tuilesActives(() => true)) assert.ok(CATALOGUE[t.cle].tailles.includes(t.taille), t.cle);
});

test('une disposition enregistrée est relue telle quelle, puis appliquée aux seules tuiles disponibles', () => {
  const s = stockage();
  const liste = [{ cle: 'theme', taille: '2x1' }, { cle: 'imprimante', taille: '4x1' }, { cle: 'reseau', taille: '2x2' }];
  assert.ok(enregistrerDispositionCentre(liste, s));
  assert.deepEqual(chargerDispositionCentre(s), liste);
  // Atelier désactivé : l'imprimante est masquée, pas oubliée ; une tuile retirée (lecture) ne revient pas d'elle-même.
  const dispo = tuilesActives((id) => id !== 'atelier3d');
  const appliquee = appliquerDispositionCentre(chargerDispositionCentre(s), dispo);
  assert.deepEqual(appliquee.map(({ cle, taille }) => `${cle}:${taille}`), ['theme:2x1', 'reseau:2x2']);
  assert.deepEqual(appliquee[1].ronds, ['vpn', 'freebox', 'wifi', 'internet'], 'la tuile Réseau garde ses ronds');
  assert.equal(JSON.parse(s.m.get(CLE_STOCKAGE)).version, 1);
  assert.equal(enregistrerDispositionCentre('pas une liste', s), false);
  assert.deepEqual(chargerDispositionCentre(s), liste, 'un appel fautif ne touche pas à la disposition gardée');
  enregistrerDispositionCentre(null, s);
  assert.equal(s.m.has(CLE_STOCKAGE), false, 'rétablir le défaut efface la personnalisation');
});

test('le stockage est relu de façon sûre : inconnu, doublon, taille interdite, texte trop long ou illisible', () => {
  assert.equal(lireDispositionCentre(null), null);
  assert.equal(lireDispositionCentre('{'), null);
  assert.equal(lireDispositionCentre('[]'), null);
  assert.equal(lireDispositionCentre(JSON.stringify({ version: 2, tuiles: [] })), null, 'autre version : ignorée');
  assert.deepEqual(lireDispositionCentre(JSON.stringify({ version: 1, tuiles: [] })), [], 'tout retiré : choix gardé');
  assert.equal(lireDispositionCentre(JSON.stringify({ version: 1, tuiles: [{ cle: '<b>', taille: '1x1' }] })), null, 'rien de valide : ignorée');
  assert.equal(lireDispositionCentre(JSON.stringify({ version: 1, tuiles: [{ cle: 'theme', taille: '1x1' }], bourrage: 'x'.repeat(3000) })), null);
  const sale = lireDispositionCentre(JSON.stringify({ version: 1, tuiles: [
    { cle: 'theme', taille: '1x1' }, { cle: 'theme', taille: '2x1' }, { cle: '<img src=x>', taille: '1x1' }, { cle: 'reseau', taille: '1x1' },
    { cle: '__proto__', taille: '1x1' }, { cle: 'constructor', taille: '1x1' }, null, 'verrou', { cle: 'verrou', taille: 3 }, { cle: 'silence', taille: '2x1', html: '<b>' },
  ] }));
  assert.deepEqual(sale, [{ cle: 'theme', taille: '1x1' }, { cle: 'silence', taille: '2x1' }]);
  // Écriture : seules les clés connues partent, sans champ en plus.
  assert.equal(ecrireDispositionCentre([{ cle: 'reglages', taille: '1x1', ronds: ['x'] }, { cle: 'inconnue', taille: '1x1' }]),
    '{"version":1,"tuiles":[{"cle":"reglages","taille":"1x1"}]}');
});

test('un stockage absent, plein ou refusé laisse la disposition par défaut', () => {
  const refuse = { getItem() { throw new Error('refusé'); }, setItem() { throw new Error('plein'); }, removeItem() { throw new Error('refusé'); } };
  assert.equal(chargerDispositionCentre(refuse), null);
  assert.equal(enregistrerDispositionCentre([{ cle: 'theme', taille: '1x1' }], refuse), false);
  assert.equal(chargerDispositionCentre(undefined), null);
});

test('déplacer, changer de taille et comparer deux dispositions', () => {
  const l = ['a', 'b', 'c', 'd'].map((cle) => ({ cle, taille: '1x1' }));
  assert.deepEqual(deplacerTuile(l, 0, 2).map((t) => t.cle), ['b', 'c', 'a', 'd']);
  assert.deepEqual(deplacerTuile(l, 3, -5).map((t) => t.cle), ['d', 'a', 'b', 'c'], 'destination bornée');
  assert.deepEqual(deplacerTuile(l, 9, 0), l, 'position inconnue : rien ne bouge');
  assert.equal(l[0].cle, 'a', 'la liste reçue reste intacte');
  assert.equal(tailleSuivante('theme', '1x1'), '2x1');
  assert.equal(tailleSuivante('theme', '2x1'), '1x1');
  assert.equal(tailleSuivante('reseau', '2x2'), '2x2', 'une seule taille : la poignée ne change rien');
  assert.ok(memeDisposition(l, l.map((t) => ({ ...t }))));
  assert.ok(!memeDisposition(l, deplacerTuile(l, 0, 1)));
});
