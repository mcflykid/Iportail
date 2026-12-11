import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { APPRENTISSAGE, avancer, creerStockageAnomalies, lireAnomalies, MAX_EPISODES, MAX_SERIES, presenterAnomalies } from '../server/supervision/anomalies.js';

import { creerSupervision } from '../server/supervision/index.js';

const PAS = 5 * 60_000;
const JOUR = 86_400_000;
const DEBUT = Date.parse('2026-01-05T00:00:00Z');

function base() {
  const db = new DatabaseSync(':memory:');
  return { db, observer: creerStockageAnomalies(db) };
}

// Huit jours calmes : chaque heure de la journée a de quoi connaître son habitude.
function apprendre(observer, mesures, jours = 8) {
  let date = DEBUT;
  for (; date < DEBUT + jours * JOUR; date += PAS) observer(date, mesures);
  return date;
}

test('rien n’est signalé pendant l’apprentissage', () => {
  const { db, observer } = base();
  let date = apprendre(observer, { cpu: 10 }, 2);
  for (let i = 0; i < 6; i++, date += PAS) observer(date, { cpu: 99 });
  assert.deepEqual(lireAnomalies(db, date).episodes, []);
  assert.equal(lireAnomalies(db, date).appris, false);
});

test('un pic durable est signalé au troisième relevé, avec sa plage habituelle', () => {
  const { db, observer } = base();
  let date = apprendre(observer, { cpu: 10, t_sda: 38 });
  const debut = date;
  for (let i = 0; i < 2; i++, date += PAS) observer(date, { cpu: 80, t_sda: 38 });
  assert.deepEqual(lireAnomalies(db, date).episodes, []);
  observer(date, { cpu: 90, t_sda: 38 });
  const [episode, ...reste] = lireAnomalies(db, date).episodes;
  assert.equal(reste.length, 0);
  assert.equal(episode.nom, 'cpu');
  assert.equal(episode.debut, debut);
  assert.equal(episode.pic, 90);
  assert.equal(episode.enCours, true);
  assert.deepEqual(episode.habituel, { bas: 10, haut: 10 });
});

test('un changement qui dure plus d’une journée finit par devenir l’habitude', () => {
  const { db, observer } = base();
  let date = apprendre(observer, { memoire: 20 });
  for (let i = 0; i < 12 * 24 * 20; i++, date += PAS) observer(date, { memoire: 70 });
  observer(date, { memoire: 70 });
  assert.equal(lireAnomalies(db, date).episodes.some((e) => e.enCours), false);
});

test('un écart sous le plancher de l’unité n’est pas signalé', () => {
  const { db, observer } = base();
  let date = apprendre(observer, { cpu: 10, t_sda: 38 });
  for (let i = 0; i < 5; i++, date += PAS) observer(date, { cpu: 29, t_sda: 42 });
  assert.deepEqual(lireAnomalies(db, date).episodes, []);
});

test('une mesure absente n’est pas un zéro et le trou rompt la suite', () => {
  const { db, observer } = base();
  let date = apprendre(observer, { cpu: 10 });
  observer(date, { cpu: 90 }); date += PAS;
  observer(date, { cpu: 90 }); date += PAS;
  observer(date, { cpu: null }); date += 3 * PAS;
  observer(date, { cpu: 90 });
  assert.deepEqual(lireAnomalies(db, date).episodes, []);
});

test('une horloge qui recule ne fabrique pas d’épisode à l’envers', () => {
  let etat = null;
  for (let i = 0; i < APPRENTISSAGE; i++) etat = avancer(etat, 10, DEBUT + i * 1000, 20).etat;
  const une = avancer(etat, 90, DEBUT + 100_000, 20);
  const recul = avancer(une.etat, 90, DEBUT, 20);
  assert.ok(recul.etat.debut <= DEBUT + 100_000);
  assert.equal(recul.hors, false);
});

test('le changement d’heure garde 24 cases', () => {
  let etat = null;
  const debut = Date.parse('2026-03-29T00:00:00Z');
  for (let i = 0; i < 48; i++) etat = avancer(etat, 10, debut + i * PAS, 20).etat;
  assert.equal(etat.heures.length, 24);
  assert.equal(etat.heures.reduce((s, [n]) => s + n, 0), 48);
});

