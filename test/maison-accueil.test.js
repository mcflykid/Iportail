// Résumés de l’onglet Accueil de Maison (#527) : états écrits, chargement, échec et vide.
import test from 'node:test';
import assert from 'node:assert/strict';
import { derniersEvenements, piecesAccueil, resumeAccueil, serieAccueil } from '../modules/maison/portail/maison-accueil-modele.js';

// 1er décembre 2026, 19 h à Paris.
const MAINTENANT = Date.parse('2026-12-01T18:00:00Z');
const parVue = (resume) => Object.fromEntries(resume.map((c) => [c.vue, c]));

test('le bandeau garde ses cinq capsules dans l’ordre des onglets', () => {
  assert.deepEqual(resumeAccueil({ maintenant: MAINTENANT }).map((c) => c.vue),
    ['Lumières', 'Énergie', 'Caméras', 'Activité', 'Appareils']);
});

test('chaque capsule annonce le chargement puis l’échec, avec une alerte', () => {
  for (const capsule of resumeAccueil({ maintenant: MAINTENANT })) {
    assert.equal(capsule.etat, 'Chargement…', capsule.vue);
    assert.equal(capsule.alerte, false, capsule.vue);
  }
  const echec = parVue(resumeAccueil({ lampes: null, enedis: null, cameras: null, evenements: null, appareils: null, maintenant: MAINTENANT }));
  assert.equal(echec['Lumières'].etat, 'Indisponibles');
  assert.equal(echec['Énergie'].etat, 'Relevé indisponible');
  assert.equal(echec['Caméras'].etat, 'Indisponibles');
  assert.equal(echec['Activité'].etat, 'Indisponible');
  assert.equal(echec['Appareils'].etat, 'Indisponibles');
  for (const capsule of Object.values(echec)) assert.equal(capsule.alerte, true, capsule.vue);
});

test('les lumières se comptent, et une lampe injoignable lève l’alerte', () => {
  const lampes = [{ etat: 'on' }, { etat: 'on' }, { etat: 'off' }, { etat: 'indisponible' }];
  const l = parVue(resumeAccueil({ lampes, maintenant: MAINTENANT }))['Lumières'];
  assert.equal(l.etat, '2 allumées sur 4');
  assert.equal(l.alerte, true);
  assert.equal(l.detail, '1 injoignable');
  assert.equal(parVue(resumeAccueil({ lampes: [{ etat: 'on' }, { etat: 'off' }] }))['Lumières'].etat, '1 allumée sur 2');
  assert.equal(parVue(resumeAccueil({ lampes: [{ etat: 'off' }] }))['Lumières'].etat, 'Toutes éteintes');
  assert.equal(parVue(resumeAccueil({ lampes: [] }))['Lumières'].etat, 'Aucune lumière');
});

test('des lumières injoignables empêchent de confirmer que tout est éteint', () => {
  for (const [etats, attendu] of [
    [['indisponible'], '1 injoignable'],
    [['off', 'indisponible', 'indisponible'], '2 injoignables'],
  ]) {
    const lampes = etats.map((etat) => ({ etat }));
    const lumiere = parVue(resumeAccueil({ lampes, maintenant: MAINTENANT }))['Lumières'];
    assert.equal(lumiere.etat, attendu);
    assert.equal(lumiere.alerte, true);
  }
});

test('l’énergie montre le dernier relevé Linky avec sa date', () => {
  const jours = [{ date: '2026-11-29', wh: 12_400 }, { date: '2026-11-30', wh: 13_135 }];
  assert.equal(parVue(resumeAccueil({ enedis: { jours }, maintenant: MAINTENANT }))['Énergie'].etat, 'Hier · 13,1 kWh');
  assert.equal(parVue(resumeAccueil({ enedis: { jours: jours.slice(0, 1) }, maintenant: MAINTENANT }))['Énergie'].etat, '29 nov. · 12,4 kWh');
  assert.equal(parVue(resumeAccueil({ enedis: { jours, demo: true }, maintenant: MAINTENANT }))['Énergie'].etat, 'Démo · Hier · 13,1 kWh');
  const alerte = parVue(resumeAccueil({ enedis: { jours, alerte: 'indisponible' }, maintenant: MAINTENANT }))['Énergie'];
  assert.equal(alerte.etat, 'Relevé indisponible');
  assert.equal(alerte.alerte, true);
  assert.equal(parVue(resumeAccueil({ enedis: { jours: [] }, maintenant: MAINTENANT }))['Énergie'].etat, 'Aucun relevé');
});

