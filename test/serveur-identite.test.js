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

const vide0 = () => activite(lireServeur({}));

test('l’Aperçu ouvre sur ce qui tourne : processeur, mémoire, réception et émission', () => {
  const mesures = activite(lireServeur(fixture));
  assert.deepEqual(mesures.map((m) => m.nom), ['Processeur', 'Mémoire', 'Réception', 'Émission']);
  assert.deepEqual(mesures.map((m) => m.valeur), ['23 %', '61 %', '2,5 Mo/s', '0 o/s'], 'un débit nul mesuré reste affiché');
  assert.deepEqual(mesures.map((m) => m.cible), ['systeme', 'systeme', 'reseau', 'reseau'], 'le toucher d’une mesure ouvre sa rubrique');
  assert.deepEqual(mesures.map((m) => m.jaugeValeur), [23, 61, undefined, undefined], 'jauge pour les pourcentages seulement');
  assert.deepEqual(vide0().map((m) => m.jaugeValeur), [null, null, undefined, undefined], 'jauge « inconnue » conservée sans mesure');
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
  for (const b of [clair, sombre]) assert.ok(ratio(valeur(b, '--sv-bouton'), valeur(b, '--sv-bouton-texte')) >= 4.5, 'bouton plein lisible');
  // Neutres du socle : fond et surfaces des jetons, élevés en sombre comme les autres fenêtres d’app.
  assert.match(clair, /--sv-fond: var\(--fond-app\)/);
  assert.match(clair, /--sv-texte: var\(--texte-principal\)/);
  assert.equal(valeur(sombre, '--sv-fond'), '#1c1c1e');
  assert.equal(valeur(sombre, '--sv-surface'), '#2c2c2e');
  assert.match(clair, /--accent: var\(--sv-accent\)/);
  assert.match(clair, /--focus: var\(--sv-accent\)/);
  assert.match(clair, /border-radius: var\(--rayon-fenetre\)/);
  assert.match(clair, /font-family: var\(--police\)/);
  assert.match(clair, /box-shadow: var\(--ombre-flottante\)/);
  assert.match(css, /\.srv-barre \{[^}]*min-block-size: var\(--entete-app\)/);
  assert.match(css, /\.serveur-fenetre::backdrop \{ background: var\(--voile\); \}/);
  // Bandeau de synthèse : aplat d’ardoise, sans dégradé décoratif ; le texte y reste lisible pour chaque état.
  assert.doesNotMatch(css, /linear-gradient\(150deg/);
  const synthese = /\.srv-synthese \{[^}]*\}/.exec(css)[0];
  const texte = valeur(synthese, 'color');
  for (const [etat, fond] of [['ok', valeur(synthese, 'background')], ...['inconnu', 'attention', 'erreur'].map((t) =>
    [t, valeur(new RegExp(`\\.srv-synthese\\[data-ton="${t}"\\] \\{[^}]*\\}`).exec(css)?.[0] ?? '', 'background')])]) {
    assert.ok(fond, `fond de synthèse ${etat}`);
    assert.ok(ratio(texte, fond) >= 4.5, `synthèse ${etat} : ${texte} sur ${fond}`);
  }
  // Largeur intermédiaire : activité et annexe partagent les mêmes deux pistes (2 × 2 puis 2), sans tuile orpheline.
  assert.match(css, /@container serveur \(min-width: 441px\) and \(max-width: 759px\) \{\s*\.srv-activite, \.srv-annexe \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.doesNotMatch(css, /#00697a|#00788c|#5fd3e6/i, 'plus aucun bleu-vert de l’ancienne console');
});
