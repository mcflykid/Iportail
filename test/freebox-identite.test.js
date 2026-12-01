// Identité de Freebox (étude iportail-7, fiche 6) : rouge réseau sur le socle iOS commun,
// et un Aperçu qui répond d’abord à « la connexion marche-t-elle, à quel débit ? ».
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { etatSource, joignabilite, resumeConnexion } from '../modules/freebox/portail/freebox-resume.js';

const css = readFileSync(new URL('../modules/freebox/portail/freebox.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const luminance = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)).reduce((t, c, i) => t + c * [.2126, .7152, .0722][i], 0);
const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };

test('l’Aperçu écrit l’état de la connexion et les débits de réception et d’émission', () => {
  const resume = (etat, bas, haut) => ({ resume: { mesures: [{ libelle: 'État', valeur: etat }, { libelle: 'Débit ↓', valeur: bas }, { libelle: 'Débit ↑', valeur: haut }] } });
  assert.deepEqual(resumeConnexion(resume('En ligne', 12_400_000, 1_800_000)),
    { etat: 'Connexion active', ton: 'ok', reception: '12,4 Mo/s', emission: '1,8 Mo/s' });
  assert.deepEqual(resumeConnexion(resume('Hors ligne', 0, 0)),
    { etat: 'Connexion coupée', ton: 'erreur', reception: '0 o/s', emission: '0 o/s' });   // zéro mesuré, pas absent
  assert.equal(resumeConnexion(resume('Connexion', null, null)).etat, 'Connexion en cours');
  // Donnée absente ou inattendue : rien n’est inventé.
  assert.deepEqual(resumeConnexion({}), { etat: 'État indisponible', ton: 'inconnu', reception: '—', emission: '—' });
  assert.equal(resumeConnexion(resume('<b>Inconnu</b>', -1, 'x')).etat, 'État indisponible');
  // Sans état de ligne, la sonde locale de l’appareil (valeurs réelles : 'ok', 'hors-ligne') dit seulement si la box répond.
  assert.deepEqual(resumeConnexion({ appareil: { etat: 'ok' } }), { etat: 'Freebox joignable', ton: 'inconnu', reception: '—', emission: '—' });
  assert.equal(resumeConnexion({ resume: { mesures: [] }, appareil: { etat: 'hors-ligne' } }).etat, 'Freebox injoignable');
  assert.equal(resumeConnexion({ resume: { mesures: [] }, appareil: { etat: 'hors-ligne' } }).ton, 'erreur');
  assert.equal(resumeConnexion({ ...resume('Hors ligne', 0, 0), appareil: { etat: 'ok' } }).etat, 'Connexion coupée', 'l’état de la ligne reste prioritaire');
  assert.equal(resumeConnexion({ appareil: { etat: 'En ligne' } }).etat, 'État indisponible', 'valeur jamais renvoyée par la sonde');
  // Réponse réellement servie : l’état vient du relevé serveur (etatConnexion), sans mesure « État ».
  assert.equal(resumeConnexion({ resume: { etatConnexion: 'En ligne', mesures: [{ libelle: 'Débit ↓', valeur: 5 }] } }).etat, 'Connexion active');
  assert.equal(resumeConnexion({ resume: { etatConnexion: 'Hors ligne' }, appareil: { etat: 'ok' } }).etat, 'Connexion coupée');
  assert.equal(etatSource({ resume: { etatConnexion: 'Connexion' } }), 'Connexion');
  assert.equal(etatSource({ appareil: { etat: 'ok' } }), null, 'la sonde ne donne pas l’état de la ligne');
  assert.equal(joignabilite({ etat: 'ok' }), 'Freebox joignable');
  assert.equal(joignabilite({ etat: 'hors-ligne' }), 'Freebox injoignable');
  assert.equal(joignabilite({ etat: 'toString' }), null);
  assert.equal(joignabilite({ etat: { toString: null } }), null, 'objet piégé ignoré');
  assert.equal(resumeConnexion({ appareil: { etat: ['ok'] } }).etat, 'État indisponible', 'tableau non converti en clé');
  assert.equal(etatSource({}), null);
});

test('Freebox porte le rouge réseau de son étude, lisible en clair et en sombre, avec une barre de 56 px', () => {
  const clair = /\.freebox-fenetre \{[^}]*--fb-accent:\s*(#[0-9a-f]{6})/.exec(css)?.[1];
  const sombre = /body\.sombre \.freebox-fenetre \{[^}]*--fb-accent:\s*(#[0-9a-f]{6})/.exec(css)?.[1];
  assert.equal(clair, '#9b3d41');
  assert.equal(sombre, '#ffabb1');
  for (const s of ['#ffffff', '#f2f2f7']) assert.ok(ratio(clair, s) >= 4.5, `clair sur ${s}`);
  for (const s of ['#1c1c1e', '#2c2c2e']) assert.ok(ratio(sombre, s) >= 4.5, `sombre sur ${s}`);
  assert.match(css, /\.freebox-entete \{[^}]*min-height: var\(--entete-app\)/);
  assert.match(css, /\.freebox-fenetre \{[^}]*border-radius: var\(--rayon-fenetre\)/);
  assert.match(css, /\.freebox-fenetre \{[^}]*font: 15px\/1\.35 var\(--police\)/);
  assert.match(css, /\.freebox-signature/, 'signature de l’Aperçu stylée');
  // La signature ne prend la place des relevés que s’il en reste : masquée jusqu’à 600 px de hauteur utile.
  assert.match(css, /@container freebox \(max-height: 600px\) \{\s*\.freebox-app-contenu:has\(\.freebox-signature\) \{ grid-template-rows: auto auto minmax\(0,1fr\); \}\s*\.freebox-signature \{ display: none; \}/);
});
