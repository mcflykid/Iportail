import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lire = nom => readFileSync(new URL('../' + nom, import.meta.url), 'utf8');
const publicWeb = fichier => lire('web/public/' + fichier);

test('Safari installe Iportail sous son nom et couvre les zones sûres en mode autonome', () => {
  const page = publicWeb('index.html');
  assert.match(page, /<title>Iportail<\/title>/);
  assert.match(page, /apple-mobile-web-app-title" content="Iportail"/);
  assert.match(page, /viewport-fit=cover/);
  const manifeste = JSON.parse(publicWeb('manifest.webmanifest'));
  assert.deepEqual([manifeste.name, manifeste.short_name], ['Iportail', 'Iportail']);
  const css = publicWeb('plein-ecran.css');
  assert.match(css, /100dvh/);
  assert.match(css, /--haut-sur: calc\(env\(safe-area-inset-top, 0px\) \//);
  assert.match(css, /\.page-grille\s*\{\s*padding-top: 8px/);
});

test('la carte Plex garde son lien accessible sans infobulle native', () => {
  const code = publicWeb('widgets.js').split('function attacherLien(')[1].split('return noeud;\n}')[0];
  assert.doesNotMatch(code, /setAttribute\('title', 'Ouvrir '/);
  assert.match(code, /setAttribute\('aria-label', 'Ouvrir ' \+ app.label/);
  assert.match(code, /addEventListener\('click'/);
  assert.match(code, /key === 'Enter' && e.target === noeud\) ouvrir\(\)/);
});

test('sorties, météo et fraîcheur respectent la place disponible', () => {
  const sorties = lire('modules/calendrier/portail/widgets/sorties.css');
  assert.match(sorties, /\.quand \{[^}]*white-space: nowrap/);
  assert.match(sorties, /@container sorties \(max-height: 95px\)/);
  assert.match(lire('modules/meteo/portail/meteo.css'), /\.meteo:not\(\.large\) \{ padding: 10px 14px var\(--widget-marge-bloc\)/);
  assert.match(publicWeb('accueil-grille.css'), /\.widget-releve\[data-releve="frais"\]/);
});

test('Grand répartit huit affiches sur deux rangées et agrandit la dernière paire', async () => {
  const { dispositionAffiches } = await import('../web/public/widget-medias.js');
  assert.deepEqual(dispositionAffiches('grand', 8), { capacite: 8, colonnes: 4 });
  assert.deepEqual(dispositionAffiches('grand', 2), { capacite: 8, colonnes: 2 });
  assert.deepEqual(dispositionAffiches('grand', 5), { capacite: 8, colonnes: 3 });
  assert.deepEqual(dispositionAffiches('moyen', 8), { capacite: 3, colonnes: 3 });
});

test('les images des ajouts récents restent entières quel que soit leur rapport de forme', () => {
  assert.match(publicWeb('accueil-grille.css'), /\.carte\.media \.piste img\.affiche \{[^}]*object-fit: contain;/);
});
