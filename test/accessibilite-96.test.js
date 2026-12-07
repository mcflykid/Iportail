import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { appliquerAccessibilite, controleTailleTexte, libelleTailleTexte, mesuresTexte } from '../web/public/accessibilite.js';

test('le curseur synchronise le remplissage et la valeur visible avec la préférence', (t) => {
  class Element extends EventTarget {
    enfants = [];
    attributs = new Map();
    styles = new Map();
    style = { setProperty: (nom, valeur) => this.styles.set(nom, valeur) };
    get min() { return this.attributs.get('min'); }
    get max() { return this.attributs.get('max'); }
    setAttribute(nom, valeur) { this.attributs.set(nom, valeur); }
    append(...enfants) { this.enfants.push(...enfants); }
  }
  globalThis.document = { createElement: () => new Element() };
  t.after(() => { delete globalThis.document; });
  let preference = 105;
  const ouvrir = () => controleTailleTexte(preference, (valeur) => { preference = valeur; });
  const [mesure, rangee] = ouvrir().enfants;
  const curseur = rangee.enfants[1];
  assert.deepEqual(['min', 'max', 'step'].map((nom) => curseur.attributs.get(nom)), ['70', '140', '1']);
  assert.equal(curseur.styles.get('--taille-texte-progression'), '0.5');
  for (const [valeur, progression, libelle] of [
    [70, '0', 'Minuscule'], [71, String(1 / 70), 'Minuscule'], [140, '1', 'Accessibilité'],
  ]) {
    curseur.value = String(valeur);
    curseur.dispatchEvent(new Event('input'));
    assert.equal(curseur.styles.get('--taille-texte-progression'), progression);
    assert.equal(mesure.textContent, libelle + ' · ' + valeur + ' %');
    assert.equal(curseur.attributs.get('aria-valuetext'), libelle + ', ' + valeur + ' %');
    assert.equal(preference, valeur);
  }
  const [mesureRouverte, rangeeRouverte] = ouvrir().enfants;
  assert.equal(mesureRouverte.textContent, 'Accessibilité · 140 %');
  assert.equal(rangeeRouverte.enfants[1].styles.get('--taille-texte-progression'), '1');
});

test('sept paliers mesurés et valeurs historiques du curseur', () => {
  for (const [taille, nom, ligne, recherche] of [
    [70, 'Minuscule', 44, 32], [78, 'Compact', 46, 35], [85, 'Très petit', 49, 38], [92, 'Petit', 50, 40], [100, 'Standard', 52, 44],
    [115, 'Grand', 54, 48], [140, 'Accessibilité', 63, 68],
  ]) {
    assert.equal(libelleTailleTexte(taille), nom);
    assert.deepEqual(mesuresTexte(taille), { taille, ligne, recherche });
  }
  assert.equal(libelleTailleTexte(105), '105 %');
  assert.deepEqual(mesuresTexte(105), { taille: 105, ligne: 52 + 2 / 3, recherche: 44 + 4 / 3 });
  for (const invalide of ['140', 69, 141, 110.5, null]) assert.deepEqual(mesuresTexte(invalide), mesuresTexte());
});

test('les changements du système sont suivis et un choix explicite prime', (t) => {
  const medias = new Map();
  const classes = new Set();
  const variables = new Map();
  t.after(() => { delete globalThis.matchMedia; delete globalThis.document; });
  globalThis.matchMedia = (requete) => medias.get(requete) ?? medias.set(requete, {
    matches: false, addEventListener(_, changer) { this.changer = changer; },
  }).get(requete);
  globalThis.document = {
    body: { classList: { toggle(classe, actif) { if (actif) classes.add(classe); else classes.delete(classe); } } },
    documentElement: { style: { setProperty: (nom, valeur) => variables.set(nom, valeur) } },
  };
  appliquerAccessibilite();
  assert.equal(classes.size, 0);
  for (const media of medias.values()) { media.matches = true; media.changer(); }
  assert.deepEqual(classes, new Set(['reduire-animations', 'contraste', 'transparence-reduite']));
  appliquerAccessibilite({ animations: true, transparenceReduite: true, tailleTexte: 140, gras: true,
    choixVisiteur: { animations: false, contraste: false, etiquettesIO: true } });
  assert.deepEqual(classes, new Set(['transparence-reduite', 'etiquettes-io', 'texte-accessibilite', 'gras']));
  assert.equal(variables.get('--echelle-texte'), '1.4');
  for (const media of medias.values()) { media.matches = false; media.changer(); }
  assert.deepEqual(classes, new Set(['transparence-reduite', 'etiquettes-io', 'texte-accessibilite', 'gras']));
});

test('la feuille de style relie les surfaces, le focus et les fondus aux classes effectives', () => {
  const lire = (fichier) => readFileSync(new URL('../web/' + fichier, import.meta.url), 'utf8');
  const publicCss = lire('public/style.css'), adminCss = lire('admin/fenetre-reglages.css');
  assert.match(publicCss, /--opaque-dock: #0b0b1f/);
  assert.match(publicCss, /--opaque-carte: #0f0f10/);
  assert.match(publicCss, /\.ios-switch \{[^}]*width: 62px;[^}]*height: 28px;/);
  assert.match(lire('public/jetons.css'), /body\.contraste[^{}]*\{[^}]*--focus-largeur: 3px/);
  assert.match(publicCss, /@keyframes nexus-fondu-entree \{ from \{ opacity: 0; \} to \{ opacity: 1; \} \}/);
  assert.match(adminCss, /\.ios-ligne \.ios-pict \{ width: 28px; height: 28px;/);
  assert.match(adminCss, /body\.texte-accessibilite[^{}]*\.ios-liste-col \.ios-ligne\.avec-icone \{ gap: 8px; \}/);
});

test('les horaires solaires de la météo publique suffisent et expirent en fin de journée à Paris', async () => {
  const { sombreMaintenant } = await import('../web/public/heure-apparence.js');
  const soleil = { mode: 'soleil' };
  const meteo = { jours: [{ date: '2026-11-24' }], details: { lever: '08:10', coucher: '17:00' } };
  const sombre = (date, systeme = false) => sombreMaintenant('automatique', soleil, meteo, systeme, new Date(date));
  assert.equal(sombre('2026-11-24T07:09:00Z'), true);
  assert.equal(sombre('2026-11-24T07:10:00Z', true), false);
  assert.equal(sombre('2026-11-24T15:59:00Z', true), false);
  assert.equal(sombre('2026-11-24T16:00:00Z'), true);
  assert.equal(sombre('2026-11-24T23:00:00Z'), false);
});

test('le thème solaire expire à minuit dans le fuseau du lieu des prévisions', async () => {
  const { sombreMaintenant } = await import('../web/public/heure-apparence.js');
  const soleil = { mode: 'soleil' };
  const meteo = { fuseau: 'America/Toronto', jours: [{ date: '2026-11-30' }],
    details: { lever: '07:30', coucher: '16:44' } };
  const sombre = (date, releve = meteo) => sombreMaintenant('automatique', soleil, releve, false, new Date(date));
  assert.equal(sombre('2026-11-30T21:43:00Z'), false);
  assert.equal(sombre('2026-11-30T21:44:00Z'), true);
  assert.equal(sombre('2026-11-30T23:01:00Z'), true);
  assert.equal(sombre('2026-12-01T05:00:00Z'), false);
  assert.equal(sombre('2026-11-30T22:00:00Z', { ...meteo, fuseau: 'Fictif/Invalide' }), false);
});
