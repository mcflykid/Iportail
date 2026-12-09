// Identité des consoles (étude iportail-7) : socle iOS commun, teinte d’origine, et deux apps
// qui se distinguent même en niveaux de gris.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const ps = lire('modules/playstation/portail/playstation.css');
const xb = lire('modules/xbox/portail/xbox.css');
const commun = lire('web/public/app-console.css');
const machine = lire('web/public/vues-machine.css');

// Valeurs déclarées dans le premier bloc dont le sélecteur est exactement `selecteur`.
function bloc(css, selecteur) {
  const echappe = selecteur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\})\\s*${echappe}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(m, `bloc ${selecteur} absent`);
  return Object.fromEntries([...m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, n, v]) => [n, v.trim()]));
}
const luminance = (hex) => {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  return [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
};
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
const SURFACES = { clair: ['#fff', '#f2f2f7'], sombre: ['#1c1c1e', '#2c2c2e', '#000'] };

test('chaque console porte la teinte de son étude, lisible en clair et en sombre', () => {
  const consoles = {
    PlayStation: { clair: bloc(ps, '.ps-fenetre'), sombre: bloc(ps, 'body.sombre .ps-fenetre'), accent: ['#284ca0', '#adbeff'] },
    Xbox: { clair: bloc(xb, '.xbox-fenetre'), sombre: bloc(xb, 'body.sombre .xbox-fenetre'), accent: ['#32641d', '#abdf95'] },
  };
  for (const [nom, c] of Object.entries(consoles)) {
    const cle = nom === 'Xbox' ? '--xb-accent' : '--accent';
    assert.equal(c.clair[cle], c.accent[0], `${nom} : accent clair de l’étude`);
    assert.equal(c.sombre[cle], c.accent[1], `${nom} : accent sombre de l’étude`);
    for (const [theme, valeurs] of [['clair', c.clair], ['sombre', c.sombre]]) {
      for (const surface of SURFACES[theme]) assert.ok(ratio(valeurs[cle], surface) >= 4.5, `${nom} ${theme} : accent sur ${surface}`);
      const plein = nom === 'Xbox' ? valeurs['--xb-bouton'] : valeurs['--accent-plein'];
      const texte = nom === 'Xbox' ? valeurs['--xb-bouton-texte'] : '#fff';
      assert.ok(ratio(texte, plein) >= 4.5, `${nom} ${theme} : texte du bouton plein`);
      assert.ok(ratio(plein, SURFACES[theme][0]) >= 3, `${nom} ${theme} : bouton plein sur la surface`);
    }
  }
});

test('Xbox repose sur le socle commun : neutres, police et rayon des jetons', () => {
  const clair = bloc(xb, '.xbox-fenetre');
  assert.equal(clair['--xb-fond'], 'var(--fond-app)');
  assert.equal(clair['--xb-surface'], 'var(--surface)');
  assert.equal(clair['--xb-texte'], 'var(--texte-principal)');
  assert.equal(clair['--xb-secondaire'], 'var(--texte-secondaire)');
  assert.equal(clair['--xb-filet'], 'var(--filet-couleur)');
  assert.match(xb, /\.xbox-fenetre \{[^}]*font-family: var\(--police\);[^}]*\}/);
  assert.match(xb, /\.xbox-fenetre \{[^}]*border-radius: var\(--rayon-fenetre\);[^}]*\}/);
});

test('les deux consoles se distinguent en niveaux de gris et gardent un texte blanc lisible', () => {
  for (const [theme, selPs, selXb] of [['clair', '.ps-fenetre', '.xbox-fenetre'], ['sombre', 'body.sombre .ps-fenetre', 'body.sombre .xbox-fenetre']]) {
    const p = bloc(ps, selPs), x = bloc(xb, selXb);
    const heros = { PlayStation: [p['--ps-hero-a'], p['--ps-hero-b']], Xbox: [x['--xb-hero-a'], x['--xb-hero-b']] };
    for (const [nom, couleurs] of Object.entries(heros)) {
      for (const c of couleurs) assert.ok(ratio('#fff', c) >= 4.5, `${nom} ${theme} : texte blanc sur ${c}`);
    }
    // Bandeau indigo de ton moyen contre bandeau presque noir : au moins 1,6 fois plus lumineux, visible sans couleur.
    const moyenne = (cs) => cs.reduce((t, c) => t + luminance(c), 0) / cs.length;
    assert.ok((moyenne(heros.PlayStation) + .05) / (moyenne(heros.Xbox) + .05) >= 1.6, `${theme} : bandeaux distincts en gris`);
  }
  assert.match(machine, /\.vm-barre \{[^}]*min-block-size: var\(--entete-app\)/);
});

test('« Réessayer » d’une console est un bouton plein lisible, plus fort que le style commun des boutons', () => {
  // `.console-fenetre button` (0,1,1) hérite la couleur du texte : la règle du bouton plein doit l’emporter (0,2,0).
  assert.match(commun, /\.console-fenetre \.vm-primaire \{[^}]*background:\s*var\(--accent-plein\);[^}]*color:\s*var\(--sur-accent-plein\);/);
  assert.doesNotMatch(ps, /body\.sombre \.vm-primaire/, 'plus de texte sombre forcé sur le bouton');
  // L’initiale blanche de l’avatar reprend le dégradé de la marque, vérifié à 4,5:1 aux deux extrémités.
  assert.match(commun, /\.cs-vignette \{[^}]*background:\s*linear-gradient\(150deg,\s*var\(--cs-a\),\s*var\(--cs-b\)\)/);
  assert.match(ps, /--cs-a: var\(--ps-hero-a\); --cs-b: var\(--ps-hero-b\);/);
  assert.match(xb, /--cs-a: var\(--xb-hero-a\); --cs-b: var\(--xb-hero-b\);/);
});