test('le nombre de séries et d’épisodes reste borné', () => {
  const { db, observer } = base();
  observer(DEBUT, Object.fromEntries(Array.from({ length: MAX_SERIES + 50 }, (_, i) => ['t_sd' + i, 30])));
  assert.equal(db.prepare('SELECT count(*) AS n FROM anomalies_series').get().n, MAX_SERIES);
  const conteneurs = Array.from({ length: 150 }, (_, i) => ['demo-' + i, 'restarting']);
  const autre = base();
  for (let lot = 0; lot < 2; lot++) {
    const date = DEBUT + lot * 4 * PAS;
    autre.observer(date, {}, conteneurs);
    autre.observer(date + PAS, {}, conteneurs);
  }
  assert.equal(autre.db.prepare('SELECT count(*) AS n FROM anomalies_episodes').get().n, MAX_EPISODES);
});

test('un conteneur qui redémarre en boucle est signalé sans apprentissage, les noms invalides ignorés', () => {
  const { db, observer } = base();
  const liste = [['media-demo', 'restarting'], ['calme-demo', 'running'], ['<script>', 'restarting']];
  observer(DEBUT, {}, liste);
  assert.deepEqual(lireAnomalies(db, DEBUT).episodes, []);
  observer(DEBUT + PAS, {}, liste);
  assert.deepEqual(lireAnomalies(db, DEBUT + PAS).episodes.map((e) => [e.nom, e.habituel]), [['conteneur:media-demo', null]]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM anomalies_series').get().n, 1);
});

test('les épisodes de plus de 7 jours disparaissent', () => {
  const { db, observer } = base();
  observer(DEBUT, {}, [['media-demo', 'restarting']]);
  observer(DEBUT + PAS, {}, [['media-demo', 'restarting']]);
  observer(DEBUT + 8 * JOUR, {}, []);
  assert.deepEqual(lireAnomalies(db, DEBUT + 8 * JOUR).episodes, []);
});

test('une base sans ces tables se lit comme vide', () => {
  assert.deepEqual(lireAnomalies(new DatabaseSync(':memory:'), DEBUT), { episodes: [], series: 0, appris: false });
});

test('les libellés désignent un disque par sa position, jamais par son nom d’appareil', () => {
  const episode = (nom) => ({ nom, debut: DEBUT, fin: DEBUT, pic: 1, habituel: null, enCours: false });
  const { episodes } = presenterAnomalies({ episodes: ['t_sdb', 'de_sdz', 'cpu'].map(episode) }, [{ dev: 'sda' }, { dev: 'sdb' }]);
  assert.deepEqual(episodes.map((e) => e.libelle), ['Disque 2 · température', 'Disque retiré · écriture', 'Processeur']);
});

test('le bilan programmé conserve ses mesures avec un complément approuvé, absent ou indisponible', async (t) => {
  for (const [complementBilan, attendu] of [[() => 'Observation approuvée.', true], [undefined, false], [() => { throw Error('indisponible'); }, false]]) {
    const messages = [];
    const supervision = creerSupervision({
      fichier: ':memory:', horloge: () => DEBUT + 7 * 3_600_000, bilan: 'bilan', complementBilan,
      collecter: async () => ({ cpu: 19, memoire: 37 }),
      envoyer: async (_, contenu) => { messages.push(contenu); return { livre: true }; },
    });
    t.after(() => supervision.fermer());
    await supervision.relever();
    assert.equal(messages.length, 1);
    assert.match(messages[0], /CPU · 19 %/);
    assert.equal(messages[0].includes('Observation approuvée.'), attendu);
  }
});

test('bilan : redémarrages et écarts partent en nombres seuls, sans aucun nom', async (t) => {
  let maintenant = Date.parse('2026-07-02T05:30:00Z');
  const messages = [];
  let etat = 'running';
  const supervision = creerSupervision({
    fichier: ':memory:', horloge: () => maintenant, bilan: 'bilan',
    collecter: async () => ({ cpu: 50, memoire: 25, dockerEtats: [['service-fictif', etat]],
      journalSources: { conteneurs: [['service-fictif', etat]] } }),
    envoyer: async (_alias, texte) => { messages.push(texte); return { livre: true }; },
  });
  t.after(() => supervision.fermer());
  for (const suivant of ['running', 'exited', 'running', 'restarting', 'restarting', 'restarting', 'running']) {
    etat = suivant;
    await supervision.relever();
    maintenant += PAS;
  }
  const bilan = messages.find((texte) => texte.startsWith('Bilan Iportail'));
  assert.match(bilan, /Conteneurs redémarrés ou démarrés \(24 h\) · \d+/);
  assert.match(bilan, /Écarts inhabituels \(24 h\) · 1/);
  assert.doesNotMatch(bilan, /service-fictif/);
});
