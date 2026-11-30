import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ICONES, PALETTE, REGLES, TAILLE, construireSVG, contraste, couleurs } from '../outils/icones/famille.mjs';
import { ICONES_APPS } from '../web/public/icones-apps.js';

const racine = new URL('../assets/icons-v2/', import.meta.url);
const empreinte = (chemin) => createHash('sha256').update(readFileSync(new URL(chemin, racine))).digest('hex');

test('la famille couvre exactement les icônes qui étaient des gabarits génériques', () => {
  assert.deepEqual(Object.keys(ICONES).sort(), ['bibliotheque', 'fichiers', 'homeassistant', 'maison', 'plex', 'reglages', 'tv']);
  // Les identifiants du registre ne changent pas : plex et homeassistant gardent leur entrée et leurs alias.
  assert.deepEqual(ICONES_APPS.plex, ['Plex', 'plex.png']);
  assert.deepEqual(ICONES_APPS.homeassistant, ['Home Assistant', 'home-assistant.svg', 'homeassistant.svg']);
});

test('chaque PNG de la famille est distinct : plus de gabarit identique partagé entre apps', () => {
  const vus = new Map();
  for (const [id, { dossier }] of Object.entries(ICONES)) {
    for (const suffixe of ['', '-180', '-sombre', '-sombre-180']) {
      const chemin = `${dossier}/${id}${suffixe}.png`;
      const h = empreinte(chemin);
      assert.equal(vus.get(h), undefined, `${chemin} duplique ${vus.get(h)}`);
      vus.set(h, chemin);
    }
  }
});

test('contraste : pictogramme lisible sur son fond, en clair comme en sombre', () => {
  for (const [role, p] of Object.entries(PALETTE)) {
    const clair = couleurs(role, false), sombre = couleurs(role, true);
    for (const fond of clair.fond) assert.ok(contraste(clair.trait, fond) >= REGLES.contrasteClair, `${role} clair ${fond}`);
    for (const fond of sombre.fond) {
      assert.ok(contraste(sombre.trait, fond) >= REGLES.contrasteSombre, `${role} sombre trait ${fond}`);
      assert.ok(contraste(sombre.accent, fond) >= REGLES.contrasteAccentSombre, `${role} sombre accent ${fond}`);
    }
    assert.ok(p.clair.length === 2 && p.sombre.fond.length === 2);
  }
});

test('les SVG générés sont plein cadre, sans ressource externe et dans la zone de sécurité', () => {
  for (const id of Object.keys(ICONES)) for (const sombre of [false, true]) {
    const svg = construireSVG(id, sombre);
    assert.doesNotMatch(svg, /<(?:script|image|foreignObject)\b|href|url\(\s*(?!#)|data:|@import/i, id);
    assert.match(svg, new RegExp(`<rect width="${TAILLE}" height="${TAILLE}" fill="url\\(#f\\)"/>`), id + ' : fond plein cadre');
    assert.match(svg, new RegExp(`stroke-width="${REGLES.trait}"`), id + ' : épaisseur commune');
    assert.equal(construireSVG(id, sombre), svg, id + ' : génération déterministe');
  }
  assert.notEqual(construireSVG('maison', false), construireSVG('maison', true));
  assert.throws(() => construireSVG('inconnu', false), /inconnue/);
});

test('la zone de sécurité laisse au moins 20 % de marge de chaque côté', () => {
  assert.ok((1 - REGLES.tailleGlyphe) / 2 >= 0.2);
});
