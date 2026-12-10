// Accueil façon iPad : rythme de grille, Dock et recherche tirés des jetons.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculerGrille } from '../web/public/grille-accueil.js';
import { intensiteZoomDock } from '../web/public/affichage.js';

const css = readFileSync(new URL('../web/public/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const regles = (motif) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selecteur]) => motif.test(selecteur));
const lireAccueil = (fichier) => readFileSync(new URL(`../web/public/${fichier}`, import.meta.url), 'utf8');

test('en mode installé, le fond couvre les 32 px absents du viewport dynamique de l’iPad', () => {
  const html = lireAccueil('index.html');
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /name="apple-mobile-web-app-status-bar-style" content="black-translucent"/);
  assert.equal(JSON.parse(lireAccueil('manifest.webmanifest')).display, 'standalone');
  assert.match(html, /href="\/app\/plein-ecran\.css" media="\(display-mode: standalone\)"/);

  // Le fond absolu suit #ecran, dont les bords fixes suivent le viewport dynamique par défaut.
  assert.match(css, /#ecran\s*\{[^}]*position: fixed; inset: 0/);
  assert.match(css, /#fond\s*\{[^}]*position: absolute; inset: 0/);
  const pleinEcran = lireAccueil('plein-ecran.css');
  const unite = /^#ecran\s*\{[^}]*min-height:\s*calc\(100(vh|dvh|svh) \/ var\(--zoom-page, 1\)\)/m.exec(pleinEcran)?.[1];
  for (const [largeur, hauteur, dynamique, zoom] of [[820, 1180, 1148, 1], [1180, 820, 788, .922]]) {
    const valeurs = { vh: hauteur, dvh: dynamique, svh: dynamique };
    const hauteurFond = Math.max(dynamique / zoom, (valeurs[unite] ?? 0) / zoom) * zoom;
    assert.equal(Math.round(hauteurFond), hauteur, `fond installé ${largeur} × ${hauteur}`);
  }
});

test('en mode installé, le voile de défilement et les commandes laissent libre la zone sûre du haut', () => {
  const pleinEcran = lireAccueil('plein-ecran.css');
  assert.match(pleinEcran, /--haut-sur: [^;]*env\(safe-area-inset-top, 0px\)/);
  assert.match(pleinEcran, /#pages\s*\{\s*top: calc\(var\(--haut-sur\) \+ var\(--marge-barre\)\)/);
  assert.match(pleinEcran, /#ecran > :is\(#bouton-notifications,[^)]*#ouvrir-recherche[^)]*\)\s*\{\s*margin-top: var\(--haut-sur\)/);
  assert.match(pleinEcran, /html body\.statut-voile:not\(\.edition\) #ecran > #statut\s*\{\s*top: var\(--haut-sur\)/);
  assert.match(pleinEcran, /#st-heure, #st-date\s*\{\s*display: none/);
});

test('les widgets de l’accueil sont espacés comme sur un iPad, sans toucher au portrait à hauteur fixe', () => {
  // Sur l’accueil iPad, l’écart vaut environ 17 à 22 % d’un petit widget (Apple : 120 + 20 + 120 = 260 pt sur iPad mini).
  const cas = [
    ['téléphone', calculerGrille(390, 844, 718), 4],
    ['iPad mini debout', calculerGrille(744, 1133, 1007), 4],
    ['tablette debout réduite', calculerGrille(1093, 1573, 1447, 0, 0.75), 8],
    ['paysage de référence', calculerGrille(1280, 800, 674), 12],
  ];
  for (const [nom, grille, cols] of cas) {
    assert.equal(grille.cols, cols, nom);
    assert.equal(grille.gap, 20, `${nom} : écart`);
    assert.ok(grille.gap / grille.cell >= .15, `${nom} : écart ${grille.gap} pour une case de ${grille.cell}`);
  }
  // Portrait à 14 lignes (grand écran vertical) : la hauteur décide, l’écart reste serré pour garder des cases lisibles.
  const portrait = calculerGrille(1080, 1920, 1794);
  assert.equal(portrait.portrait, true);
  assert.equal(portrait.gap, 12);
  assert.equal(portrait.cell, 112);
  assert.equal(calculerGrille(1280, 800, 674).cell, 76, 'paysage de référence inchangé');
});

test('le Dock suit le rayon de Dock et respecte la zone sûre', () => {
  // Règles dont le sujet est le Dock lui-même (pas ses icônes ni ses vignettes).
  const surDock = (selecteur) => selecteur.split(',').some((partie) => /#dock(?::[\w-]+(?:\([^)]*\))?)*\s*$/.test(partie.trim()));
  const rayons = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selecteur]) => surDock(selecteur)).flatMap(([, selecteur, corps]) =>
    [...corps.matchAll(/border-radius:\s*([^;]+)/g)].map(([, valeur]) => [selecteur.trim(), valeur.trim()]));
  assert.ok(rayons.length > 0);
  for (const [selecteur, valeur] of rayons) assert.equal(valeur, 'var(--rayon-dock)', selecteur);
  const base = regles(/^\s*#dock\s*$/).map(([, , corps]) => corps).join(';');
  assert.match(base, /bottom: calc\(8px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  // Dock masqué : il descend aussi de la zone sûre et laisse dépasser 14 px, comme avant (8 + zone sûre + hauteur − translation).
  const masque = regles(/body\.dock-masque:not\(\.edition\) #dock\s*$/).map(([, , corps]) => corps).join(';');
  assert.match(masque, /transform: translate\(-50%, calc\(100% \+ env\(safe-area-inset-bottom, 0px\) - 6px\)\)/);
});

test('le zoom du Dock reste visuel, progressif et respecte les réglages de mouvement et de verre', () => {
  assert.equal(intensiteZoomDock(0), 1);
  assert.equal(intensiteZoomDock(72), .25);
  assert.equal(intensiteZoomDock(-72), .25);
  assert.equal(intensiteZoomDock(144), 0);
  assert.equal(intensiteZoomDock(0, 0), 0);
  const script = readFileSync(new URL('../web/public/affichage.js', import.meta.url), 'utf8');
  assert.match(script, /event\.pointerType !== 'mouse'/, 'le toucher ne déclenche pas l’effet de survol');
  assert.match(script, /prefers-reduced-motion: reduce/);
  assert.match(script, /dock-sans-zoom/);
  const tuilesDock = regles(/^\s*#dock \.tuile\s*$/).map(([, , corps]) => corps).join(';');
  assert.match(tuilesDock, /scale: var\(--dock-zoom, 1\)/);
  assert.match(tuilesDock, /translate: 0 var\(--dock-montee, 0px\)/);
  const verre = regles(/^\s*#dock\s*$/).map(([, , corps]) => corps).join(';');
  assert.match(verre, /backdrop-filter: var\(--verre-surface\)/);
  const verreOpaque = regles(/body:is\(\.contraste, \.transparence-reduite\).*#dock/).map(([, , corps]) => corps).join(';');
  assert.match(verreOpaque, /backdrop-filter: none/);
});

test('le point actif de la pile grandit dans sa boîte sans élargir sa cible', () => {
  const bouton = regles(/^\s*\.pile-point\s*$/).map(([, , corps]) => corps).join(';');
  assert.match(bouton, /width: 14px/);
  assert.match(bouton, /height: 14px/);
  const indicateur = regles(/^\s*\.pile-point\.actif::after/).map(([, , corps]) => corps).join(';');
  assert.match(indicateur, /height: 10px/);
});

test('la recherche prend la forme d’une feuille et distingue la sélection du focus', () => {
  const feuille = regles(/^\s*\.recherche-rapide\s*$/).map(([, , corps]) => corps).join(';');
  assert.match(feuille, /border-radius: var\(--rayon-feuille\)/);
  assert.match(feuille, /box-shadow: var\(--ombre-flottante\)/);
  // Le focus reste dans le champ : la ligne choisie aux flèches doit se voir seule, comme la ligne pleine de Spotlight.
  const selection = regles(/\.recherche-action[^,]*\.selectionne/).map(([, , corps]) => corps).join(';');
  assert.match(selection, /background: var\(--accent-plein\)/);
  assert.match(selection, /color: var\(--sur-accent-plein\)/);
  assert.doesNotMatch(selection, /outline/, 'la sélection n’est pas un anneau de focus');
  // Sous-titres (site, chemin dans Réglages, type) : blanc plein sur la ligne choisie, 4,5:1 comme la paire de jetons.
  const sousTitre = regles(/\.recherche-action\.selectionne small/).map(([, , corps]) => corps).join(';');
  assert.match(sousTitre, /opacity: 1/);
  // Au moins 3:1 entre la ligne choisie et la surface de la feuille, en clair et en sombre.
  const jetons = readFileSync(new URL('../web/public/jetons.css', import.meta.url), 'utf8');
  const valeur = (bloc, nom) => new RegExp(`${bloc}[^{]*\\{[^}]*${nom}: (#[0-9a-f]{3,6})`).exec(jetons)[1];
  const luminance = (hex) => { const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
    return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4))
      .reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0); };
  const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
  for (const bloc of [':root', 'body\\.sombre']) {
    assert.ok(ratio(valeur(bloc, '--accent-plein'), valeur(bloc, '--surface')) >= 3, `${bloc} : ligne choisie / surface`);
  }
  const focus = regles(/\.recherche-action:focus-visible/).map(([, , corps]) => corps).join(';');
  assert.match(focus, /outline: var\(--focus-largeur\) solid var\(--focus\)/);
});
