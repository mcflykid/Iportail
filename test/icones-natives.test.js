import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { ICONES, PALETTE, REGLES, construireSVG, contraste, couleurs } from '../outils/icones/famille.mjs';
import { APPS_SOURCES } from '../web/public/apps-sources-modele.js';
import { ICONES_SYSTEME, cheminIconeSysteme } from '../web/public/icones-apps.js';

const HUIT = ['appletv', 'atelier3d', 'playstation', 'serveur', 'xbox', 'actualites', 'meteo', 'horloge'];
const racine = new URL('../', import.meta.url);

test('les huit apps redessinées ont leur définition, leur dossier et leurs quatre PNG', () => {
  for (const id of HUIT) {
    assert.ok(ICONES[id], id + ' absente de la famille');
    assert.equal(ICONES_SYSTEME[id], ICONES[id].dossier, id + ' : le chargement et le générateur doivent viser le même dossier');
    for (const sombre of [false, true]) {
      const chemin = cheminIconeSysteme(id, sombre);
      assert.ok(existsSync(new URL(chemin.slice(1), racine)), 'fichier manquant (404) : ' + chemin);
      const grand = chemin.replace('-180.png', '.png');
      assert.ok(existsSync(new URL(grand.slice(1), racine)), 'grand format manquant : ' + grand);
    }
  }
});

test('chemins de chargement : thème et dossier, ancien identifiant « electricite » inchangé', () => {
  assert.equal(cheminIconeSysteme('xbox', false), '/assets/icons-v2/apps/xbox-180.png');
  assert.equal(cheminIconeSysteme('horloge', true), '/assets/icons-v2/apps/horloge-sombre-180.png');
  assert.equal(cheminIconeSysteme('actualites', false), '/assets/icons-v2/systeme/actualites-180.png');
  assert.equal(cheminIconeSysteme('electricite', true), '/assets/icons-v2/systeme/maison-sombre-180.png');
  for (const id of ['freebox', 'synology', 'hp']) assert.equal(cheminIconeSysteme(id, false), `/assets/icons-v2/apps/${id}-180.png`);
});

test('le registre natif utilise les identifiants attendus et exclut Plex', () => {
  const attendus = ['reglages', 'bibliotheque', 'fichiers', 'maison', 'freebox', 'synology', 'hp', 'guide', 'appstore', 'calendrier', 'notifications', 'airvpn', 'musique', ...HUIT].sort();
  assert.deepEqual(Object.keys(ICONES_SYSTEME).sort(), attendus);
  assert.equal(ICONES_SYSTEME.plex, undefined);
  // Les identifiants des apps natives du registre restent ceux de toujours.
  for (const id of ['meteo', 'horloge', 'serveur', 'playstation', 'xbox', 'appletv', 'atelier3d']) assert.ok(APPS_SOURCES[id], id);
});

