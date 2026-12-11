import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { correspondApp, monterMaquette } from '../docs/maquette-reglages.js';

const lire = (fichier) => readFileSync(new URL('../docs/' + fichier, import.meta.url), 'utf8');

function panneau(html, id) {
  const debut = html.indexOf(`<article id="${id}"`);
  assert.ok(debut >= 0, `Panneau absent : ${id}`);
  return html.slice(debut, html.indexOf('</article>', debut));
}

test('#903 : deux apps installées, leurs fiches uniques et un raccourci séparé', () => {
  const html = lire('maquette-reglages.html');
  const apps = panneau(html, 'apps');
  const fiches = [...apps.matchAll(/data-app="([^"]+)" data-vers="([^"]+)"/g)];
  assert.deepEqual(fiches.map(([, nom, id]) => [nom, id]), [
    ['2 Horizons', 'fiche-dense'],
    ['Échos de papier', 'fiche-minimale'],
  ]);
  assert.match(apps, /Rechercher dans les apps/);
  assert.match(apps, /data-lettre="#"/);
  assert.match(apps, /data-lettre="E"/);
  assert.match(apps, /Raccourcis vers des sites/);
  assert.match(apps, /App Store/);
  assert.match(apps, /Désactivée/);
  assert.doesNotMatch(apps, /Toujours active/);
  for (const [, nom, id] of fiches) {
    const fiche = panneau(html, id);
    assert.ok(fiche.includes(nom));
    assert.match(fiche, /Version [\d.]+/);
    assert.match(fiche, /data-retour="apps"/);
  }
});

test('#903 : recherche sans accents, index des chiffres et état sans résultat', () => {
  const html = lire('maquette-reglages.html');
  const noms = [...panneau(html, 'apps').matchAll(/data-app="([^"]+)"/g)].map(([, nom]) => nom);
  const script = lire('maquette-reglages.js');
  const filtrer = (recherche, lettre) => noms.filter((nom) => correspondApp(nom, recherche, lettre));
  assert.deepEqual(filtrer(' ECHOS ', ''), ['Échos de papier']);
  assert.deepEqual(filtrer('', 'E'), ['Échos de papier']);
  assert.deepEqual(filtrer('', '#'), ['2 Horizons']);
  assert.deepEqual(filtrer('échos', '#'), []);
  assert.match(panneau(html, 'apps'), /id="resultats-apps" role="status"/);
  assert.match(script, /Aucune app ne correspond à la recherche\./);
});

test('#903 : la recherche trouve une app quand les mots sont saisis dans un autre ordre', () => {
  assert.equal(correspondApp('Échos de papier', 'papier échos', ''), true);
});

function preparerRecherche() {
  const recherche = new EventTarget();
  const raccourci = { textContent: 'Carnet d’essai', dataset: { vers: 'raccourci' }, hidden: false };
  const fiche = { querySelector: (selecteur) => selecteur === '[data-emplacement]' ? { textContent: 'Accueil' } : null };
  const groupe = { hidden: false };
  const ligne = { hidden: false };
  const app = { dataset: { app: 'Échos de papier' }, closest: () => ligne };
  const resultats = { textContent: '' };
  const noeuds = new Map([
    ['theme', new EventTarget()], ['recherche-rubriques', new EventTarget()],
    ['recherche-apps', recherche], ['resultats-apps', resultats],
    ['raccourci', fiche], ['groupe-raccourcis', groupe],
  ]);
  const selecteurs = new Map([['[data-app]', [app]], ['[data-raccourci]', [raccourci]]]);
  monterMaquette({
    getElementById: (id) => noeuds.get(id),
    querySelectorAll: (selecteur) => selecteurs.get(selecteur) ?? [],
  });
  const saisir = (valeur) => {
    recherche.value = valeur;
    recherche.dispatchEvent(new Event('input'));
  };
  return { saisir, raccourci, groupe, ligne, resultats };
}

