// Écran verrouillé (étape 3a) : fonctions pures. Données fictives uniquement.
import assert from 'node:assert/strict';
import test from 'node:test';
import { lireWidgetsVerrou, memoriserWidgetsVerrou, lireVerrou, memoriserVerrou, prochaineSortie, resumeMeteoVerrou } from '../web/public/ecran-verrouille.js';

test('la météo publique se résume en température, ciel et minimum / maximum', () => {
  const degres = (v) => v;   // unités métriques
  assert.deepEqual(resumeMeteoVerrou({ ville: 'Ville fictive', temperature: 9.4, code: 3, jour: true, min: 4, max: 11 }, degres),
    { temperature: '9°', ciel: 'Couvert', minMax: '4° / 11°' });
  assert.deepEqual(resumeMeteoVerrou({ temperature: -0.4, code: 0 }, degres), { temperature: '0°', ciel: 'Dégagé', minMax: '' });
  // Conversion confiée à la région (impérial) ; données absentes ou étrangères : rien.
  assert.equal(resumeMeteoVerrou({ temperature: 10, code: 61 }, (v) => v * 9 / 5 + 32).temperature, '50°');
  assert.equal(resumeMeteoVerrou(null, degres), null);
  assert.equal(resumeMeteoVerrou({ temperature: 'chaud', code: 3 }, degres), null);
});

test('le calendrier public donne la prochaine sortie, jamais la démonstration', () => {
  const d = { demo: false, elements: [
    { date: '2026-12-01', heure: '20:00', titre: 'Passée', type: 'x' },
    { date: '2026-12-03', heure: '10:00', titre: 'Brocante fictive', type: 'x' },
    { date: '2026-12-09', titre: 'Plus tard', type: 'x' }] };
  assert.deepEqual(prochaineSortie(d, '2026-12-02'), { quand: 'Demain', heure: '10:00', titre: 'Brocante fictive' });
  assert.deepEqual(prochaineSortie(d, '2026-12-03'), { quand: 'Aujourd’hui', heure: '10:00', titre: 'Brocante fictive' });
  assert.deepEqual(prochaineSortie(d, '2026-12-04'), { quand: '9 déc.', heure: '', titre: 'Plus tard' });
  assert.equal(prochaineSortie(d, '2026-12-10'), null);
  assert.equal(prochaineSortie({ ...d, demo: true }, '2026-12-02'), null);
  assert.equal(prochaineSortie({ elements: [{ date: 'pas-une-date', titre: 'x' }] }, '2026-12-02'), null);
});

test('le verrou est mémorisé pour l’onglet : un rechargement ne déverrouille pas', () => {
  const stock = new Map();
  const memoire = { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, String(v)), removeItem: (k) => stock.delete(k) };
  assert.equal(lireVerrou(memoire), false);
  memoriserVerrou(memoire, true);
  assert.equal(lireVerrou(memoire), true);
  memoriserVerrou(memoire, false);
  assert.equal(lireVerrou(memoire), false);
  // Stockage indisponible (navigation privée stricte) : pas d'erreur, pas de verrou fantôme.
  const casse = { getItem() { throw new Error('refus'); }, setItem() { throw new Error('refus'); }, removeItem() { throw new Error('refus'); } };
  assert.equal(lireVerrou(casse), false);
  assert.doesNotThrow(() => memoriserVerrou(casse, true));
});

test('les cinq emplacements restent propres au navigateur et limités aux widgets publics', () => {
  let valeur;
  const memoire = { getItem: () => valeur, setItem: (_, v) => { valeur = v; } };
  const defaut = ['meteo', 'meteo', 'calendrier', '', ''];
  assert.deepEqual(lireWidgetsVerrou(memoire), defaut);
  valeur = '{';
  assert.deepEqual(lireWidgetsVerrou(memoire), defaut);
  assert.deepEqual(memoriserWidgetsVerrou(memoire, ['horloge', 'actualites', 'maison', '', 'calendrier', 'meteo']),
    ['horloge', 'actualites', '', '', 'calendrier']);
  assert.deepEqual(lireWidgetsVerrou(memoire), ['horloge', 'actualites', '', '', 'calendrier']);
  memoriserWidgetsVerrou(memoire, ['', '', '', '', '']);
  assert.deepEqual(lireWidgetsVerrou(memoire), ['', '', '', '', '']);
  assert.deepEqual(lireWidgetsVerrou({ getItem() { throw new Error('refus'); } }), defaut);
});