test('le tracé SVG de secours reste déclaré pour chacune des huit (repli si le PNG ne charge pas)', () => {
  const source = readFileSync(new URL('web/public/affichage.js', racine), 'utf8');
  const sources = readFileSync(new URL('web/public/apps-sources-modele.js', racine), 'utf8');
  assert.match(source, /actualites: \{ label: 'Actualités', chemins:/);
  for (const id of HUIT.filter((i) => i !== 'actualites')) assert.match(sources, new RegExp(`${id}: \\{ label:[^\\n]*(?:\\n[^\\n]*)?chemins:`), id);
  // La tuile retire la classe « tuile-generee » sur erreur : le SVG redevient visible.
  assert.match(source, /onerror: \(\) => tuile\.classList\.remove\('tuile-generee'\)/);
});

test('silhouettes distinctes : consoles, TV/Apple TV et tons de fond', () => {
  const contour = (id) => JSON.stringify(ICONES[id].contour);
  assert.notEqual(contour('playstation'), contour('xbox'));
  assert.notEqual(contour('appletv'), contour('tv'));
  assert.notEqual(ICONES.playstation.role, ICONES.xbox.role, 'PlayStation et Xbox ont des fonds différents');
  assert.notEqual(ICONES.appletv.role, ICONES.tv.role);
  assert.equal(new Set(HUIT.map(contour)).size, HUIT.length);
  // Sphère pour Xbox, manette (grande largeur, plusieurs contours) pour PlayStation : pas de croix de Xbox sur PlayStation.
  assert.equal(ICONES.xbox.accent[0], 'trait');
  assert.notEqual(ICONES.playstation.accent[0], 'trait');
});

test('contraste des huit en clair et en sombre, sans logo ni texte', () => {
  for (const id of HUIT) {
    const role = ICONES[id].role;
    assert.ok(PALETTE[role], role);
    const clair = couleurs(role, false), sombre = couleurs(role, true);
    for (const fond of clair.fond) assert.ok(contraste(clair.trait, fond) >= REGLES.contrasteClair, `${id} clair ${fond}`);
    for (const fond of sombre.fond) {
      assert.ok(contraste(sombre.trait, fond) >= REGLES.contrasteSombre, `${id} sombre trait ${fond}`);
      assert.ok(contraste(sombre.accent, fond) >= REGLES.contrasteAccentSombre, `${id} sombre accent ${fond}`);
    }
    for (const s of [false, true]) assert.doesNotMatch(construireSVG(id, s), /<(?:text|image)\b|font/i, id);
  }
});

test('Réglages > Notifications : la ligne d’une app native reprend le SVG de secours si le PNG ne charge pas', () => {
  const source = readFileSync(new URL('web/admin/notifications-reglages.js', racine), 'utf8');
  assert.match(source, /iconeSysteme\(module\)\.querySelector\('\.tuile'\)/);
  assert.match(source, /image\.addEventListener\('error', \(\) => image\.replaceWith\(/);
});

test('Guide, Calendrier et Freebox disposent chacun des quatre PNG dans le registre public', () => {
  for (const [id, dossier] of [['guide', 'apps'], ['calendrier', 'systeme'], ['freebox', 'apps']]) {
    assert.equal(ICONES_SYSTEME[id], dossier, id);
    for (const sombre of [false, true]) {
      const chemin = cheminIconeSysteme(id, sombre);
      for (const taille of [180, 1024]) {
        const fichier = taille === 180 ? chemin : chemin.replace('-180.png', '.png');
        const png = readFileSync(new URL(fichier.slice(1), racine));
        assert.equal(png.toString('ascii', 12, 16), 'IHDR', fichier);
        assert.equal(png.readUInt32BE(16), taille, fichier);
        assert.equal(png.readUInt32BE(20), taille, fichier);
        assert.ok(png.length <= (taille === 180 ? 64 : 1024) * 1024, fichier);
      }
    }
  }
});

test('Freebox utilise un routeur vectoriel original dans ses deux thèmes et ses anciens chemins', () => {
  const sources = new URL('outils/icones/sources-natives/', racine);
  const clair = readFileSync(new URL('freebox-clair.svg', sources), 'utf8');
  const sombre = readFileSync(new URL('freebox-sombre.svg', sources), 'utf8');
  const dessin = (svg) => /<g id="routeur"[\s\S]*?<\/g>/.exec(svg)?.[0].replace(/^ +/gm, '');
  for (const svg of [clair, sombre]) {
    assert.ok(dessin(svg));
    assert.doesNotMatch(svg, /<(?:image|text)\b|\bhref\s*=|data:/i);
  }
  assert.equal(dessin(sombre), dessin(clair));
  for (const dossier of ['icons', 'icons-v2']) {
    const repli = readFileSync(new URL(`assets/${dossier}/freebox.svg`, racine), 'utf8');
    assert.match(repli, /viewBox="0 0 24 24"/);
    assert.equal(dessin(repli), dessin(clair));
  }
  assert.equal(existsSync(new URL('freebox-pictogramme.png', sources)), false);
});

test('les SVG natifs de l’étude sont locaux, bornés et conçus sur un carré de 1024 px', () => {
  const sources = new URL('outils/icones/sources-natives/', racine);
  for (const id of ['actualites', 'appletv', 'appstore', 'atelier3d', 'calendrier', 'fichiers', 'freebox', 'guide',
    'horloge', 'hp', 'maison', 'meteo', 'playstation', 'serveur', 'synology', 'xbox']) {
    for (const ton of ['clair', 'sombre']) {
      const fichier = `${id}-${ton}.svg`;
      const svg = readFileSync(new URL(fichier, sources), 'utf8');
      assert.ok(Buffer.byteLength(svg) < 40 * 1024, fichier);
      assert.match(svg, /<svg [^>]+width="1024" height="1024" viewBox="0 0 1024 1024"/, fichier);
      assert.doesNotMatch(svg, /<(?:script|image|foreignObject)\b|\bhref\s*=|\bon[a-z]+\s*=|url\(\s*(?!#)|data:|@import/i, fichier);
    }
  }
});

test('le calendrier natif contient une page, des attaches et une grille de dates dans les deux thèmes', () => {
  const sources = new URL('outils/icones/sources-natives/', racine);
  for (const ton of ['clair', 'sombre']) {
    const svg = readFileSync(new URL(`calendrier-${ton}.svg`, sources), 'utf8');
    for (const role of ['page', 'attaches', 'grille']) assert.match(svg, new RegExp(`id="${role}"`), ton);
  }
});
