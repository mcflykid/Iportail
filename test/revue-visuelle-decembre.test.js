// Revue visuelle de l’instance de recette (8 décembre 2026) : règles vérifiables sans navigateur.
// Le rendu (tablette, téléphone, bureau) est contrôlé par test/revue-visuelle-decembre-rendu.mjs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculerGrille, facteurContenuWidget, lignesEmpilees, plafonnerCelluleDebout } from '../web/public/grille-accueil.js';

const RACINE = new URL('..', import.meta.url);
const source = (chemin) => readFileSync(new URL(chemin, RACINE), 'utf8');

test('une page de tablette debout tient en hauteur : la case suit le nombre de lignes réempilées', () => {
  // Trois widgets 4 × 6 sur la grille 12 × 6 deviennent 12 lignes sur 8 colonnes.
  const hautes = [0, 4, 8].map((col) => ({ col, lig: 0, w: 4, h: 6 }));
  assert.equal(lignesEmpilees(hautes, 8), 12);
  // Grille dense : un 2 × 2 comble le trou laissé par un 4 × 2 qui ne tient pas sur la ligne.
  assert.equal(lignesEmpilees([{ col: 0, lig: 0, w: 4, h: 2 }, { col: 4, lig: 0, w: 2, h: 2 }, { col: 6, lig: 0, w: 4, h: 2 },
    { col: 10, lig: 0, w: 2, h: 2 }], 8), 4);
  for (const [largeur, hauteur] of [[820, 1180], [1024, 1366]]) {
    const hauteurPages = hauteur - 126;
    const grille = calculerGrille(largeur, hauteur, hauteurPages);
    assert.equal(grille.cols, 8, `${largeur} × ${hauteur}`);
    const reduite = plafonnerCelluleDebout(grille, hauteurPages, 12);
    const contenu = 46 + 18 + 12 * reduite.cell + 11 * reduite.gap;
    assert.ok(contenu <= hauteurPages, `${largeur} × ${hauteur} : ${contenu} px pour ${hauteurPages} px disponibles`);
    // Une page courte garde sa case, calculée sur la largeur.
    assert.equal(plafonnerCelluleDebout(grille, hauteurPages, 4), grille);
  }
  // Téléphone (4 colonnes) et grilles placées : inchangés.
  const telephone = calculerGrille(390, 844, 718);
  assert.equal(plafonnerCelluleDebout(telephone, 718, 30), telephone);
  const paysage = calculerGrille(1280, 800, 674);
  assert.equal(plafonnerCelluleDebout(paysage, 674, 30), paysage);
});

test('le contenu des widgets grandit avec la case sur tablette, comme sur la grille moyenne', () => {
  assert.equal(facteurContenuWidget(calculerGrille(1280, 800, 674)), 1.23, 'grille moyenne de référence inchangée');
  const tablette = calculerGrille(1024, 1366, 1240);
  assert.ok(facteurContenuWidget(tablette) > 1.5, 'tablette debout : plus de grands vides autour d’un contenu minuscule');
  assert.equal(facteurContenuWidget(calculerGrille(390, 844, 718)), 1, 'téléphone inchangé');
});

test('« Iportail » s’écrit partout ainsi', () => {
  const fichiers = execFileSync('git', ['ls-files', '-z'], { cwd: RACINE, encoding: 'utf8' }).split('\0')
    .filter((f) => /\.(?:js|mjs|css|html|json|md)$/.test(f) && f !== 'test/revue-visuelle-decembre.test.js');
  const fautifs = fichiers.filter((f) => /\biPortail\b/.test(source(f)));
  assert.deepEqual(fautifs, []);
});