test('caméras, activité du jour et appareils ont un état écrit', () => {
  const evenements = [
    { categorie: 'lumieres', texte: 'Salon allumé', quand: '2026-12-01T17:58:00Z' },
    { categorie: 'cameras', texte: 'Entrée : mouvement', quand: '2026-12-01T06:10:00Z' },
    { categorie: 'appareils', texte: 'Apple TV en veille', quand: '2026-11-30T21:35:00Z' },
    { categorie: 'lumieres', texte: 'Date illisible', quand: 'demain' },
  ];
  const r = parVue(resumeAccueil({ cameras: ['entree', 'jardin', 'garage'], evenements,
    appareils: [{ id: 'appletv', etat: 'allumee' }, { id: 'freebox-player', etat: 'veille' }], maintenant: MAINTENANT }));
  assert.equal(r['Caméras'].etat, '3 caméras');
  assert.equal(r['Activité'].etat, '2 aujourd’hui');
  assert.equal(r['Appareils'].etat, '1 allumé sur 2');
  const vides = parVue(resumeAccueil({ cameras: [], evenements: [], appareils: [{ etat: 'veille' }], maintenant: MAINTENANT }));
  assert.equal(vides['Caméras'].etat, 'Aucune caméra');
  assert.equal(vides['Activité'].etat, 'Rien aujourd’hui');
  assert.equal(vides['Appareils'].etat, 'En veille');
  assert.equal(parVue(resumeAccueil({ cameras: ['entree'] }))['Caméras'].etat, '1 caméra');
  const inconnu = parVue(resumeAccueil({ appareils: [{ etat: 'inconnu' }] }))['Appareils'];
  assert.equal(inconnu.etat, 'État inconnu');
  assert.equal(inconnu.alerte, true);
  assert.equal(parVue(resumeAccueil({ appareils: [] }))['Appareils'].etat, 'Aucun appareil');
});

test('les pièces se résument sans perdre les lampes injoignables', () => {
  const pieces = piecesAccueil([
    { nom: 'Salon', lampes: [{ etat: 'on' }, { etat: 'on' }, { etat: 'off' }] },
    { nom: 'Bureau', lampes: [{ etat: 'indisponible' }] },
    { nom: 'Chambre', lampes: [{ etat: 'off' }, { etat: 'indisponible' }] },
  ]);
  assert.deepEqual(pieces.map(({ nom, etat, alerte, allumees }) => [nom, etat, alerte, allumees]), [
    ['Salon', '2 allumées sur 3', false, 2],
    ['Bureau', 'Injoignable', true, 0],
    ['Chambre', 'Éteinte · 1 injoignable', true, 0],
  ]);
});

test('les trois derniers événements valides viennent en premier', () => {
  const evenements = ['2026-12-01T08:00:00Z', 'invalide', '2026-12-01T17:00:00Z', '2026-11-30T10:00:00Z', '2026-12-01T12:00:00Z']
    .map((quand, i) => ({ categorie: 'lumieres', texte: 'É' + i, quand, qualite: 'mesure' }));
  const derniers = derniersEvenements(evenements);
  assert.deepEqual(derniers.map((e) => e.texte), ['É2', 'É4', 'É0']);
  assert.equal(derniers[0].heure, '18:00');
  assert.deepEqual(derniersEvenements(null), []);
});

test('la série des sept derniers jours conserve les relevés absents', () => {
  const jours = [{ date: '2026-11-24', wh: 9000 }, { date: '2026-11-26', wh: 12_000 }, { date: '2026-11-30', wh: 13_135 }];
  const serie = serieAccueil({ jours }, MAINTENANT);
  assert.equal(serie.length, 7);
  assert.deepEqual(serie.map((j) => j.date), ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30']);
  assert.deepEqual(serie.map((j) => j.wh), [9000, null, 12_000, null, null, null, 13_135]);
  assert.equal(serie[0].jour, 'mar.');
  assert.deepEqual(serieAccueil(null, MAINTENANT), []);
  assert.deepEqual(serieAccueil({ jours: [], alerte: 'indisponible' }, MAINTENANT), []);
});
