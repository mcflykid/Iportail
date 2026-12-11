import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { projectionPublique, valider } from '../server/disposition.js';
import { COLONNES_ACCUEIL, LIGNES_ACCUEIL } from '../web/public/accueil-modele.js';
import { classerApps, suggestions } from '../web/public/bibliotheque.js';

const defaut = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const capaciteAccueil = COLONNES_ACCUEIL * LIGNES_ACCUEIL;

test('bibliothèque : recherche, ordre alphabétique et ordre d’ajout validé', () => {
  const apps = { z: { label: 'Zulu', ajoutee: 1 }, e: { label: 'Écran', ajoutee: 2 }, a: { label: 'Alpha' } };
  assert.deepEqual(classerApps(apps).toutes.map(([id]) => id), ['a', 'e', 'z']);
  assert.deepEqual(classerApps(apps).recentes.map(([id]) => id), ['e', 'z']);
  assert.deepEqual(classerApps(apps, 'ecran').toutes.map(([id]) => id), ['e']);
  const d = defaut();
  d.apps.plex.ajoutee = -1;
  assert.equal(valider(d).ok, false);
});

test('bibliothèque publique : app autorisée sans emplacement, app privée et app non publiée', () => {
  const d = defaut(), modele = d.apps.plex;
  d.apps.libre = { ...modele, ajoutee: 8, bibliothequePublique: true };
  d.apps.interne = { ...modele, bibliothequePublique: true };
  d.apps.anonyme = { ...modele };
  d.pages.push({ prive: true, elements: [{ type: 'app', id: 'interne', col: 0, lig: 0, w: 1, h: 1 }] });
  const v = valider(d);
  assert.equal(v.ok, true);
  const publique = projectionPublique(v.disposition);
  assert.equal(publique.apps.libre.ajoutee, 8);
  assert.equal(publique.apps.interne, undefined);
  assert.equal(publique.apps.anonyme, undefined);
});

import { resultatsRecherche } from '../web/public/recherche.js';

test('recherche rapide : ni page ni widget privé sans session et commutateur actifs', () => {
  const d = { pages: [{ elements: [] }, { prive: true, elements: [{ type: 'widget', id: 'secret' }] }],
    dock: [], apps: {}, widgets: { secret: { label: 'État du serveur' } } };
  for (const options of [{}, { session: true }, { privees: true }]) {
    assert.deepEqual(resultatsRecherche(d, 'etat', options), []);
    assert.deepEqual(resultatsRecherche(d, 'page 2', options), []);
  }
  const prive = { session: true, privees: true };
  assert.equal(resultatsRecherche(d, 'etat', prive)[0].type, 'Widget');
  assert.equal(resultatsRecherche(d, 'page 2', prive)[0].page, 1);
});

import { renommerDossier, sortirAppDuDossier, ajouterAppAuDossier } from '../web/public/dossiers.js';

test('dossier : renommer, refuser une case prise, retirer le dernier membre et toutes les références au dossier vide', () => {
  const d = { dossiers: { a: { label: 'Ancien', enfants: ['plex'] } }, pages: [
    { elements: [{ type: 'dossier', id: 'a', col: 0, lig: 0, w: 1, h: 1 }] },
    { elements: [{ type: 'dossier', id: 'a', col: 1, lig: 0, w: 1, h: 1 }] },
  ] };
  assert.equal(renommerDossier(d, 'a', '  '), false);
  assert.equal(renommerDossier(d, 'a', ' Nouveau '), true);
  assert.equal(d.dossiers.a.label, 'Nouveau');
  assert.equal(sortirAppDuDossier(d, 'a', 'plex', 0, { col: 0, lig: 0 }), false);
  assert.equal(sortirAppDuDossier(d, 'a', 'plex', 0, { col: 1, lig: 0 }), true);
  assert.deepEqual(d.dossiers, {});
  assert.deepEqual(d.pages[0].elements, [{ type: 'app', id: 'plex', col: 1, lig: 0, w: 1, h: 1 }]);
  assert.equal(d.pages[1].elements.length, 0);
});

