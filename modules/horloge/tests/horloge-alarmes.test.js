import assert from 'node:assert/strict';
import test from 'node:test';

process.env.TZ = 'Europe/Paris';
const charger = () => import('../portail/horloge-alarmes.js');
const instant = (s) => Date.parse(s);

test('les alarmes récurrentes passent les changements d’heure une seule fois', async () => {
  const { prochaineOccurrence } = await charger();
  assert.equal(prochaineOccurrence('02:30', [0], instant('2026-03-28T12:00Z')), instant('2026-03-29T01:30Z'),
    'l’heure inexistante est avancée de la durée du saut');
  assert.equal(prochaineOccurrence('02:30', [0], instant('2026-10-24T12:00Z')), instant('2026-10-25T00:30Z'));
  assert.equal(prochaineOccurrence('02:30', [0], instant('2026-10-25T00:30Z')), instant('2026-11-01T01:30Z'),
    'l’heure répétée du même dimanche ne déclenche pas une seconde occurrence');
  assert.equal(prochaineOccurrence('08:15', [1, 5], instant('2026-12-01T12:00Z')), instant('2026-12-04T07:15Z'));
});

test('la relecture des alarmes rejette les heures invalides, les doublons et les volumes excessifs', async () => {
  const { lireAlarmes, ALARMES_MAX } = await charger();
  const alarme = { id: 'a1', heure: '09:00', jours: [1, 5], active: true, prochaine: instant('2026-12-04T08:00Z'), signal: null };
  assert.deepEqual(lireAlarmes(JSON.stringify([alarme, alarme, { ...alarme, id: 'a2', heure: '25:01' },
    { ...alarme, id: 'a3', jours: [7] }, { ...alarme, id: 'a4', prochaine: Infinity }, { ...alarme, id: '<b>' }])), [alarme]);
  assert.deepEqual(lireAlarmes('[' + ' '.repeat(20_000) + ']'), []);
  assert.equal(lireAlarmes(JSON.stringify(Array.from({ length: 64 }, (_, i) => ({ ...alarme, id: 'a' + i })))).length, ALARMES_MAX);
});

test('la reprise classe les occurrences manquées et un second onglet ne répète pas la sonnerie', async () => {
  const { creerServiceAlarmes, lireAlarmes } = await charger();
  const maintenant = instant('2026-12-04T08:00:10Z');
  const uneFois = { id: 'a1', heure: '08:00', jours: [], active: true, prochaine: instant('2026-12-03T07:00Z'), signal: null };
  const repete = { id: 'a2', heure: '09:00', jours: [5], active: true, prochaine: instant('2026-11-27T08:00Z'), signal: null };
  let texte = JSON.stringify([uneFois, repete]), file = Promise.resolve();
  const stockage = { getItem: () => texte, setItem: (_cle, valeur) => { texte = valeur; } };
  const verrous = { request(_cle, action) { file = file.then(action); return file; } };
  const sons = [];
  const service = (onglet) => creerServiceAlarmes({ stockage, verrous, heureCourante: () => maintenant, sonner: () => sons.push(onglet) });
  await Promise.all([service(1).actualiser(), service(2).actualiser()]);
  assert.deepEqual(sons, [1]);
  const [a, b] = lireAlarmes(texte);
  assert.deepEqual([a.active, a.prochaine, a.signal.etat], [false, null, 'manquee']);
  assert.deepEqual([b.active, b.prochaine, b.signal], [true, instant('2026-12-11T08:00Z'),
    { date: instant('2026-12-04T08:00Z'), etat: 'sonnee' }]);
});
