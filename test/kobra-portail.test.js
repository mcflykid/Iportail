import test from 'node:test';
import assert from 'node:assert/strict';
import { creerLecteurKobra } from '../server/prive/sources/kobra.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

const date = 1_800_000_000;
const ligne = (lignes, nom) => lignes.find(([cle]) => cle === nom);
const releve = { availability: 'online', updated_at: date, printer: {
  job_state: 'printing', job_progress: 0, job_time_remaining: 0, curr_nozzle_temp: 0, curr_hotbed_temp: null,
  boxes: [{ box_id: 0, model: 'ACE 2 Pro', humidity: 0, temperature: null, drying: { is_drying: false } },
    { humidity: null, temperature: 0, drying: { is_drying: null } },
    { humidity: 23, temperature: 42, drying: { is_drying: true, remaining_time: 0 } }],
} };

test('le moteur local partage le même relevé entre la supervision, la Kobra et les ACE', async t => {
  let maintenant = date * 1000, appels = 0;
  t.mock.method(Date, 'now', () => maintenant);
  const sources = creerSourcesPrivees({ env: { ANYCUBIC_IMPRIMANTE: 'imprimante-test' },
    atelier3d: { lireReleve: async cle => { appels++; assert.equal(cle, 'imprimante-test'); return releve; } } });
  const [carte, supervision] = await Promise.all([sources.lire('kobra'), sources.lireKobraNatif()]);
  assert.equal(appels, 1);
  assert.equal(carte.availability, 'online');
  assert.equal(carte.demo, false);
  assert.deepEqual(ligne(carte.kobra, 'Avancement'), ['Avancement', 0, '%']);
  assert.deepEqual(ligne(carte.kobra, 'Plateau'), ['Plateau', '—']);
  assert.deepEqual(ligne(carte.ace, 'Humidité'), ['Humidité', 0, '%']);
  assert.equal(ligne(carte.aces[0], 'Séchage')[1], 'Inactif');
  assert.equal(ligne(carte.aces[1], 'Séchage')[1], '—');
  assert.deepEqual(ligne(carte.aces[2], 'Restant'), ['Restant', 0, 'min']);
  assert.equal(carte.boitiers[0].box_id, 0);
  assert.equal(supervision.mesures.ace_humidite, 0);
  maintenant += 59999; await sources.lire('kobra'); assert.equal(appels, 1);
  maintenant++; await sources.lireKobraNatif(); assert.equal(appels, 2);
});

test('le cache ne prolonge pas la fraîcheur du moteur et conserve la date du relevé', async () => {
  let maintenant = (date + 119) * 1000;
  const lire = creerLecteurKobra({}, () => releve, { horloge: () => maintenant });
  assert.equal((await lire()).availability, 'online');
  maintenant += 2000;
  const etat = await lire();
  assert.equal(etat.availability, 'stale');
  assert.equal(etat.mesures.ace_humidite, null);
  assert.equal(ligne(etat.kobra, 'Relevé')[1], new Date(date * 1000).toISOString());
});

test('une cible disparue, une panne du Cloud et une machine hors ligne restent distinctes', async () => {
  for (const availability of ['offline', 'unavailable', 'stale', 'unmonitored', 'unknown']) {
    const lire = creerLecteurKobra({}, () => ({ availability, updated_at: date, printer: null }));
    assert.equal((await lire()).availability, availability);
  }
  let appels = 0;
  const lire = creerLecteurKobra({}, () => { appels++; throw Object.assign(new Error('privé'), { diagnostic: 'imprimante_introuvable' }); });
  for (let i = 0; i < 2; i++) {
    const carte = await lire();
    assert.equal(carte.diagnostic, 'imprimante_introuvable');
    assert.equal(JSON.stringify(carte).includes('privé'), false);
  }
  assert.equal(appels, 1);
});

test('aucune connexion à l’ancien conteneur avec une installation héritée ou un module absent', async () => {
  const sources = creerSourcesPrivees({ env: { ANYCUBIC_URL: 'https://exemple.invalid' },
    appelerHttp: () => assert.fail('Aucune requête vers l’ancien atelier') });
  assert.equal((await sources.lire('kobra')).diagnostic, 'configuration_compte_absente');
  assert.equal((await creerSourcesPrivees({ env: {} }).lire('kobra')).demo, true);
});
