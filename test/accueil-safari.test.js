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

test('Plex Grand garde deux affiches par page même avec huit films disponibles', async () => {
  const { dispositionAffiches } = await import('../web/public/widget-medias.js');
  const films = Array.from({ length: 8 }, (_, i) => i + 1);
  const { capacite, colonnes } = dispositionAffiches('grand', films.length, 'recents');
  assert.equal(capacite, 2);
  assert.equal(colonnes, 2);
  assert.deepEqual(Array.from({ length: 4 }, (_, page) => films.slice(page * capacite, (page + 1) * capacite)),
    [[1, 2], [3, 4], [5, 6], [7, 8]]);
  assert.deepEqual(dispositionAffiches('grand', 1, 'recents'), { capacite: 2, colonnes: 1 });
  assert.deepEqual(dispositionAffiches('grand', 2, 'livres'), { capacite: 8, colonnes: 2 });
});

test('l’ombre épouse l’affiche et laisse les zones transparentes sans cadre', () => {
  const style = publicWeb('accueil-grille.css').match(/\.carte\.media \.piste img\.affiche \{([^}]+)\}/)?.[1];
  assert.match(style, /box-shadow: none/);
  assert.match(style, /filter: drop-shadow\(/);
});

test('Grand réserve la largeur de la colonne, même avec une légende courte', () => {
  const style = publicWeb('accueil-grille.css').match(/\.media\[data-format="grand"\] \.piste figure \{([^}]+)\}/)?.[1];
  assert.match(style, /grid-template-columns: minmax\(0, 1fr\)/);
});

test('la vitrine aligne le titre, la courbe et les valeurs sur les marges communes', () => {
  const css = publicWeb('style.css');
  const regles = css.match(/\.carte\.vitrine\s*(?:,[^{]+)?\{[^}]+\}/)?.[0] ?? '';
  assert.match(regles, /padding-block-start: var\(--widget-marge-bloc\)/);
  assert.match(regles, /padding-inline: var\(--widget-marge-laterale\)/);
  for (const nom of ['graphe', 'valeurs']) {
    const bloc = css.split('.vitrine-' + nom + ' {')[1].split('}')[0];
    assert.match(bloc, /margin: \d+px 0 (?:0|\d+px);/);
  }
});

test('la cible tactile du cadenas reste active avec le verre renforcé', () => {
  const css = publicWeb('style.css');
  assert.match(css, /:is\(#cadenas, [^)]+\)::after\s*\{[^}]*inset: var\(--bord-commande\)/);
  assert.doesNotMatch(css, /verre-renforce[^{]*#cadenas[^{]*::after\s*\{[^}]*content: none/);
});

test('la caméra aligne son titre sans réduire la largeur de l’image', () => {
  const css = publicWeb('style.css');
  assert.match(css, /\.carte\.camera\s*\{[^}]*padding-inline: var\(--widget-marge-laterale\)/);
  assert.match(css, /\.camera > header\s*\{[^}]*inset: [\d.]+px var\(--widget-marge-laterale\) auto/);
  assert.match(css, /\.camera-cadre\s*\{[^}]*margin-inline: calc\(0px - var\(--widget-marge-laterale\)\)/);
});
