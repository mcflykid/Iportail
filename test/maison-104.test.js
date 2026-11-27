import { chargerInterface } from './charger-interface.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerActivite } from '../server/prive/sources/activite.js';
import { identifiantMaison } from '../server/prive/sources/energie-maison.js';
import { creerJournalMaison } from '../server/prive/sources/activite-maison.js';
const { grouperEvenementsMaison } = await chargerInterface('maison', 'maison-activite.js');
import { capacitesAiDot } from '../server/prive/sources/aidot-capacites.js';
import { installerAppuiLong } from '../web/public/maison-lampe.js';

test('les capacités de lampe sont définies par les attributs natifs AiDot', () => {
  assert.deepEqual(capacitesAiDot({ product: { dimmable: true, rgb: true, tunable: true } }).capacites,
    { luminosite: true, blanc: true, couleur: true });
  assert.deepEqual(capacitesAiDot({}, { OnOff: 0 }).capacites,
    { luminosite: false, blanc: false, couleur: false });
  assert.deepEqual(capacitesAiDot({}, { Dimming: 0, RGBW: 0, CCT: 2200 }).capacites,
    { luminosite: true, blanc: true, couleur: true });
});

test('journal Maison : transitions réelles, ordre, rétention et projection sans identifiants', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const journal = creerJournalMaison(db);
    const date = Date.UTC(2026, 10, 24);
    const lampe = { id: 'light.identifiant-interne', nom: 'Lampadaire', etat: 'off' };
    journal.lampes([lampe], date - 60_000);
    assert.deepEqual(journal.lire(date), []);
    journal.lampes([{ ...lampe, etat: 'on' }], date);
    journal.lampes([lampe], date - 1000);
    journal.lampes([{ ...lampe, etat: 'on' }], date + 1);
    assert.deepEqual(journal.lire(date + 1), [
      { quand: new Date(date).toISOString(), categorie: 'lumieres', texte: 'Lampadaire : allumage' },
    ]);
    for (let i = 1; i <= 505; i++) journal.camera('Chambre', date + i);
    assert.equal(journal.lire(date + 505).length, 500);
    assert.equal(journal.lire(date + 505)[0].texte, 'Caméra Chambre : direct ouvert');
    assert.deepEqual(journal.lire(date + 505 + 15 * 86_400_000), []);
    assert.equal(db.prepare('SELECT count(*) AS total FROM maison_evenements').get().total, 0);
  } finally { db.close(); }
});

test('le regroupement utilise minuit à Paris et le filtre de catégorie', () => {
  const maintenant = Date.parse('2026-11-24T00:30:00Z');
  const evenements = [
    { quand: '2026-11-22T21:00:00Z', categorie: 'lumieres' },
    { quand: '2026-11-23T22:59:00Z', categorie: 'cameras' },
    { quand: '2026-11-23T23:00:00Z', categorie: 'lumieres' },
  ];
  assert.deepEqual(grouperEvenementsMaison(evenements, 'tout', maintenant).map((g) => g.titre),
    ['Aujourd’hui', 'Hier', 'dimanche 22 novembre']);
  assert.deepEqual(grouperEvenementsMaison(evenements, 'cameras', maintenant).map((g) => g.titre), ['Hier']);
});

test('appui long simulé, annulation lors du déplacement et suppression du clic court', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const bouton = new EventTarget();
  bouton.isConnected = true;
  bouton.setAttribute = () => {};
  let ouvertures = 0;
  installerAppuiLong(bouton, () => ouvertures++);
  const envoyer = (type, attrs) => {
    const e = Object.assign(new Event(type, { cancelable: true }), attrs);
    bouton.dispatchEvent(e);
    return e;
  };
  const point = { pointerId: 1, isPrimary: true, button: 0, clientX: 20, clientY: 20 };
  envoyer('pointerdown', point);
  t.mock.timers.tick(550);
  envoyer('pointerup', point);
  assert.equal(ouvertures, 1);
  assert.equal(envoyer('click', { detail: 1 }).defaultPrevented, true);
  envoyer('pointerdown', point);
  envoyer('pointermove', { ...point, clientX: 55 });
  t.mock.timers.tick(550);
  assert.equal(ouvertures, 1);
  envoyer('keydown', { key: 'Enter' });
  t.mock.timers.tick(550);
  envoyer('keyup', { key: 'Enter' });
  assert.equal(ouvertures, 2);
  envoyer('contextmenu', { button: 2 });
  assert.equal(ouvertures, 3);
});

test('la collecte reprend le dernier état d’allumage et n’invente pas sa date de changement', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-104-activite-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, 'maison'));
  const date = Date.UTC(2026, 10, 24);
  const id = 'aidot:lampe-recette';
  await writeFile(join(dossier, 'maison', 'allumage.json'), JSON.stringify({ version: 1, lampes: {
    [identifiantMaison(id)]: { id: identifiantMaison(id), dernier: { t: date - 5000, etat: 'off' } },
  } }));
  const activite = creerActivite({ env: {}, fichierSupervision: join(dossier, 'supervision.sqlite'), horloge: () => date });
  try {
    const lireSource = async () => null;
    lireSource.lireTableaux = async () => ({ lampes: [{ id, nom: 'Lampadaire', etat: 'on' }], dateLampes: date });
    await activite.relever(lireSource, date);
    assert.deepEqual(activite.lireMaison(), [
      { quand: new Date(date).toISOString(), categorie: 'lumieres', texte: 'Lampadaire : allumage' },
    ]);
  } finally { activite.fermer(); }
});