test('#903 : la recherche filtre les raccourcis et les compte dans les résultats', () => {
  assert.match(panneau(lire('maquette-reglages.html'), 'apps'), /<button[^>]+\bdata-raccourci\s+data-vers="raccourci">/);
  const { saisir, raccourci, resultats } = preparerRecherche();
  saisir('Carnet d’essai');
  assert.equal(raccourci.hidden, false);
  assert.equal(resultats.textContent, '');

  saisir('introuvable');
  assert.equal(raccourci.hidden, true);
  assert.equal(resultats.textContent, 'Aucune app ne correspond à la recherche.');
});

test('#903 : la maquette ouverte en fichier charge un script classique généré et interactif', () => {
  const html = lire('maquette-reglages.html');
  const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map(([balise]) => balise);
  assert.equal(scripts.length, 1);
  const [, fichier] = scripts[0].match(/^<script defer src="([^"/]+\.js)">$/) ?? [];
  assert.ok(fichier, 'La maquette doit charger un script classique local après la lecture du document.');
  const script = lire(fichier);
  const generateur = fileURLToPath(new URL('../outils/generer-maquette-reglages.mjs', import.meta.url));
  assert.equal(script, execFileSync(process.execPath, [generateur], { encoding: 'utf8' }));

  const general = { hidden: false };
  const apps = { id: 'apps', hidden: true, querySelector: (selecteur) => selecteur === 'h2' ? { focus() {} } : null };
  const boutonApps = Object.assign(new EventTarget(), { dataset: { vers: 'apps' } });
  const attributsTheme = new Map();
  const theme = Object.assign(new EventTarget(), { setAttribute: attributsTheme.set.bind(attributsTheme) });
  const classes = new Set();
  const noeuds = new Map([
    ['apps', apps], ['theme', theme],
    ['recherche-rubriques', new EventTarget()], ['recherche-apps', new EventTarget()],
  ]);
  const selecteurs = new Map([['article[data-panneau]', [general, apps]], ['[data-vers]', [boutonApps]]]);
  runInNewContext(script, { document: {
    getElementById: (id) => noeuds.get(id),
    querySelectorAll: (selecteur) => selecteurs.get(selecteur) ?? [],
    body: { classList: { toggle: (classe) => { classes.add(classe); return true; } } },
  } });
  boutonApps.dispatchEvent(new Event('click'));
  assert.equal(general.hidden, true);
  assert.equal(apps.hidden, false);
  theme.dispatchEvent(new Event('click'));
  assert.ok(classes.has('sombre'));
  assert.equal(attributsTheme.get('aria-pressed'), 'true');
});

test('#903 : l’emplacement affiché permet de trouver un raccourci', () => {
  const { saisir, ligne, raccourci, resultats } = preparerRecherche();
  saisir('Accueil');
  assert.equal(raccourci.hidden, false);
  assert.equal(ligne.hidden, true);
  assert.equal(resultats.textContent, '');
  saisir('accueil carnet');
  assert.equal(raccourci.hidden, false);
  assert.match(panneau(lire('maquette-reglages.html'), 'raccourci'), /\bdata-emplacement>Accueil<\/span>/);
});

test('#903 : le groupe des raccourcis disparaît quand seul un résultat d’app correspond', () => {
  const { saisir, groupe, ligne } = preparerRecherche();
  saisir('papier échos');
  assert.equal(ligne.hidden, false);
  assert.equal(groupe.hidden, true);
  saisir('');
  assert.equal(groupe.hidden, false);
  assert.match(panneau(lire('maquette-reglages.html'), 'apps'), /<section[^>]*\bid="groupe-raccourcis"[^>]*>\s*<h3[^>]*>Raccourcis vers des sites<\/h3>/);
});

