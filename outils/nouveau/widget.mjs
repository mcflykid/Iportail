#!/usr/bin/env node
// Crée un widget dans une app existante : rendu par nœuds texte, trois formats, états explicites, aide, style et test.
//   node outils/nouveau/widget.mjs <app> <nom> [--plan] [--racine <dossier>]
// Convention du dépôt : le widget résume, l'app donne accès aux détails (docs/direction-artistique.md). Le module garde son
// rendu dans modules/<app>/portail/widgets/ et son style à la suite de portail/<app>.css (créée au besoin) ; le branchement dans la
// disposition reste une étape explicite (voir « À faire ensuite »).
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ErreurUsage, RACINE_DEPOT, ecrireFichiers, identifiantValide, lancer, lireArguments, libelleDepuis, pascal } from './commun.mjs';

const USAGE = 'Usage : node outils/nouveau/widget.mjs <app> <nom> [--plan] [--racine <dossier>]';

function rendu({ app, nom }) {
  const classe = 'widget-' + app + '-' + nom;
  const titre = libelleDepuis(nom);
  return `// Widget « ${titre} » de l'app ${app}. Il résume : le nom, la valeur ou l'état principal et son unité, puis l'âge du relevé.
// Les détails, l'historique et les options avancées restent dans l'app. Rendu par nœuds texte uniquement : aucune donnée n'est interprétée comme du HTML.
import { el } from '/app/socle.js';

// Formats pris en charge (colonnes × lignes) : à reporter dans web/public/widgets-variantes.js au branchement du widget.
export const VARIANTES = Object.freeze({
  petit: { format: [2, 2], mesures: 1 },
  moyen: { format: [4, 2], mesures: 4 },
  grand: { format: [4, 4], mesures: 8 },
});
export const ETATS = Object.freeze(['ok', 'chargement', 'vide', 'echec', 'perime']);
const TEXTES_ETAT = Object.freeze({
  chargement: 'Chargement…', vide: 'Aucune donnée', echec: 'Indisponible', perime: 'Données anciennes',
});
export const AIDE = 'Résumé de l’app ${libelleDepuis(app)}. Ouvrir l’app pour le détail.';

const nombres = new Intl.NumberFormat('fr-FR');
let compteur = 0;

// Le pied n'affiche qu'une durée relative ; « Indisponible » est le seul texte quand aucun horodatage n'est exploitable.
export function ageRelatif(releve, maintenant = Date.now()) {
  if (!Number.isFinite(releve) || releve > maintenant) return 'Indisponible';
  const minutes = Math.floor((maintenant - releve) / 60_000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return minutes + ' min';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' h';
  return Math.floor(minutes / 1440) + ' j';
}

// Une valeur inconnue (null, absente, non numérique) se distingue d'un zéro mesuré.
export function valeurAffichee(valeur) {
  return typeof valeur === 'number' && Number.isFinite(valeur) ? nombres.format(valeur) : '—';
}

function mesure({ libelle, valeur, unite }) {
  const connue = typeof valeur === 'number' && Number.isFinite(valeur);
  return el('li', { classe: '${classe}-mesure' },
    el('b', { texte: String(libelle ?? '') }),
    el('span', { classe: '${classe}-valeur', ...(connue ? {} : { 'aria-label': 'inconnue' }) },
      valeurAffichee(valeur), unite ? el('small', { texte: ' ' + String(unite) }) : null));
}

// donnees : { etat, mesures: [{ libelle, valeur, unite }], releve (ms) }. Toute donnée est traitée comme non fiable.
export function rendreWidget${pascal(nom)}(donnees = {}, { variante = 'petit', maintenant = Date.now() } = {}) {
  const format = Object.hasOwn(VARIANTES, variante) ? variante : 'petit';
  const etat = ETATS.includes(donnees?.etat) ? donnees.etat : 'echec';
  const identifiant = '${classe}-aide-' + (++compteur);
  const mesures = Array.isArray(donnees?.mesures) ? donnees.mesures.filter((m) => m && typeof m === 'object').slice(0, VARIANTES[format].mesures) : [];
  const corps = etat === 'ok' || etat === 'perime'
    ? (mesures.length
      ? el('ul', { classe: '${classe}-mesures', title: AIDE }, mesures.map(mesure))
      : el('p', { classe: '${classe}-etat', role: 'status', texte: TEXTES_ETAT.vide }))
    : el('p', { classe: '${classe}-etat', role: 'status', texte: TEXTES_ETAT[etat] });
  return el('section', { classe: '${classe}', 'data-variante': format, 'data-etat': etat, 'aria-describedby': identifiant },
    el('header', {}, el('h3', { texte: '${titre}' })),
    corps,
    etat === 'perime' ? el('p', { classe: '${classe}-etat', texte: TEXTES_ETAT.perime }) : null,
    el('footer', {}, el('time', { texte: ageRelatif(donnees?.releve, maintenant) })),
    el('span', { id: identifiant, classe: '${classe}-aide', texte: AIDE }));
}

// Point d'entrée attendu par le registre : le cadre et la disposition appartiennent au socle.
export function monter(cadre, widget, emplacement) {
  cadre.replaceChildren(rendreWidget${pascal(nom)}(widget, { variante: emplacement?.variante }));
}
`;
}

