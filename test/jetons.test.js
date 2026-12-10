import { styleFenetre } from './sources-reglages.mjs';
// Jetons de présentation du socle : une seule feuille, des alias sans valeur littérale
// et un inventaire des valeurs écrites en dur qui ne peut que baisser.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { declarations, inventaireSocle, inventorierCss } from '../outils/inventaire-css.mjs';

const racine = new URL('..', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, racine), 'utf8');
const jetons = existsSync(new URL('web/public/jetons.css', racine)) ? lire('web/public/jetons.css') : '';

test('les anciennes déclarations sans consommateur ne reviennent pas dans le socle', () => {
  for (const [feuille, propriete] of [
    ['style.css', '--verre-sombre'],
    ['jetons.css', '--ios-texte-secondaire'],
    ['apps-apparence.css', '--sy-bordure'],
  ]) {
    const declaration = new RegExp(propriete + '\\s*:');
    assert.equal(declaration.test(lire('web/public/' + feuille)), false, `${propriete} est encore déclarée dans ${feuille}`);
  }
});

// Valeurs déclarées dans le premier bloc dont le sélecteur commence par `selecteur`.
function bloc(css, selecteur) {
  const texte = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const debut = texte.indexOf(selecteur + ' {') >= 0 ? texte.indexOf(selecteur + ' {') : texte.indexOf(selecteur + ',');
  assert.ok(debut >= 0, `bloc ${selecteur} absent`);
  const ouverture = texte.indexOf('{', debut);
  const corps = texte.slice(ouverture + 1, texte.indexOf('}', ouverture));
  return Object.fromEntries(declarations(corps).map(({ propriete, valeur }) => [propriete, valeur]));
}

const ROLES_COULEUR = [
  '--fond-app', '--fond-navigation', '--surface', '--surface-elevee', '--remplissage',
  '--texte-principal', '--texte-secondaire', '--texte-tertiaire', '--filet-couleur', '--contour-fort',
  '--accent', '--accent-vif', '--sur-accent', '--accent-plein', '--sur-accent-plein', '--focus', '--selection',
  '--succes', '--attention', '--erreur', '--info', '--neutre',
  '--succes-vif', '--attention-vif', '--erreur-vif',
  '--carte-opaque', '--carte-verre', '--commande-opaque', '--commande-verre', '--voile',
];
const ROLES_FIXES = [
  '--police', '--texte-grand-titre', '--ligne-grand-titre', '--texte-titre', '--ligne-titre', '--texte-corps', '--ligne-corps',
  '--texte-secondaire-taille', '--ligne-secondaire', '--texte-widget', '--ligne-widget', '--valeur-widget', '--ligne-valeur',
  '--meta-widget', '--ligne-meta',
  '--espace-1', '--espace-2', '--espace-3', '--espace-4', '--espace-6', '--espace-8',
  '--cible', '--ligne-liste', '--entete-app', '--filet', '--focus-largeur', '--focus-decalage',
  '--rayon-commande', '--rayon-groupe', '--rayon-widget', '--rayon-fenetre', '--rayon-feuille', '--rayon-dock', '--rayon-pilule',
  '--verre-voile', '--verre-commande', '--verre-surface',
  '--ombre-carte', '--ombre-flottante',
  '--duree-appui', '--duree-feuille', '--duree-fenetre', '--duree-reduite', '--courbe-entree',
  '--seuil-compact',
];