test('#903 : en largeur compacte, la rubrique active de la maquette garde son fond de sélection', () => {
  const html = lire('maquette-reglages.html');
  assert.match(html, /href="\.\.\/web\/admin\/fenetre-reglages\.css"[\s\S]*href="maquette-reglages\.css"/);
  const css = lire('maquette-reglages.css');
  const [, compact = ''] = css.match(/@container reglages \(max-width: 760px\) \{([\s\S]*?)^\}/m) ?? [];
  assert.match(compact, /body \.maquette-cadre \.maquette-fenetre \.maquette-navigation \.ios-ligne\[aria-current="page"\]\s*\{\s*background:\s*var\(--reg-actif\);/);
});

test('#903 : la fiche dense ordonne ses six sections et la fiche minimale masque les autres', () => {
  const html = lire('maquette-reglages.html');
  const rubriques = (id) => [...panneau(html, id).matchAll(/<h3 class="ios-titre-groupe">([^<]+)<\/h3>/g)].map(([, titre]) => titre);
  assert.deepEqual(rubriques('fiche-dense'), [
    'Autorisations', 'Notifications', 'Recherche', 'Actualisation', 'Stockage', 'Réglages propres à l’app', 'Actions sensibles',
  ]);
  assert.deepEqual(rubriques('fiche-minimale'), ['Recherche']);
  assert.match(panneau(html, 'fiche-dense'), /<details[^>]*>\s*<summary[^>]*>Réglages avancés/);
  assert.match(panneau(html, 'fiche-dense'), /Verrouillage de l’app[\s\S]*?Désactivé/);
});

test('#903 : le retour de la fiche rend le focus à la ligne qui l’a ouverte', () => {
  let focus;
  const controle = (options = {}) => Object.assign(new EventTarget(), {
    focus() { focus = this; },
    setAttribute() {},
  }, options);
  const titreApps = controle({ textContent: 'Apps' });
  const titreFiche = controle();
  const retour = controle({ dataset: { retour: 'apps' } });
  const apps = { id: 'apps', dataset: { panneau: 'apps' }, querySelector: () => titreApps };
  const fiche = {
    id: 'fiche-dense', dataset: { panneau: 'apps' },
    querySelector: (selecteur) => selecteur === '[data-retour]' ? retour : titreFiche,
  };
  const ligne = controle({ dataset: { vers: fiche.id }, closest: () => apps });
  const selecteurs = new Map([
    ['article[data-panneau]', [apps, fiche]],
    ['[data-vers]', [ligne]],
    ['[data-retour]', [retour]],
  ]);
  const noeuds = new Map([
    [apps.id, apps], [fiche.id, fiche],
    ['theme', controle()], ['recherche-rubriques', controle()], ['recherche-apps', controle()],
  ]);
  monterMaquette({
    getElementById: (id) => noeuds.get(id),
    querySelectorAll: (selecteur) => selecteurs.get(selecteur) ?? [],
  });
  ligne.dispatchEvent(new Event('click'));
  assert.equal(apps.hidden, true);
  assert.equal(fiche.hidden, false);
  assert.equal(focus, titreFiche);
  retour.dispatchEvent(new Event('click'));
  assert.equal(fiche.hidden, true);
  assert.equal(apps.hidden, false);
  assert.equal(focus, ligne);
});

test('#931 : les accès déclarés sont distingués des accès modifiables et les actions sensibles sont confirmées', () => {
  const html = lire('maquette-reglages.html');
  const confidentialite = panneau(html, 'confidentialite');
  assert.match(confidentialite, /Internet[\s\S]*?1 app[\s\S]*?2 Horizons[\s\S]*?Modifiable/);
  assert.match(confidentialite, /Coffre[\s\S]*?1 app[\s\S]*?2 Horizons[\s\S]*?Géré par le serveur/);
  assert.match(confidentialite, /Réseau local[\s\S]*?Aucune/);
  for (const action of ['confirmation-cache', 'confirmation-app', 'confirmation-session']) {
    assert.ok(html.includes(`data-confirmer="${action}"`), `Déclencheur absent : ${action}`);
    const [, contenu] = new RegExp(`<dialog id="${action}"[^>]+aria-labelledby="[^"]+"[^>]+aria-describedby="[^"]+"[^>]*>([\\s\\S]*?)</dialog>`).exec(html) ?? [];
    assert.ok(contenu, `Confirmation absente : ${action}`);
    assert.match(contenu, /<form method="dialog">/);
    assert.match(contenu, /<button[^>]+autofocus[^>]*>Annuler<\/button>/);
  }
  assert.match(html, /Le cache est effacé\. Les réglages, les historiques et les bases sont conservés\./);
  assert.doesNotMatch(html, /<style\b|\sstyle=|\son[a-z]+=|<script(?![^>]+\bsrc=)|(?:href|src)="https?:/i);
});