test('apparence des icônes : valeurs autorisées et saturation bornée', () => {
  const d = defaut();
  d.reglages.icones = { style: 'teinte', teinte: '#ab2060', saturation: 40, luminosite: 35, grandes: true, pastilles: true, pastillesBibliotheque: true };
  assert.deepEqual(valider(d).disposition.reglages.icones, d.reglages.icones);
  // Pastilles d'état désactivables (comme sur iOS) ; activées par défaut.
  d.reglages.icones.pastilles = false;
  assert.equal(valider(d).disposition.reglages.icones.pastilles, false);
  d.reglages.icones.pastilles = 'non';
  assert.equal(valider(d).ok, false);
  d.reglages.icones.pastilles = true;
  d.reglages.icones.saturation = 101;
  assert.equal(valider(d).ok, false);
  d.reglages.icones.saturation = 0;
  d.reglages.icones.luminosite = 101;
  assert.equal(valider(d).ok, false, 'luminosité bornée à 0-100');
  delete d.reglages.icones.luminosite;
  assert.equal(valider(d).disposition.reglages.icones.luminosite, 50, 'luminosité par défaut');
  d.reglages.icones.style = 'inconnu';
  assert.equal(valider(d).ok, false);
});

test('accessibilité : la taille du texte accepte les bornes 85 % et 140 %', () => {
  const d = defaut();
  for (const taille of [85, 140]) {
    d.reglages.accessibilite = { tailleTexte: taille, transparenceReduite: true, contraste: true };
    const { disposition } = valider(d);
    assert.equal(disposition.reglages.accessibilite.tailleTexte, taille);
    assert.equal(projectionPublique(disposition).reglages.accessibilite.transparenceReduite, true);
  }
  d.reglages.accessibilite.tailleTexte = 141;
  assert.equal(valider(d).ok, false);
});

import { sombreMaintenant } from '../web/public/heure-apparence.js';

test('apparence automatique : horaires de Paris traversant minuit et lever du soleil', () => {
  const heures = { mode: 'horaires', debut: '21:00', fin: '06:00' };
  assert.equal(sombreMaintenant('automatique', heures, null, false, new Date('2026-06-21T19:00:00Z')), true);
  assert.equal(sombreMaintenant('automatique', heures, null, true, new Date('2026-06-21T04:00:00Z')), false);
  const position = { lat: 48.85, lon: 2.35 }, soleil = { mode: 'soleil' };
  assert.equal(sombreMaintenant('automatique', soleil, position, false, new Date('2026-06-21T00:00:00Z')), true);
  assert.equal(sombreMaintenant('automatique', soleil, position, true, new Date('2026-06-21T12:00:00Z')), false);
  assert.equal(sombreMaintenant('automatique', soleil, null, true), true);
  const d = defaut();
  d.reglages.apparenceAuto = { ...heures, fin: heures.debut };
  assert.equal(valider(d).ok, false);
});

test('fond : le flou est conservé dans la projection et limité à 24 px', () => {
  const d = defaut();
  d.reglages.flouFond = 24;
  assert.equal(projectionPublique(valider(d).disposition).reglages.flouFond, 24);
  d.reglages.flouFond = 25;
  assert.equal(valider(d).ok, false);
});

import { reinitialiserAccueil } from '../web/public/reinitialiser.js';