function css({ app, nom }) {
  const c = 'widget-' + app + '-' + nom;
  return `
/* Widget ${nom} (app ${app}) : jetons du portail uniquement, thèmes clair et sombre hérités. Aucune couleur en dur.
   Titre 14 px, libellé en gras, valeur en graisse normale avec chiffres tabulaires, pied sur sa propre ligne. */
.${c} {
  display: grid; grid-template-rows: auto minmax(0, 1fr) auto; gap: var(--espace-2);
  padding: var(--espace-2) var(--espace-3); box-sizing: border-box; height: 100%;
  border-radius: var(--rayon-widget); background: var(--carte-opaque); color: var(--texte-principal);
}
.${c} h3 { margin: 0; font-size: var(--texte-widget); line-height: var(--ligne-widget); font-weight: 600; }
.${c}-mesures { list-style: none; margin: 0; padding: 0; display: grid; align-content: space-evenly; gap: var(--espace-1); }
.${c}-mesure { display: flex; justify-content: space-between; align-items: baseline; gap: var(--espace-2); min-width: 0; }
.${c}-mesure b { font-weight: 700; overflow-wrap: anywhere; }
.${c}-valeur { font-size: var(--valeur-widget); line-height: var(--ligne-valeur); font-weight: 400; font-variant-numeric: tabular-nums; white-space: nowrap; }
.${c}-valeur small { color: var(--texte-secondaire); font-size: var(--meta-widget); }
.${c}-etat { margin: 0; color: var(--texte-secondaire); align-self: center; }
.${c}[data-etat="echec"] .${c}-etat { color: var(--erreur); }
.${c}[data-etat="perime"] .${c}-etat { color: var(--attention); }
.${c} footer { color: var(--texte-secondaire); font-size: var(--meta-widget); line-height: var(--ligne-meta); }
/* Texte d'aide lu par les lecteurs d'écran, jamais affiché dans le pied (le pied n'ajoute ni commande ni infobulle). */
.${c}-aide { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.${c}[data-variante="petit"] .${c}-valeur { font-size: var(--texte-corps); }
.${c}[data-variante="grand"] { gap: var(--espace-3); }
/* Fin du widget ${nom} */
`;
}