test('mêmes mots dans l’app et le widget : imprimante « Tricolore », titre « Docker »', () => {
  const widgets = source('web/public/widgets.js');
  assert.match(widgets, /\['Encre coul', 'Tricolore', 'couleur'\]/);
  assert.match(source('distribution/hp/portail/hp.js'), /jauge\('Tricolore'/);
  assert.match(widgets, /docker: 'Docker',/);
});

test('l’infobulle d’une semaine Plex écrit l’année et garde sa majuscule de phrase', async () => {
  const { texteSemainePlex } = await import('../web/public/widgets.js');
  assert.equal(texteSemainePlex('2025-12-10', '2025-12-16'), 'Semaine du 10 au 16 déc. 2025');
  assert.equal(texteSemainePlex('2025-11-29', '2025-12-05'), 'Semaine du 29 nov. au 5 déc. 2025');
  assert.equal(texteSemainePlex('2025-12-29', '2026-01-04'), 'Semaine du 29 déc. 2025 au 4 janv. 2026');
  assert.doesNotMatch(source('web/public/style.css'), /\.chaleur-bulle strong \{[^}]*capitalize/);
});

test('RX et TX d’un conteneur : l’infobulle dit débit ou total', async () => {
  const { infobulleReseau } = await import('../web/public/widgets.js');
  assert.equal(infobulleReseau('Reçu', true, '9,6 Ko/s'), 'Reçu — débit actuel : 9,6 Ko/s');
  assert.equal(infobulleReseau('Envoyé', false, '3,5 Go'), 'Envoyé — total depuis le démarrage du conteneur : 3,5 Go');
});

test('le dernier relevé d’un widget est gardé pour l’onglet, borné et oublié à la sortie de la vue privée', async (t) => {
  const stock = new Map();
  const precedent = globalThis.sessionStorage;
  globalThis.sessionStorage = { getItem: (c) => stock.get(c) ?? null, setItem: (c, v) => stock.set(c, String(v)) };
  t.after(() => { if (precedent === undefined) delete globalThis.sessionStorage; else globalThis.sessionStorage = precedent; });
  const { memoriserReleve, dernierReleve, oublierRelevesPrives } = await import('../web/public/rafraichissement.js');
  const t0 = 1_000_000;
  memoriserReleve('/admin/api/prive/conteneurs', { elements: [{ nom: 'exemple', cpu: 1.5 }] }, t0);
  memoriserReleve('/api/meteo', { temperature: 12 }, t0);
  memoriserReleve('/autre/chemin', { secret: 1 }, t0);
  memoriserReleve('/admin/api/prive/trop-gros', { texte: 'x'.repeat(40_000) }, t0);
  assert.deepEqual(dernierReleve('/admin/api/prive/conteneurs', t0 + 1000), { elements: [{ nom: 'exemple', cpu: 1.5 }] });
  assert.equal(dernierReleve('/autre/chemin', t0), undefined, 'seules les routes de données sont gardées');
  assert.equal(dernierReleve('/admin/api/prive/trop-gros', t0), undefined, 'une réponse volumineuse n’est pas gardée');
  assert.equal(dernierReleve('/admin/api/prive/conteneurs', t0 + 16 * 60_000), undefined, 'un relevé trop ancien n’est plus montré');
  oublierRelevesPrives();
  assert.equal(dernierReleve('/admin/api/prive/conteneurs', t0 + 1000), undefined);
  assert.deepEqual(dernierReleve('/api/meteo', t0 + 1000), { temperature: 12 }, 'les données publiques restent');
  assert.match(source('web/public/main.js'), /viderSourcesPrivees\(\);/);
});

test('mode modification : « Annuler » et Échap quittent sans enregistrer', () => {
  const editeur = source('web/admin/editeur.js');
  assert.match(editeur, /texte: 'Annuler', title: 'Quitter sans enregistrer', onclick: abandonner/);
  const clavier = editeur.slice(editeur.indexOf('const sortirAuClavier'), editeur.indexOf('addEventListener(\'keydown\', sortirAuClavier)'));
  assert.match(clavier, /abandonner\(\);/);
  assert.doesNotMatch(clavier, /terminer\(\)/, 'Échap n’enregistre plus');
});

test('fiche d’un service : ni « undefined » ni tableau converti en texte', () => {
  const fiche = source('web/public/fiche-service.js');
  assert.match(fiche, /contenu\.replaceChildren\(\.\.\.\[/);
  assert.match(fiche, /\]\.filter\(Boolean\)\);/);
  assert.match(fiche, /etatMaintenance\.replaceChildren\(\.\.\.\(/);
  assert.doesNotMatch(fiche, /el\('select'/, 'plus de menu natif pour la durée');
});
