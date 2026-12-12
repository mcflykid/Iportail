// Accueil façon iPad : rythme de grille, Dock et recherche tirés des jetons.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculerGrille } from '../web/public/grille-accueil.js';
import { intensiteZoomDock } from '../web/public/affichage.js';

const css = readFileSync(new URL('../web/public/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const regles = (motif) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selecteur]) => motif.test(selecteur));
const lireAccueil = (fichier) => readFileSync(new URL(`../web/public/${fichier}`, import.meta.url), 'utf8');

function verifierHauteurDesFonds(pleinEcran) {
  const fonds = pleinEcran.match(/@supports\s*\(-webkit-touch-callout:\s*none\)\s*\{[\s\S]*?#fond, #fond-prive\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.match(fonds, /position:\s*fixed;/);
  const hauteurs = [...fonds.matchAll(/min-height:\s*([^;]+);/g)].map(([, valeur]) =>
    /^calc\((\d+)(\w+) \/ var\(--zoom-page, 1\) \+ 2 \* \(var\(--debord-fond-bibliotheque, 0px\) - var\(--bord-fond, 0px\)\)(?: ([+-]) (\d+)px)?\)$/.exec(valeur));
  assert.ok(hauteurs.every(Boolean), 'chaque hauteur tient compte du zoom et des insets du fond');
  assert.deepEqual(hauteurs.map(([, , unite]) => unite), ['vh', 'lvh']);
  assert.doesNotMatch(fonds, /\b\d+(?:dvh|svh)\b/);

  for (const [largeur, hauteur, dynamique, zoom] of [[820, 1180, 1148, 1], [1180, 820, 788, .922]]) {
    const fenetre = { vh: hauteur, lvh: hauteur };
    for (const [, proportion, unite, signe, ecart = 0] of hauteurs) {
      // Insets symétriques du fond nu, flouté et des deux fonds dans la bibliothèque.
      for (const inset of [0, -24, -48, -72]) {
        const minimum = fenetre[unite] * proportion / 100 / zoom - 2 * inset + (signe === '-' ? -ecart : +ecart);
        const bas = (inset + Math.max(dynamique / zoom - 2 * inset, minimum)) * zoom;
        assert.equal(Math.round(bas), Math.round(hauteur - inset * zoom),
          `${largeur} × ${hauteur}, 100${unite}, inset ${inset}px : le fond atteint le bas`);
      }
    }
  }
}

test('en mode installé, le fond couvre les 32 px absents du viewport dynamique de l’iPad', () => {
  const html = lireAccueil('index.html');
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /name="apple-mobile-web-app-status-bar-style" content="black-translucent"/);
  assert.equal(JSON.parse(lireAccueil('manifest.webmanifest')).display, 'standalone');
  assert.match(html, /href="\/app\/plein-ecran\.css" media="\(display-mode: standalone\)"/);

  // En onglet, les deux fonds suivent le cadre. L’app installée les fixe à la fenêtre et compense le zoom.
  assert.match(css, /#ecran\s*\{[^}]*position: fixed; inset: 0/);
  assert.match(css, /#fond\s*\{[^}]*position: absolute; inset: 0/);
  assert.match(css, /#fond-prive\s*\{[^}]*position: absolute; inset: 0/);
  verifierHauteurDesFonds(lireAccueil('plein-ecran.css'));
});

test('la garde iPad rejette un retrait de 32 px du fond pour chaque unité de repli', () => {
  const pleinEcran = lireAccueil('plein-ecran.css');
  for (const unite of ['vh', 'lvh']) {
    const minoration = pleinEcran.replace(new RegExp(`(min-height: calc\\(100${unite}[^;]*)\\);`), '$1 - 32px);');
    assert.notEqual(minoration, pleinEcran, `la simulation modifie bien 100${unite}`);
    assert.throws(() => verifierHauteurDesFonds(minoration), /le fond atteint le bas/, `fond raccourci avec 100${unite}`);
  }
});

test('le document installé et le calque privé partagent une couleur de repli', () => {
  const document = lireAccueil('plein-ecran.css').match(/html:has\(body\.page-privee\), body\.page-privee\s*\{([^}]+)\}/)?.[1] ?? '';
  const jeton = document.match(/background-color:\s*var\((--[\w-]+)\)\s*;/)?.[1];
  assert.ok(jeton, 'le document utilise un jeton de couleur');
  const calque = regles(/^\s*#fond-prive\s*$/).map(([, , corps]) => corps).join(';');
  assert.ok(calque.includes(`background: var(${jeton}) `), 'le calque suit la même couleur si le jeton change');
});

test('la feuille générale ne dépasse pas les 4 990 lignes de son exception', () => {
  const lignes = lireAccueil('style.css').trimEnd().split('\n').length;
  assert.ok(lignes <= 4990, `style.css : ${lignes} lignes, plafond de 4 990`);
});

test('en mode installé, le voile de défilement et les commandes laissent libre la zone sûre du haut', () => {
  const pleinEcran = lireAccueil('plein-ecran.css');
  assert.match(pleinEcran, /--haut-sur: [^;]*env\(safe-area-inset-top, 0px\)/);
  assert.match(pleinEcran, /#pages\s*\{\s*top: calc\(var\(--haut-sur\) \+ var\(--marge-barre\)\)/);
  assert.match(pleinEcran, /#ecran > :is\(#bouton-notifications,[^)]*#ouvrir-recherche[^)]*\)\s*\{\s*margin-top: var\(--haut-sur\)/);
  assert.match(pleinEcran, /html body\.statut-voile:not\(\.edition\) #ecran > #statut\s*\{\s*top: var\(--haut-sur\)/);
  assert.match(pleinEcran, /#st-heure, #st-date\s*\{\s*display: none/);
});

test('les espacements sont identiques sur les deux axes et les marges protègent la zone sûre', () => {
  const grille = readFileSync(new URL('../web/public/accueil-grille.css', import.meta.url), 'utf8');
  assert.match(grille, /--ecart-colonnes: calc\(13px \/ var\(--zoom-page, 1\)\)/);
  const pistes = grille.match(/#ecran #pages > \.page-grille\s*\{([^}]*)\}/)?.[1];
  assert.match(pistes, /\bgap: var\(--ecart-colonnes\);/);
  assert.doesNotMatch(pistes, /(?:row|column)-gap:/);
  assert.match(grille, /--retrait-grille: calc\(8px \/ var\(--zoom-page, 1\)\)/);
  assert.match(grille, /bottom: calc\(var\(--bas-points\) \+ var\(--hauteur-points\)\)/);
  assert.match(grille, /padding: calc\(14px \/ var\(--zoom-page, 1\)\) var\(--marge-accueil-droite\) var\(--retrait-grille\) var\(--marge-accueil-gauche\)/);
  assert.match(css, /#points \{[^}]*bottom: var\(--bas-points\)/);
  assert.match(css, /min-height: var\(--hauteur-points\)/);
  assert.match(css, /#statut \{[^}]*left: var\(--marge-accueil-gauche\)/);
  assert.match(css, /body #cadenas \{[^}]*right: var\(--marge-accueil-droite\)/);
  assert.match(readFileSync(new URL('../web/public/centre-controle.css', import.meta.url), 'utf8'),
    /left: calc\(var\(--marge-accueil-gauche\) - var\(--espace-3\)\)/);

  const telephone = calculerGrille(390, 844);
  assert.equal(telephone.cols, 4);
  assert.equal(telephone.gap, 20);
  assert.ok(telephone.gap / telephone.cell >= .15);
});

test('les noms d’apps en grille compacte suivent la taille du texte et restent compensés sous zoom', () => {
  const grille = readFileSync(new URL('../web/public/accueil-grille.css', import.meta.url), 'utf8');
  const libelles = grille.match(/#ecran\.grille-compacte \.page-grille > \.app > \.etiquette\s*\{([^}]*)\}/)?.[1];
  assert.match(libelles, /font-size: calc\(max\(11\.5px, 11\.5px \/ var\(--zoom-page, 1\)\) \* var\(--echelle-texte, 1\)\);/);
});

test('les tuiles des apps réservent la place du libellé sur la hauteur de la rangée', () => {
  const grille = readFileSync(new URL('../web/public/accueil-grille.css', import.meta.url), 'utf8');
  const tuile = grille.match(/:is\(#pages \.page-grille, \.mini-contenu\[data-grille-placee\]\) > \.app > \.tuile\s*\{([^}]*)\}/)?.[1];
  assert.match(tuile, /calc\(var\(--piste-hauteur\) - 1\.4em\)/);
  assert.doesNotMatch(tuile, /var\(--piste-courte\)\s*-/);
  const affichage = readFileSync(new URL('../web/public/affichage.js', import.meta.url), 'utf8');
  assert.match(affichage, /setProperty\('--piste-hauteur', pistes\.hauteur \+ 'px'\)/);
  const miniatures = readFileSync(new URL('../web/admin/editeur-pages.js', import.meta.url), 'utf8');
  assert.match(miniatures, /for \(const variable of \[[^\]]*'--piste-hauteur'/);
});

test('les noms longs de l’accueil placé ont une ellipse sans mot coupé sur deux lignes', () => {
  const grille = lireAccueil('accueil-grille.css');
  assert.match(grille, /grid-template-rows: minmax\(0, max-content\) auto;/);
  assert.match(grille, /max-height: 100%;/);
  assert.match(grille, /white-space: nowrap;\s*overflow: hidden;\s*text-overflow: ellipsis;/);
  assert.doesNotMatch(grille, /overflow-wrap: anywhere/);
  assert.match(grille, /--titre-accueil: max\(var\(--titre-taille\), calc\(var\(--titre-taille\) \/ var\(--zoom-el/);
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