function test({ app, nom }) {
  const classe = 'widget-' + app + '-' + nom;
  const fonction = 'rendreWidget' + pascal(nom);
  return `// Rendu du widget ${nom} (app ${app}) sans navigateur : un faux DOM minimal reçoit les nœuds créés par web/public/dom.js.
// Un test de rendu réel (Chromium, WebKit) reste à ajouter à la recette des widgets avant d'annoncer le widget terminé.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const lire = (fichier) => readFileSync(new URL(fichier, import.meta.url), 'utf8');
const moduleJs = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');

class Noeud {
  constructor(tag) { this.tag = tag; this.enfants = []; this.attributs = {}; this.className = ''; this._texte = ''; }
  setAttribute(cle, valeur) { this.attributs[cle] = valeur; }
  addEventListener() {}
  append(...enfants) { this.enfants.push(...enfants.map((e) => (typeof e === 'string' ? { tag: '#texte', texte: e, enfants: [], attributs: {} } : e))); }
  set textContent(valeur) { this._texte = String(valeur); }
  get texte() { return this._texte + this.enfants.map((e) => e.texte ?? '').join(''); }
  // Un rendu qui construirait du HTML avec des données doit échouer ici.
  set innerHTML(_) { throw new Error('innerHTML interdit'); }
  set outerHTML(_) { throw new Error('outerHTML interdit'); }
  insertAdjacentHTML() { throw new Error('insertAdjacentHTML interdit'); }
  trouver(critere) { return [this, ...this.enfants.flatMap((e) => e.trouver?.(critere) ?? [])].filter(critere); }
}

async function charger(t) {
  const precedent = globalThis.document;
  globalThis.document = { createElement: (tag) => new Noeud(tag), addEventListener() {} };
  t.after(() => { if (precedent) globalThis.document = precedent; else delete globalThis.document; });
  // La porte du socle est remplacée par web/public/dom.js, qui fournit el : le test reste sans navigateur ni connexion.
  const dom = new URL('../../../web/public/dom.js', import.meta.url).href;
  return import(moduleJs(lire('../portail/widgets/${nom}.js').replace('/app/socle.js', dom)));
}

const donnees = (surcharge = {}) => ({ etat: 'ok', releve: 1_800_000_000_000, mesures: [
  { libelle: 'Exemple A', valeur: 12.5, unite: 'unité' }, { libelle: 'Exemple B', valeur: 0, unite: 'unité' },
  { libelle: 'Exemple C', valeur: null }, { libelle: 'Exemple D', valeur: 4 }, { libelle: 'E', valeur: 5 },
  { libelle: 'F', valeur: 6 }, { libelle: 'G', valeur: 7 }, { libelle: 'H', valeur: 8 }, { libelle: 'I', valeur: 9 },
], ...surcharge });
const MAINTENANT = 1_800_000_300_000;

test('chaque variante et chaque état se rendent, avec le bon nombre de mesures', async (t) => {
  const { ${fonction}, VARIANTES, ETATS } = await charger(t);
  for (const [variante, { mesures }] of Object.entries(VARIANTES)) {
    for (const etat of ETATS) {
      const racine = ${fonction}(donnees({ etat }), { variante, maintenant: MAINTENANT });
      assert.equal(racine.attributs['data-variante'], variante);
      assert.equal(racine.attributs['data-etat'], etat);
      const lignes = racine.trouver((n) => n.className === '${classe}-mesure');
      assert.equal(lignes.length, etat === 'ok' || etat === 'perime' ? mesures : 0, variante + ' ' + etat);
    }
  }
  assert.equal(${fonction}(donnees(), { variante: 'inconnue' }).attributs['data-variante'], 'petit');
});

test('les états chargement, vide et échec ont un texte et un rôle status', async (t) => {
  const { ${fonction} } = await charger(t);
  for (const [etat, texte] of [['chargement', 'Chargement…'], ['vide', 'Aucune donnée'], ['echec', 'Indisponible']]) {
    const [message] = ${fonction}({ etat }).trouver((n) => n.attributs.role === 'status');
    assert.equal(message.texte, texte);
  }
  assert.equal(${fonction}({ etat: 'inconnu' }).attributs['data-etat'], 'echec', 'un état inconnu est traité comme un échec');
  assert.equal(${fonction}(undefined).attributs['data-etat'], 'echec');
});

test('une valeur inconnue se distingue d’un zéro mesuré', async (t) => {
  const { ${fonction}, valeurAffichee } = await charger(t);
  assert.equal(valeurAffichee(0), '0');
  for (const inconnue of [null, undefined, NaN, '12', Infinity]) assert.equal(valeurAffichee(inconnue), '—');
  const racine = ${fonction}(donnees(), { variante: 'grand', maintenant: MAINTENANT });
  const inconnues = racine.trouver((n) => n.attributs['aria-label'] === 'inconnue');
  assert.equal(inconnues.length, 1);
});

test('les données hostiles restent du texte : aucun nœud ni attribut ne les interprète', async (t) => {
  const { ${fonction} } = await charger(t);
  const hostile = '<img src=x onerror=alert(1)>';
  const racine = ${fonction}(donnees({ mesures: [{ libelle: hostile, valeur: 1, unite: hostile }] }), { variante: 'moyen' });
  assert.equal(racine.trouver((n) => n.tag === 'img').length, 0);
  assert.ok(racine.texte.includes(hostile), 'le texte est conservé tel quel');
  assert.equal(racine.trouver((n) => Object.values(n.attributs).some((v) => String(v).includes('onerror'))).length, 0);
});

test('le pied affiche une durée relative ou « Indisponible », sans commande ni infobulle', async (t) => {
  const { ${fonction}, ageRelatif } = await charger(t);
  assert.equal(ageRelatif(MAINTENANT - 5 * 60_000, MAINTENANT), '5 min');
  assert.equal(ageRelatif(MAINTENANT - 30_000, MAINTENANT), 'à l’instant');
  assert.equal(ageRelatif(MAINTENANT - 3 * 3_600_000, MAINTENANT), '3 h');
  assert.equal(ageRelatif(MAINTENANT - 2 * 86_400_000, MAINTENANT), '2 j');
  for (const absent of [undefined, null, NaN, MAINTENANT + 1]) assert.equal(ageRelatif(absent, MAINTENANT), 'Indisponible');
  const [pied] = ${fonction}(donnees({ releve: MAINTENANT - 5 * 60_000 }), { maintenant: MAINTENANT }).trouver((n) => n.tag === 'footer');
  assert.equal(pied.texte, '5 min');
  assert.equal(pied.trouver((n) => n.tag === 'button' || n.tag === 'a' || 'title' in n.attributs).length, 0);
});

test('l’aide est reliée au widget et affichée en infobulle sur les mesures', async (t) => {
  const { ${fonction}, AIDE } = await charger(t);
  const racine = ${fonction}(donnees());
  const [aide] = racine.trouver((n) => n.attributs.id === racine.attributs['aria-describedby']);
  assert.equal(aide.texte, AIDE);
  assert.equal(racine.trouver((n) => n.attributs.title === AIDE).length, 1);
});

test('le code et la feuille de style respectent les règles du portail', () => {
  assert.doesNotMatch(lire('../portail/widgets/${nom}.js'), /innerHTML|insertAdjacentHTML|outerHTML/);
  // Seul le bloc de ce widget est contrôlé : le reste de la feuille relève de test/contrat-modules.test.js.
  const [bloc] = lire('../portail/${app}.css').match(/\\/\\* Widget ${nom} [\\s\\S]*?\\/\\* Fin du widget ${nom} \\*\\//) ?? [];
  assert.ok(bloc, 'le style du widget est dans la feuille de l’app');
  assert.doesNotMatch(bloc, /#[0-9a-f]{3,8}\\b|rgba?\\(/i, 'jetons du portail, pas de couleur en dur');
});
`;
}