test('réinitialiser : dossier et pile publics retirés, apps rangées, état privé et sécurité conservés', () => {
  const d = {
    apps: { a: { label: 'Alpha' }, b: { label: 'Bêta' }, c: { label: 'Cachée' }, z: { label: 'Zulu', bibliothequePublique: true } },
    dossiers: { groupe: { enfants: ['b', 'a'] }, interne: { enfants: ['c'] } },
    piles: { accueil: { widgets: ['x', 'y'] }, prive: { widgets: ['u', 'v'] } },
    widgets: { x: { config: {} }, y: { config: {} }, u: { config: { app: 'c' } }, v: { config: {} } },
    dock: [], reglages: { notifications: { connexion: true } },
    pages: [{ elements: [{ type: 'dossier', id: 'groupe', col: 0, lig: 0, w: 1, h: 1 }, { type: 'pile', id: 'accueil', col: 2, lig: 0, w: 4, h: 2 }] },
      { prive: true, elements: [{ type: 'dossier', id: 'interne' }, { type: 'pile', id: 'prive' }] }],
  };
  const resultat = reinitialiserAccueil(d);
  assert.deepEqual(resultat.pages[0].elements.map((it) => it.id), ['a', 'b', 'z']);
  assert.deepEqual(Object.keys(resultat.dossiers), ['interne']);
  assert.deepEqual(Object.keys(resultat.piles), ['prive']);
  assert.deepEqual(resultat.pages[1], d.pages[1]);
  assert.deepEqual(resultat.reglages, d.reglages);
  assert.equal(d.pages[0].elements[0].type, 'dossier');
});

import { effetPage } from '../web/public/defilement.js';

test('défilement : origine neutre, interpolation symétrique et échelle minimale de 92 %', () => {
  assert.deepEqual(effetPage(2, 2), { echelle: 1, opacite: 1, flou: 0 });
  assert.deepEqual(effetPage(2.5, 2), effetPage(2.5, 3));
  assert.equal(effetPage(1, 2).echelle, .92);
  assert.equal(effetPage(0, 3).echelle, .92);
});

import { animeOuverture } from '../web/public/ouverture-app.js';

test('ouverture zoom : clic simple uniquement, avec chemin natif si mouvement réduit ou modification', () => {
  const simple = { button: 0 };
  assert.equal(animeOuverture(simple, {}), true);
  assert.equal(animeOuverture(simple, { reduire: true }), false);
  assert.equal(animeOuverture(simple, { edition: true }), false);
  for (const touche of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey', 'defaultPrevented']) {
    assert.equal(animeOuverture({ ...simple, [touche]: true }, {}), false);
  }
});

test('verre : intensité publique de 0 à 100, réglage indépendant du fond', () => {
  const d = defaut();
  d.reglages.intensiteVerre = 0;
  d.reglages.flouFond = 12;
  const valeurs = projectionPublique(valider(d).disposition).reglages;
  assert.deepEqual([valeurs.intensiteVerre, valeurs.flouFond], [0, 12]);
  d.reglages.intensiteVerre = 101;
  assert.equal(valider(d).ok, false);
});

test('suggestions : les 4 apps les plus ouvertes, jamais une app jamais ouverte', () => {
  const toutes = ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => [k, { label: k, href: 'https://' + k + '.test/' }]);
  const usage = { 'https://c.test/': 9, 'https://a.test/': 5, 'https://e.test/': 5, 'https://f.test/': 1, 'https://b.test/': 2, 'https://inconnu.test/': 99 };
  assert.deepEqual(suggestions(toutes, usage).map(([k]) => k), ['c', 'a', 'e', 'b']);
  assert.deepEqual(suggestions(toutes, {}), []);
});

test('déposer une app sur une autre crée un dossier à la case cible et libère la source', () => {
  const a = { type: 'app', id: 'a', col: 0, lig: 0, w: 1, h: 1 };
  const b = { ...a, id: 'b', col: 1 };
  const d = { apps: { a: { label: 'Atlas' }, b: { label: 'Cartes' } },
    dossiers: {}, dock: [], pages: [{ elements: [a, b] }] };
  assert.equal(ajouterAppAuDossier(d, { page: 0, id: 'a' }, b, 'dossier'), 'dossier');
  assert.deepEqual(d.pages[0].elements, [{ ...b, type: 'dossier', id: 'dossier' }]);
  assert.deepEqual(d.dossiers.dossier, { label: 'Cartes et Atlas', enfants: ['b', 'a'] });
  assert.equal(renommerDossier(d, 'dossier', 'Référence'), true);
  assert.equal(d.dossiers.dossier.label, 'Référence');
});

