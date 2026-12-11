import assert from 'node:assert/strict';
import { calculerGrille } from '../web/public/grille-accueil.js';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const racine = new URL('..', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, racine), 'utf8');

function fichiersWeb(dossier = new URL('web/', racine), extensions = /\.(?:js|html)$/) {
  return readdirSync(dossier, { withFileTypes: true }).flatMap((entree) => {
    const chemin = new URL(entree.name + (entree.isDirectory() ? '/' : ''), dossier);
    if (entree.isDirectory()) return fichiersWeb(chemin, extensions);
    return extensions.test(entree.name) ? [chemin] : [];
  });
}

function sansCommentaires(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function classesCSS(css) {
  const texte = sansCommentaires(css);
  const classes = new Set();
  for (const correspondance of texte.matchAll(/([^{}]+)\{/g)) {
    const selecteur = correspondance[1].trim();
    if (selecteur.startsWith('@')) continue;
    for (const classe of selecteur.matchAll(/(?:^|[^\w-])\.([A-Za-z_][\w-]*)/g)) classes.add(classe[1]);
  }
  return classes;
}

function classesSources(sources) {
  const classes = new Set();
  const expressions = [
    /\b(?:classe|class)\s*:\s*['"`]([^'"`$]*)/g,
    /\bclass\s*:\s*['"`]([^'"`$]*)/g,
    /\bclassName\s*=\s*['"`]([^'"`$]*)/g,
    /\bclassList\.(?:add|remove|toggle)\s*\(\s*['"`]([^'"`$]*)/g,
    // Gabarits du socle qui reçoivent la classe en premier argument (cadre, état), et la ligne vide du gabarit liste.
    /\b(?:carte|cadreWidget|etatWidget)\s*\(\s*['"`]([^'"`$]*)/g,
    /\bclasseVide\s*:\s*['"`]([^'"`$]*)/g,
    /\bclass=['"]([^'"]*)['"]/g,
  ];
  for (const source of sources) for (const expression of expressions) {
    for (const chaine of source.matchAll(expression)) {
      for (const nom of chaine[1].split(/\s+/)) if (/^[A-Za-z_][\w-]*$/.test(nom)) classes.add(nom);
    }
  }
  const texte = sources.join('\n');
  // Ces classes viennent de valeurs API ou d’expressions qui ajoutent un préfixe dynamique.
  if (texte.includes("classe: 'sortie ' + e.type")) ['film', 'serie', 'album'].forEach((nom) => classes.add(nom));
  if (texte.includes("classe: 'baie ' + b.etat")) ['ok', 'attention', 'erreur', 'vide'].forEach((nom) => classes.add(nom));
  if (texte.includes("'stats-couleur-' + i")) for (let i = 0; i < 12; i += 1) classes.add(`stats-couleur-${i}`);
  if (/(?:^|[\s'"])t-['"]\s*\+\s*taille\b/.test(texte)) ['t-petit', 't-moyen', 't-grand'].forEach((nom) => classes.add(nom));
  if (texte.includes("'tele-ligne etat-' + t.etat")) ['etat-telechargement', 'etat-attente', 'etat-pause', 'etat-erreur'].forEach((nom) => classes.add(nom));
  // Les autres classes sont produites par des expressions explicites plutôt que des chaînes littérales complètes.
  if (/\(it\.w\s*>=\s*4\s*\?\s*' large'/.test(texte)) classes.add('large');
  if (/\(it\.h\s*>=\s*4\s*\?\s*' haut'/.test(texte)) classes.add('haut');
  if (/\(synology\s*\?\s*' synology'\s*:\s*''\)/.test(texte)) classes.add('synology');
  if (/const classe = libelle === 'IP publique' \? 'metrique metrique-ip' : 'metrique'/.test(texte)) ['metrique', 'metrique-ip'].forEach((nom) => classes.add(nom));
  if (/\(grand \? 'stats-grand' : 'stats-moyen'\)/.test(texte)) ['stats-grand', 'stats-moyen'].forEach((nom) => classes.add(nom));
  if (/\(compactSansNoms \? ' stats-sans-noms'/.test(texte)) classes.add('stats-sans-noms');
  if (/\(enorme \? ' stats-enorme'/.test(texte)) classes.add('stats-enorme');
  return classes;
}

const css = [lire('web/public/accueil-grille.css'), lire('web/public/style.css'), lire('web/public/widget-lecture.css')].join('\n');
const interfacesModules = readdirSync(new URL('modules/', racine), { withFileTypes: true })
  .filter((entree) => entree.isDirectory())
  .map((entree) => new URL('modules/' + entree.name + '/portail/', racine))
  .filter((dossier) => existsSync(dossier));
const sources = [...fichiersWeb(), ...interfacesModules.flatMap((dossier) => fichiersWeb(dossier))]
  .map((chemin) => readFileSync(chemin, 'utf8'));
const sectionGabarit = css.slice(css.indexOf('/* Widgets de conteneur — gabarit commun'), css.indexOf('/* Bibliothèque : cartes de catégories'));

test('le code de web n’injecte pas de HTML avec innerHTML', () => {
  for (const source of sources) assert.doesNotMatch(source, /\.innerHTML\b|\binnerHTML\s*=/i);
});

test('les feuilles de style ne contiennent aucun !important', () => {
  for (const chemin of fichiersWeb(undefined, /\.css$/)) {
    assert.doesNotMatch(sansCommentaires(readFileSync(chemin, 'utf8')), /!\s*important\b/i, chemin.pathname);
  }
});

test('le gabarit des widgets définit ses règles et ses jetons une seule fois', () => {
  assert.ok(sectionGabarit.length > 0, 'section du gabarit absente');
  for (const selecteur of [
    '.prive-carte.conteneur {',
    '.prive-carte.conteneur .metrique {',
    '.prive-carte.conteneur .metrique > .lib {',
    '.carte header h3, .prive-carte header h3, .carte > h3, .prive-carte > h3 {',
  ]) assert.equal((sectionGabarit.match(new RegExp(selecteur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length, 1, `${selecteur} doit être défini une fois`);
  for (const jeton of ['--tuile-fond', '--tuile-rayon', '--lib-taille', '--val-taille', '--titre-taille']) {
    assert.equal((css.match(new RegExp(`${jeton}\\s*:`,'g')) ?? []).length, 1, `${jeton} doit avoir une définition unique`);
  }
});

test('chaque classe des sélecteurs publics existe dans les sources web', () => {
  const connues = classesSources(sources);
  const inconnues = [...classesCSS(css)].filter((classe) => !connues.has(classe)).sort();
  assert.deepEqual(inconnues, [], `classes CSS sans usage dans le socle et les interfaces des modules : ${inconnues.join(', ')}`);
});

test('la grille placée utilise des pistes explicites par axe et conserve les en-têtes alignés', () => {
  const { cols, lignes } = calculerGrille(1920, 1080);
  assert.deepEqual([cols, lignes], [14, 8]);
  assert.match(css, /grid-template-columns: repeat\(var\(--cols\), minmax\(var\(--piste-min\), 1fr\)\)/);
  assert.match(css, /grid-template-rows: repeat\(var\(--lignes\), minmax\(var\(--piste-min\), 1fr\)\)/);
  assert.match(lire('web/public/index.html'), /<link rel="stylesheet" href="\/app\/accueil-grille.css">/);
  assert.match(css, /--gap: 20px/);   // écart iPad par défaut, avant le calcul de la grille
  assert.match(css, /\.page \{[^}]*padding: 46px 20px 18px/);
  assert.match(css, /\.carte > header[^{}]*\{ height: 20px; min-height: 20px/);
  assert.match(css, /\.carte header h3 > \.ctr-icone[^{}]*\{[^}]*width: 16px; height: 16px/);
  // Mini-icône de l’app en couleur (choix du propriétaire, 1er décembre 2026) : jamais désaturée, gabarit d’icône d’Iportail.
  assert.match(css, /\.carte header h3 > img\.ctr-icone[^{}]*\{[^}]*width: 18px; height: 18px; border-radius: var\(--rayon-icone-app\)/);
  assert.doesNotMatch(css, /header (?:h3 > )?img\.ctr-icone[^{}]*\{[^}]*grayscale/);
});

test('le trait d’accueil reste toujours visible : blanc, 5 px, cerclé d’une ombre, jamais masqué', () => {
  const css = readFileSync(new URL('../web/public/style.css', import.meta.url), 'utf8');
  const regle = css.slice(css.lastIndexOf('.trait-accueil::before {'));
  assert.match(regle, /height: 5px/);
  assert.match(regle, /background: #fff/);
  assert.match(regle, /box-shadow:/);
  assert.match(css, /\.trait-accueil \{ opacity: 1; visibility: visible; \}/);
});