export function genererWidget(argv) {
  const { positionnels, options } = lireArguments(argv, { booleens: ['plan'], valeurs: ['racine'] });
  if (positionnels.length !== 2) throw new ErreurUsage(USAGE);
  const app = identifiantValide(positionnels[0], 'Identifiant d’app');
  const nom = identifiantValide(positionnels[1], 'Nom de widget');
  const racine = options.racine ?? RACINE_DEPOT;
  if (!existsSync(join(racine, 'modules', app, 'manifest.json'))) {
    throw new ErreurUsage('L’app « ' + app + ' » n’existe pas (modules/' + app + '/manifest.json absent). La créer d’abord : node outils/nouveau/app.mjs ' + app);
  }
  const manifesteChemin = join(racine, 'modules', app, 'manifest.json');
  const manifeste = JSON.parse(readFileSync(manifesteChemin, 'utf8'));
  if ((manifeste.widgets ?? []).length >= 12) throw new ErreurUsage('Limite de widgets du manifeste atteinte.');
  if ((manifeste.widgets ?? []).some((widget) => widget.id === nom || widget.alias?.includes(nom))) {
    throw new ErreurUsage('Refus d’écraser, rien n’a été écrit. Le type de widget « ' + nom + ' » est déjà déclaré.');
  }
  const dossier = 'modules/' + app + '/';
  const feuille = dossier + 'portail/' + app + '.css';
  const cible = join(racine, feuille);
  if (existsSync(cible) && readFileSync(cible, 'utf8').includes('.widget-' + app + '-' + nom + ' {')) {
    throw new ErreurUsage('Refus d’écraser, rien n’a été écrit. Style du widget déjà présent dans ' + feuille);
  }
  const chemins = ecrireFichiers(racine, {
    [dossier + 'portail/widgets/' + nom + '.js']: rendu({ app, nom }),
    [dossier + 'tests/widget-' + nom + '.test.js']: test({ app, nom }),
  }, { plan: options.plan });
  // Ajout en fin de feuille : le contenu existant n'est jamais réécrit.
  if (!options.plan) {
    appendFileSync(cible, css({ app, nom }));
    manifeste.widgets = [...(manifeste.widgets ?? []), { id: nom, nom: libelleDepuis(nom), formats: [[2, 2], [4, 2], [4, 4]] }];
    writeFileSync(manifesteChemin, JSON.stringify(manifeste, null, 2) + '\n');
  }
  chemins.push(feuille, dossier + 'manifest.json');
  return { chemins, plan: Boolean(options.plan), suite: [
    'Adapter les formats et les variantes dans la déclaration du widget du manifeste.',
    'Alimenter le widget par une source serveur (node outils/nouveau/source.mjs ' + app + ' <nom>), jamais par un appel direct de l’interface au service.',
    'Rejouer les recettes de widgets (npm run recettes:widgets) aux formats petit, moyen et grand, en clair et en sombre.',
  ] };
}

lancer(import.meta.url, genererWidget);
