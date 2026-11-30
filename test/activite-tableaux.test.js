import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { creerActivite } from '../server/prive/sources/activite.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

test('les tableaux et le journal natifs restent bornés et projettent seulement les états connus', async () => {
  const date = Date.UTC(2026, 10, 24);
  const source = creerActivite({ fichierSupervision: ':memory:', env: { HOME_ASSISTANT_DB: '/non-monte' } });
  try {
    assert.equal(source.lireTableaux().demo, true);
    const lampe = { id: 'hue:identifiant-test', nom: 'Nom Confidentiel', etat: 'off' };
    const relever = (t, playstation, etat = 'off') => source.releverTableaux({ lampes: [{ ...lampe, etat }],
      appareils: { playstation, xbox: 'valeur-privee', inconnu: 'playing' } }, t);
    relever(date, 'offline');
    let resultat = source.lireTableaux();
    assert.equal(resultat.groupes[0].appareils[0].dernierChangement, null);
    assert.equal(resultat.groupes[1].appareils.find((a) => a.nom === 'Xbox').libelleEtat, 'Inconnu');
    assert.equal(resultat.groupes[1].appareils.find((a) => a.nom === 'Apple TV').dernierChangement, null);
    relever(date + 1000, 'online', 'on');
    relever(date - 1000, 'offline');
    resultat = source.lireTableaux();
    assert.equal(resultat.groupes[0].appareils[0].dernierChangement, new Date(date + 1000).toISOString());
    for (let i = 2; i <= 225; i++) relever(date + i * 1000, i % 2 ? 'online' : 'offline', 'on');
    const journal = source.lireJournal();
    assert.equal(journal.length, 200);
    assert.ok(journal[0].quand > journal.at(-1).quand);
    assert.doesNotMatch(JSON.stringify({ resultat, journal }), /Confidentiel|identifiant-test|valeur-privee/);
  } finally { source.fermer(); }
});

test('le crochet de supervision collecte les tableaux sans base Home Assistant', async () => {
  const activite = creerActivite({ fichierSupervision: ':memory:', env: {} });
  const privees = creerSourcesPrivees({ env: { HOME_ASSISTANT_DB: '/non-monte' }, journal: () => {} });
  try {
    await activite.relever(privees.lireEtatNatif, Date.UTC(2026, 10, 24));
    assert.equal(activite.lireTableaux().groupes[1].appareils.length, 5);
    assert.deepEqual(activite.lireJournal(), []);
  } finally { activite.fermer(); }
});

test('une commande Hue répond avant la relecture qui alimente la frise et l’activité', async (t) => {
  const date = Date.UTC(2026, 10, 24);
  t.mock.timers.enable({ apis: ['Date'], now: date });
  const activite = creerActivite({ fichierSupervision: ':memory:', env: {} });
  t.after(() => activite.fermer());
  let allumee = false, lectures = 0, refus = false;
  const relever = Promise.withResolvers();
  const releve = Promise.withResolvers();
  const id = '12345678-0000-0000-0000-123456789abc';
  const privees = creerSourcesPrivees({
    env: { HUE_URL: 'https://hue.example.test', HUE_APP_KEY: 'cle-fictive' },
    async releverLampes(lampes, t) {
      await relever.promise;
      await activite.releverTableaux({ lampes }, t);
      releve.resolve();
    },
    lireFriseLampes: (fin) => activite.lireFriseLampes(fin),
    async appelerHttp(url, opt) {
      if (opt.method === 'PUT') {
        if (refus) return Response.json({ errors: [{ description: 'Refus' }] });
        allumee = JSON.parse(opt.body).on.on;
      } else if (url.pathname.endsWith('/light')) {
        lectures++;
        return Response.json({ data: [{ id, on: { on: allumee } }] });
      }
      return Response.json({ data: [] });
    },
  });
  await activite.relever(privees.lireEtatNatif, date);
  assert.equal(lectures, 1);
  activite.releverTableaux({ appareils: { xbox: 'online' } }, date + 1000);
  t.mock.timers.tick(2000);
  await privees.lire('commande-lumiere', { id: 'hue:' + id, action: 'allumer' });
  assert.equal(lectures, 4);
  const avantReleve = await privees.lire('historique-lumieres');
  assert.equal(avantReleve.lampes[0].dernierChangement, null);
  relever.resolve();
  await releve.promise;
  t.mock.timers.tick(1000);
  const frise = await privees.lire('historique-lumieres');
  assert.deepEqual(frise.lampes[0], { id: 'hue:' + id, dernierChangement: date + 2000,
    periodes: [{ etat: 'off', debut: date / 1000, fin: date / 1000 + 2 },
      { etat: 'on', debut: date / 1000 + 2, fin: date / 1000 + 3 }] });
  const { groupes } = activite.lireTableaux();
  assert.equal(groupes[0].appareils[0].dernierChangement, new Date(date + 2000).toISOString());
  assert.equal(groupes[1].appareils.find((a) => a.nom === 'Xbox').etat, 'online');
  refus = true;
  await assert.rejects(privees.lire('commande-lumiere', { id: 'hue:' + id, action: 'eteindre' }));
  assert.equal(lectures, 6);
});

test('la frise native ignore l’ancien historique Home Assistant', async (t) => {
  const date = Date.UTC(2026, 10, 24);
  t.mock.timers.enable({ apis: ['Date'], now: date });
  const dossier = await mkdtemp(join(tmpdir(), 'portail-frise-test-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'ha.sqlite');
  const registre = join(dossier, 'entites.json');
  const db = new DatabaseSync(fichier);
  db.exec(`
    CREATE TABLE states_meta (metadata_id INTEGER, entity_id TEXT);
    CREATE TABLE states (metadata_id INTEGER, state TEXT, last_updated_ts REAL);
    INSERT INTO states_meta VALUES (1, 'light.historique');
  `);
  db.prepare("INSERT INTO states VALUES (1, 'on', ?)").run(date / 1000 - 600);
  db.close();
  await writeFile(registre, JSON.stringify({ data: { entities: [{ entity_id: 'light.historique' }] } }));

  const activite = creerActivite({ fichierSupervision: ':memory:' });
  t.after(() => activite.fermer());
  activite.releverTableaux({ lampes: [{ id: 'aidot:native', etat: 'off' }] }, date - 2000);
  const privees = creerSourcesPrivees({
    env: { HOME_ASSISTANT_DB: fichier, HOME_ASSISTANT_ENTITY_REGISTRY: registre },
    lireFriseLampes: (fin) => activite.lireFriseLampes(fin),
  });
  const frise = await privees.lire('historique-lumieres');
  assert.deepEqual(frise.lampes, [
    { id: 'aidot:native', dernierChangement: null, periodes: [{ etat: 'off', debut: date / 1000 - 2, fin: date / 1000 }] },
  ]);
  await writeFile(registre, 'fichier illisible');
  assert.deepEqual((await privees.lire('historique-lumieres')).lampes, frise.lampes);
});
