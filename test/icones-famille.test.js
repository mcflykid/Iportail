import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ICONES, PALETTE, REGLES, TAILLE, construireSVG, contraste, couleurs } from '../outils/icones/famille.mjs';
import { APPS_SOURCES } from '../web/public/apps-sources-modele.js';
import { cheminIconeSysteme, ICONES_APPS, ICONES_SYSTEME } from '../web/public/icones-apps.js';

const racine = new URL('../assets/icons-v2/', import.meta.url);
const empreinte = (chemin) => createHash('sha256').update(readFileSync(new URL(chemin, racine))).digest('hex');

test('la famille couvre les gabarits génériques et les icônes d’apps jugées peu reconnaissables', () => {
  assert.deepEqual(Object.keys(ICONES).sort(), ['actualites', 'airvpn', 'appletv', 'atelier3d', 'bibliotheque', 'fichiers', 'homeassistant', 'horloge', 'kavita', 'maison', 'meteo', 'musique', 'notifications', 'playstation', 'plex', 'reglages', 'seerr', 'serveur', 'tv', 'xbox']);
  // Les identifiants du registre ne changent pas : plex et homeassistant gardent leur entrée et leurs alias.
  assert.deepEqual(ICONES_APPS.plex, ['Plex', 'plex.png']);
  assert.deepEqual(ICONES_APPS.homeassistant, ['Home Assistant', 'home-assistant.svg', 'homeassistant.svg']);
  // Kavita et Seerr gardent leurs libellés, fichiers d’origine et alias (Jellyseerr).
  assert.deepEqual(ICONES_APPS.kavita, ['Kavita', 'kavita.svg']);
  assert.deepEqual(ICONES_APPS.seerr, ['Seerr', 'seerr.svg', 'jellyseerr.svg']);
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

test('Kavita, Seerr et TV appellent trois usages distincts : rôle de couleur et pictogramme différents', () => {
  const trio = ['kavita', 'seerr', 'tv'];
  assert.equal(new Set(trio.map((id) => ICONES[id].role)).size, 3, 'trois tons de fond différents');
  assert.equal(new Set(trio.map((id) => JSON.stringify(ICONES[id].contour))).size, 3);
  // Les tracés d’origine de la famille ne reprennent ni logo tiers ni gabarit Apple : tout est dessiné par chemins locaux.
  for (const id of trio) for (const sombre of [false, true]) assert.doesNotMatch(construireSVG(id, sombre), /<(?:text|image)\b|font/i, id);
  assert.equal(ICONES.tv.dossier, 'divers');
  assert.equal(ICONES.kavita.dossier, 'apps');
  assert.equal(ICONES.seerr.dossier, 'apps');
});

test('AirVPN utilise les deux variantes de la famille sur ses lanceurs natifs', () => {
  assert.equal(ICONES_SYSTEME.airvpn, 'apps');
  assert.equal(APPS_SOURCES.airvpn.icone, undefined, 'la tuile native ne doit pas être court-circuitée');
  for (const [sombre, suffixe] of [[false, ''], [true, '-sombre']]) {
    assert.equal(cheminIconeSysteme('airvpn', sombre), `/assets/icons-v2/apps/airvpn${suffixe}-180.png`);
    for (const [format, taille] of [['', 1024], ['-180', 180]]) {
      const png = readFileSync(new URL(`apps/airvpn${suffixe}${format}.png`, racine));
      assert.equal(png.readUInt32BE(16), taille);
      assert.equal(png.readUInt32BE(20), taille);
    }
  }
});
