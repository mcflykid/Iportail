// Identité de Serveur (étude iportail-7, fiche 12) : ardoise sur le socle iOS commun,
// et un Aperçu qui montre d’abord ce qui tourne : processeur, mémoire, réception et émission.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { activite, lireServeur } from '../modules/serveur/portail/serveur-modele.js';

const css = readFileSync(new URL('../modules/serveur/portail/serveur.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const luminance = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
const bloc = (selecteur) => new RegExp(`(?:^|\\n)${selecteur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`).exec(css)?.[0] ?? '';
const valeur = (texte, nom) => new RegExp(`${nom}:\\s*(#[0-9a-f]{6})`).exec(texte)?.[1];

const fixture = { mesures: [{ libelle: 'Processeur', valeur: 23 }, { libelle: 'RAM', valeur: 61 }],
  sections: [{ titre: 'Réseau', mesures: [{ libelle: 'Réception', valeur: 2_450_000 }, { libelle: 'Émission', valeur: 0 }] }] };

test('l’Aperçu ouvre sur ce qui tourne : processeur, mémoire, réception et émission', () => {
  const mesures = activite(lireServeur(fixture));
  assert.deepEqual(mesures.map((m) => m.nom), ['Processeur', 'Mémoire', 'Réception', 'Émission']);
  assert.deepEqual(mesures.map((m) => m.valeur), ['23 %', '61 %', '2,5 Mo/s', '0 o/s'], 'un débit nul mesuré reste affiché');
  assert.deepEqual(mesures.map((m) => m.cible), ['activite', 'activite', 'activite', 'activite'], 'le toucher d’une mesure ouvre l’Activité');
  // Mesures absentes : la tuile reste, sans valeur inventée ni lien vers une rubrique vide.
  const vide = activite(lireServeur({}));
  assert.deepEqual(vide.map((m) => m.valeur), [null, null, null, null]);
  assert.deepEqual(vide.map((m) => m.cible), [undefined, undefined, undefined, undefined]);
  assert.equal(activite(lireServeur({ sections: [{ titre: 'Réseau', mesures: [{ libelle: 'Réception', valeur: 'x' }] }] }))[2].valeur, null);
});

test('Serveur porte l’ardoise de son étude, lisible en clair et en sombre, sur les jetons du socle', () => {
  const clair = bloc('.serveur-fenetre'), sombre = bloc('body.sombre .serveur-fenetre');
  assert.equal(valeur(clair, '--sv-accent'), '#435b68');
  assert.equal(valeur(sombre, '--sv-accent'), '#abd0e0');
  for (const s of ['#ffffff', '#f2f2f7']) assert.ok(ratio('#435b68', s) >= 4.5, `ardoise sur ${s}`);
  for (const s of ['#1c1c1e', '#2c2c2e']) assert.ok(ratio('#abd0e0', s) >= 4.5, `ardoise claire sur ${s}`);
  for (const [accent, b] of [['#435b68', clair], ['#abd0e0', sombre]]) assert.ok(ratio(accent, valeur(b, '--sv-bouton-texte')) >= 4.5, 'bouton plein lisible');
  assert.match(clair, /--vm-accent: var\(--sv-accent\)/);
  // Neutres, fenêtre et barre viennent de la feuille commune, sur les jetons du socle.
  const commune = readFileSync(new URL('../web/public/vues-machine.css', import.meta.url), 'utf8');
  for (const motif of [/--vm-fond: var\(--fond-app\)/, /--vm-texte: var\(--texte-principal\)/, /--accent: var\(--vm-accent\)/, /--focus: var\(--vm-accent\)/,
    /border-radius: var\(--rayon-fenetre\)/, /font-family: var\(--police\)/, /box-shadow: var\(--ombre-flottante\)/, /min-block-size: var\(--entete-app\)/,
    /\.vm-fenetre::backdrop \{ background: var\(--voile\); \}/]) assert.match(commune, motif);
  // La pastille d’état porte un signe de la couleur de la surface sur les teintes d’état du socle : ces paires
  // sont tenues à 4,5:1 en clair et en sombre par test/jetons.test.js.
  for (const [nom, jeton] of [['ok', 'succes'], ['attention', 'attention'], ['erreur', 'erreur'], ['secondaire', 'texte-secondaire']])
    assert.ok(commune.includes(`--vm-${nom}: var(--${jeton})`), 'teinte du socle : ' + jeton);
  assert.match(commune, /\.vm-pastille \{[^}]*color: var\(--vm-surface\); background: var\(--vm-ok\)/);
  assert.equal([...commune.matchAll(/\.vm-pastille[^{]*\{[^}]*?background: var\(--vm-(?:ok|secondaire|attention|erreur)\)/g)].length, 4);
  assert.doesNotMatch(css + commune, /#00697a|#00788c|#5fd3e6/i, 'plus aucun bleu-vert de l’ancienne console');
});