test('réinitialiser : la dernière case termine la page, la suivante ouvre une page', () => {
  const apps = Object.fromEntries(Array.from({ length: capaciteAccueil + 1 }, (_, i) =>
    ['test-' + i, { label: 'App fictive ' + String(i).padStart(String(capaciteAccueil).length, '0'), bibliothequePublique: true }]));
  const d = { apps, dossiers: {}, piles: {}, widgets: {}, dock: [], pages: [{ id: 'accueil', elements: [] }] };
  const resultat = reinitialiserAccueil(d);
  assert.equal(resultat.pages.length, 2);
  assert.equal(resultat.pages[0].elements.length, capaciteAccueil);
  assert.deepEqual(resultat.pages[0].elements.at(-1),
    { type: 'app', id: 'test-' + (capaciteAccueil - 1), col: COLONNES_ACCUEIL - 1, lig: LIGNES_ACCUEIL - 1, w: 1, h: 1 });
  assert.deepEqual(resultat.pages[1].elements, [{ type: 'app', id: 'test-' + capaciteAccueil, col: 0, lig: 0, w: 1, h: 1 }]);
  assert.deepEqual(d.pages[0].elements, []);
});

test('réinitialiser : les cases libres des pages publiques suffisent au plafond de 50 pages', () => {
  const apps = Object.fromEntries(['c', 'a', 'b'].map(id =>
    [id, { label: id.toUpperCase(), href: `https://${id}.test/`, icone: '/assets/icons/plex.svg', bibliothequePublique: true }]));
  const pages = Array.from({ length: 50 }, (_, i) => ({ id: 'page-' + i,
    elements: [{ type: 'widget', id: 'lecture', col: COLONNES_ACCUEIL - 3, lig: LIGNES_ACCUEIL - 1, w: 1, h: 1 }],
    ...(i === 48 ? { prive: true } : {}) }));
  const d = { apps, dossiers: {}, piles: {}, widgets: { lecture: { type: 'lecture', label: 'Lecture fictive', config: {} } },
    dock: [], pages };
  const validation = valider(d);
  assert.equal(validation.ok, true, validation.erreurs?.join(' '));
  const resultat = reinitialiserAccueil(d);
  assert.ok(resultat);
  assert.equal(resultat.pages.length, 50);
  assert.deepEqual(resultat.pages[48], pages[48]);
  assert.deepEqual(resultat.pages[49].elements[0], pages[49].elements[0]);
  const appsDansOrdreVisible = resultat.pages.flatMap(p => p.elements.filter(it => it.type === 'app')
    .sort((a, b) => a.lig - b.lig || a.col - b.col).map(it => it.id));
  assert.deepEqual(appsDansOrdreVisible, ['a', 'b', 'c']);
  assert.equal(valider(resultat).ok, true);

  pages[49].elements = Array.from({ length: capaciteAccueil }, (_, i) =>
    ({ type: 'widget', id: 'lecture', col: i % COLONNES_ACCUEIL, lig: Math.floor(i / COLONNES_ACCUEIL), w: 1, h: 1 }));
  const avecDernierePagePleine = reinitialiserAccueil(d);
  assert.equal(avecDernierePagePleine.pages.length, 50);
  assert.deepEqual(avecDernierePagePleine.pages[49], pages[49]);
  assert.deepEqual(avecDernierePagePleine.pages[48], pages[48]);
  assert.deepEqual(avecDernierePagePleine.pages[47].elements.slice(1).map(({ id, col, lig }) => [id, col, lig]),
    [['a', 0, 0], ['b', 1, 0], ['c', 2, 0]]);
  assert.equal(valider(avecDernierePagePleine).ok, true);
});