test('web/public/jetons.css définit chaque rôle une fois, en clair et en sombre', () => {
  const clair = bloc(jetons, ':root');
  const sombre = bloc(jetons, 'body.sombre');
  for (const role of [...ROLES_COULEUR, ...ROLES_FIXES]) assert.ok(clair[role], `${role} manque à :root`);
  for (const role of ROLES_COULEUR) assert.ok(sombre[role], `${role} manque au thème sombre`);
  assert.equal(clair['--rayon-widget'], '27px');
  assert.equal(clair['--rayon-fenetre'], '28px');
  assert.equal(clair['--rayon-dock'], '32px');
  assert.equal(clair['--rayon-groupe'], '20px');
  assert.equal(clair['--cible'], '44px');
  assert.equal(clair['--seuil-compact'], '760px');
  assert.equal(clair['--verre-surface'], 'blur(22px) saturate(1.35)');
  // Le sombre s’applique aussi au style d’icônes sombre sur l’accueil clair.
  assert.match(jetons, /body\.sombre,\s*body\[data-icones="sombre"\] :where\(#pages\) \{/);
});

test('les jetons de couleur gardent un contraste lisible en clair et en sombre', () => {
  const luminance = (hex) => {
    const court = hex.length === 4 ? '#' + [...hex.slice(1)].map((c) => c + c).join('') : hex;
    const n = Number.parseInt(court.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
      .reduce((somme, c, i) => somme + c * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const theme of [bloc(jetons, ':root'), bloc(jetons, 'body.sombre')]) {
    for (const fond of ['--fond-app', '--surface', '--surface-elevee']) {
      for (const texte of ['--texte-principal', '--texte-secondaire', '--accent', '--succes', '--attention', '--erreur', '--info']) {
        assert.ok(ratio(theme[texte], theme[fond]) >= 4.5, `${texte} sur ${fond} : ${ratio(theme[texte], theme[fond]).toFixed(2)}`);
      }
      assert.ok(ratio(theme['--contour-fort'], theme[fond]) >= 3, `--contour-fort sur ${fond}`);
    }
    assert.ok(ratio(theme['--sur-accent'], theme['--accent']) >= 4.5, '--sur-accent sur --accent');
    // Bouton plein à texte blanc (Fichiers : Terminé, Valider, renommage).
    assert.ok(ratio(theme['--sur-accent-plein'], theme['--accent-plein']) >= 4.5, '--sur-accent-plein sur --accent-plein');
  }
  // Thèmes composés comme dans la cascade : le sombre à contraste renforcé hérite du sombre et du contraste.
  const themes = {
    clair: bloc(jetons, ':root'),
    sombre: { ...bloc(jetons, ':root'), ...bloc(jetons, 'body.sombre') },
    contraste: { ...bloc(jetons, ':root'), ...bloc(jetons, 'body.contraste') },
    'sombre et contraste': { ...bloc(jetons, ':root'), ...bloc(jetons, 'body.sombre'), ...bloc(jetons, 'body.contraste'), ...bloc(jetons, 'body.sombre.contraste') },
  };
  for (const [nom, theme] of Object.entries(themes)) {
    assert.ok(ratio(theme['--sur-accent-plein'], theme['--accent-plein']) >= 4.5, `bouton plein, texte : ${nom}`);
    // Un bouton ou une ligne pleine se détache de sa surface (3:1), même quand c’est son seul repère (sélection au clavier).
    assert.ok(ratio(theme['--accent-plein'], theme['--surface']) >= 3, `bouton plein sur la surface : ${nom}`);
  }
});

test('les pages qui chargent style.css chargent les jetons juste avant', () => {
  for (const page of ['web/public/index.html', 'web/admin/index.html', 'web/admin/installation.html', 'web/admin/atelier.html']) {
    const html = lire(page);
    const jeton = html.indexOf('href="/app/jetons.css"');
    assert.ok(jeton >= 0, `${page} ne charge pas jetons.css`);
    assert.ok(jeton < html.indexOf('href="/app/style.css"'), `${page} charge jetons.css après style.css`);
  }
});

test('les anciens jeux de couleurs sont des alias des jetons', () => {
  const sources = { 'web/public/style.css': lire('web/public/style.css'), 'web/public/apps-apparence.css': lire('web/public/apps-apparence.css'),
    'web/admin/fenetre-reglages.css': styleFenetre() };
  for (const [fichier, css] of Object.entries(sources)) {
    const motif = fichier.endsWith('apps-apparence.css') ? /^--/ : /^--(?:ios|app|reg)-/;
    for (const { propriete, valeur } of declarations(css)) {
      if (!motif.test(propriete)) continue;
      assert.equal(inventorierCss(`a { ${propriete}: ${valeur}; }`).couleurs, 0, `${fichier} : ${propriete}: ${valeur}`);
    }
  }
  // Une seule définition de --ios-fond : celle des alias.
  const definitions = Object.values(sources).join('\n').match(/--ios-fond\s*:/g) ?? [];
  assert.equal(definitions.length, 0, 'les fenêtres héritent de --ios-fond défini dans jetons.css');
  assert.match(jetons, /--ios-fond: var\(--fond-app\)/);
  // --ios-accent colore du texte dans Fichiers ; --ios-accent-plein porte du texte blanc.
  assert.match(jetons, /--ios-accent: var\(--accent\);/);
  assert.match(jetons, /--ios-accent-plein: var\(--accent-plein\);/);
});

test('l’inventaire reconnaît couleurs, flous et rayons écrits en dur', () => {
  const css = `/* #123456 */ .a:hover { color: #fff; background: rgb(0 0 0 / 50%); border: 1px solid white; }
    .b { color: var(--texte-principal, currentColor); fill: transparent; outline-color: Highlight; transition: color .2s; }
    .c { backdrop-filter: blur(14px); border-radius: 12px; border-top-left-radius: 50%; }
    .d { border-radius: var(--rayon-groupe); --tuile-rayon: 14px; font-family: system-ui; }`;
  assert.deepEqual(inventorierCss(css), { couleurs: 3, flous: 1, rayons: 2 });
  // Une valeur de repli ou une valeur mixte écrite en dur compte aussi.
  assert.deepEqual(inventorierCss(`.e { border-radius: var(--rayon-groupe, 37px); }
    .f { border-radius: var(--rayon-groupe) 37px; }
    .g { border-radius: calc(var(--rayon-widget) - 4px); color: var(--texte-principal, white); }
    .h { border-radius: var(--rayon-groupe, var(--rayon-commande)); border-radius: 0; border-radius: 50%; }`),
  { couleurs: 1, flous: 0, rayons: 3 });
});

test('aucune nouvelle couleur, aucun nouveau flou ni rayon écrits en dur dans les feuilles du socle', () => {
  const reference = JSON.parse(lire('test/exemples/inventaire-css.json'));
  const actuel = inventaireSocle(new URL('web/', racine));
  const depassements = [];
  for (const [fichier, mesures] of Object.entries(actuel)) {
    const permis = reference.fichiers[fichier] ?? { couleurs: 0, flous: 0, rayons: 0 };
    for (const cle of ['couleurs', 'flous', 'rayons']) {
      if (mesures[cle] > permis[cle]) depassements.push(`${fichier} : ${cle} ${mesures[cle]} > ${permis[cle]}`);
    }
  }
  assert.deepEqual(depassements, [], 'Utilisez les jetons de web/public/jetons.css. Après une baisse : node outils/inventaire-css.mjs --ecrire');
  assert.equal(actuel['public/jetons.css'], undefined, 'jetons.css est la source des valeurs');
});

test('les commandes pleines de Réglages gardent un texte et une coche lisibles', () => {
  const css = styleFenetre();
  assert.match(css, /\.ios-choix-visuel > input:checked \{[^}]*background: var\(--accent-plein\);/);
  assert.match(css, /\.ios-choix-visuel > input:checked::after \{[^}]*border: solid var\(--sur-accent-plein\);/);
  assert.match(css, /\.ios-segment\.actif \{[^}]*background: var\(--accent-plein\); color: var\(--sur-accent-plein\);/);
});

test('la protection derrière un texte blanc garde 4,5:1 même sur un fond blanc', () => {
  // Bandeaux posés sur une teinte réglable (style Teinté) : le pire cas est un fond blanc.
  const [, alpha] = /--voile-texte: rgb\(0 0 0 \/ (\.\d+|0\.\d+)\)/.exec(jetons) ?? [];
  assert.ok(alpha, '--voile-texte absent');
  const fond = (1 - Number(alpha)) * 255 / 255;   // noir à alpha sur blanc
  const lineaire = fond <= .03928 ? fond / 12.92 : ((fond + .055) / 1.055) ** 2.4;
  assert.ok(1.05 / (lineaire + .05) >= 4.5, `blanc sur le voile : ${(1.05 / (lineaire + .05)).toFixed(2)}`);
});

