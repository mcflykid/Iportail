import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { attendreAvant } from './fixtures/attente-bornee.mjs';
import { creerOrdonnanceur } from '../web/public/rafraichissement.js';
import { cacheSource } from '../server/sources/commun.js';
import { creerSources } from '../server/sources/index.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';

const CLE = 'valeur-fictive-test';

// Horloge manuelle : chaque collecte avance le temps simulé du délai de la source.
function horlogeFactice() {
  let temps = 0;
  return { lire: () => temps, avancer: (ms) => { temps += ms; } };
}

test('le cache sert la dernière valeur pendant le renouvellement, sans attendre', async () => {
  const h = horlogeFactice();
  let appels = 0, livrer;
  const lire = cacheSource(() => {
    appels++;
    return new Promise((resoudre) => { livrer = resoudre; });
  }, null, { duree: 1_000, horloge: h.lire });

  const premier = lire();
  await new Promise((resoudre) => setImmediate(resoudre));
  h.avancer(350);
  livrer('relevé-1');
  assert.equal(await premier, 'relevé-1');

  h.avancer(1_001);
  // L'expiration ne bloque plus : l'ancien relevé est rendu tout de suite et la collecte repart en fond.
  assert.equal(await lire(), 'relevé-1');
  assert.equal(appels, 2);
  livrer('relevé-2');
  await new Promise((resoudre) => setImmediate(resoudre));

  h.avancer(1);
  assert.equal(await lire(), 'relevé-2');
});

test('une seule collecte en vol par source, même avec plusieurs widgets', async () => {
  const h = horlogeFactice();
  let appels = 0, livrer;
  const lire = cacheSource(() => {
    appels++;
    return new Promise((resoudre) => { livrer = resoudre; });
  }, null, { duree: 1_000, horloge: h.lire });

  const premier = lire();
  await new Promise((resoudre) => setImmediate(resoudre));
  livrer('v1');
  await premier;
  h.avancer(1_001);

  const lectures = Array.from({ length: 30 }, () => lire());
  assert.deepEqual(await Promise.all(lectures), Array(30).fill('v1'));
  assert.equal(appels, 2);

  livrer('v2');
  await new Promise((resoudre) => setImmediate(resoudre));
  h.avancer(1);
  assert.equal(await lire(), 'v2');
  assert.equal(appels, 2);
});

test('un premier chargement est borné sans abandonner la collecte en cours', async () => {
  let appels = 0, livrer;
  const lire = cacheSource(() => {
    appels++;
    return new Promise((resoudre) => { livrer = resoudre; });
  }, null, { duree: 60_000, delaiMax: 60 });

  const debut = performance.now();
  const lireAvantLimite = () => attendreAvant(lire(), 1_000, 'le premier rendu doit répondre avant la fin de la collecte');
  await assert.rejects(lireAvantLimite(), { statut: 503 });
  const attente = performance.now() - debut;
  assert.ok(attente >= 40, 'rejet prématuré après ' + attente + ' ms');

  // Les lectures suivantes partagent la même collecte, qui aboutit ensuite normalement.
  await assert.rejects(lireAvantLimite(), { statut: 503 });
  assert.equal(appels, 1);
  livrer('relevé-tardif');
  await lire.attendre();
  assert.equal(await lire(), 'relevé-tardif');
});

test('une valeur trop ancienne n’est plus servie : la panne donne 503', async () => {
  const h = horlogeFactice();
  let appels = 0;
  const lire = cacheSource(() => {
    appels++;
    if (appels === 1) return 'v1';
    throw new Error('secret distant');
  }, null, { duree: 1_000, ageMax: 5_000, horloge: h.lire });

  assert.equal(await lire(), 'v1');
  h.avancer(1_001);
  assert.equal(await lire(), 'v1');       // rafraîchissement en fond
  await new Promise((resoudre) => setImmediate(resoudre));
  h.avancer(4_000);                        // 5 001 ms : au-delà de l’âge maximal, plus de valeur périmée
  await assert.rejects(lire(), { statut: 503 });
  assert.ok(!(await lire().catch((e) => e)).message.includes('secret'));
});

test('une source privée rend son dernier relevé pendant la collecte en arrière-plan', async (t) => {
  const repertoire = await mkdtemp(join(tmpdir(), 'iportail-premier-rendu-'));
  t.after(() => rm(repertoire, { force: true, recursive: true }));
  await writeFile(join(repertoire, 'gluetun-key'), CLE);
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });

  let appels = 0, porte = Promise.resolve(), ouvrirPorte, reponse = { status: 'running', public_ip: '192.0.2.2', region: 'Fictif', country: 'France' };
  const sources = creerSourcesPrivees({
    env: { GLUETUN_URL: 'http://service.invalid', SECRETS_PRIVE_DIR: repertoire },
    journal() {},
    appelerHttp: async () => {
      appels++;
      await porte;
      return Response.json(reponse);
    },
  });

  assert.equal((await sources.lire('service', 'gluetun')).etat, 'ok');
  const parCollecte = appels;
  assert.ok(parCollecte >= 1, 'au moins une requête amont par collecte');

  porte = new Promise((resoudre) => { ouvrirPorte = resoudre; });
  t.mock.timers.tick(30_001);                // expiration de la cadence de service
  assert.equal(Date.now(), 1_030_001);
  const second = sources.lire('service', 'gluetun');
  assert.equal((await second).etat, 'ok');   // rendu immédiat depuis le cache
  // Le renouvellement lit d’abord la clé sur disque : sur une machine chargée, quelques tours de boucle ne suffisent pas.
  // Seul Date est simulé : setTimeout attend réellement, au plus 2 s.
  for (let i = 0; i < 200 && appels <= parCollecte; i++) await new Promise((resoudre) => setTimeout(resoudre, 10));
  assert.ok(appels > parCollecte, 'renouvellement lancé en fond');

  // Pendant le renouvellement, les autres widgets se partagent la valeur en cache sans nouvelle requête.
  const lectures = await Promise.all(Array.from({ length: 5 }, () => sources.lire('service', 'gluetun')));
  assert.ok(lectures.every((l) => l.etat === 'ok'));
  assert.equal(appels, parCollecte + 1);

  reponse = { status: 'running', public_ip: '192.0.2.3', region: 'Fictif', country: 'France' };
  ouvrirPorte();
  for (let i = 0; i < 200 && appels < 2 * parCollecte; i++) await new Promise((resoudre) => setTimeout(resoudre, 10));
  assert.equal(appels, 2 * parCollecte);
  t.mock.timers.tick(1);
  assert.equal((await sources.lire('service', 'gluetun')).valeurs.find((v) => v.libelle === 'IP publique')?.valeur, '192.0.2.3');
});

test('la source privée Gluetun refuse un relevé de dix minutes après un échec', async (t) => {
  const repertoire = await mkdtemp(join(tmpdir(), 'iportail-age-releve-'));
  t.after(() => rm(repertoire, { force: true, recursive: true }));
  await writeFile(join(repertoire, 'gluetun-key'), CLE);
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let panne = false;
  const sources = creerSourcesPrivees({
    env: { GLUETUN_URL: 'http://service.invalid', SECRETS_PRIVE_DIR: repertoire },
    journal() {},
    appelerHttp: async () => panne ? new Response(null, { status: 503 })
      : Response.json({ status: 'running', public_ip: '192.0.2.2', region: 'Fictif', country: 'France' }),
  });
  const lire = () => sources.lire('service', 'gluetun');
  const releve = await lire();
  assert.equal(releve.etat, 'ok');
  panne = true;
  t.mock.timers.tick(600_000);
  await assert.rejects(lire(), { statut: 503 });
});

test('la source publique des disques sert le relevé expiré jusqu’à dix minutes d’âge total', async (t) => {
  const repertoire = await mkdtemp(join(tmpdir(), 'iportail-age-disques-'));
  t.after(() => rm(repertoire, { force: true, recursive: true }));
  const fichier = join(repertoire, 'beszel.db');
  const db = new DatabaseSync(fichier);
  db.exec(`
    CREATE TABLE systems (id TEXT, status TEXT);
    CREATE TABLE smart_devices (id TEXT, system TEXT, type TEXT, state TEXT, temp REAL);
    INSERT INTO systems VALUES ('fictif', 'up');
    INSERT INTO smart_devices VALUES ('disque-fictif', 'fictif', 'sat', 'PASSED', 35);
  `);
  db.close();
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const sources = creerSources({ env: { BESZEL_DB: fichier }, journal() {} });
  const lire = () => sources.lire('disques', 'nexus');
  const releve = await lire();
  assert.equal(releve.baies[0].temperature, 35);
  await rm(fichier);
  t.mock.timers.tick(599_999);
  assert.deepEqual(await lire(), releve);
  const cache = sources.cacheWidget('disques', 'nexus');
  await cache.attendre();
  assert.equal(cache.echec(), true);
  t.mock.timers.tick(1);
  await assert.rejects(lire(), { statut: 503 });
});

test('une source à cadence longue garde sa durée de fraîcheur et sa marge de panne', async () => {
  const h = horlogeFactice();
  let appels = 0;
  const lire = cacheSource(() => {
    if (++appels === 1) return 'agrégat';
    throw new Error('panne fictive');
  }, null, { duree: 900_000, horloge: h.lire });
  assert.equal(await lire(), 'agrégat');
  h.avancer(899_999);
  assert.equal(await lire(), 'agrégat');
  assert.equal(appels, 1);
  h.avancer(1);
  assert.equal(await lire(), 'agrégat');
  await lire.attendre();
  assert.equal(lire.echec(), true);
  h.avancer(600_000);
  await assert.rejects(lire(), { statut: 503 });
});

test('le premier chargement des widgets visibles part en parallèle, sans attendre le plus lent', async () => {
  const recu = [];
  let livrerLent;
  const o = creerOrdonnanceur({ maintenant: () => 0, reveiller: () => {}, minimum: () => 5_000 });
  const lent = o.abonner('lent', () => new Promise((resoudre) => { livrerLent = resoudre; }),
    async (p) => { recu.push(['lent', await p]); });
  const rapide = o.abonner('rapide', async () => 'prêt',
    async (p) => { recu.push(['rapide', await p]); });
  lent.visible(true); rapide.visible(true);

  const verification = o.verifier();
  await new Promise((resoudre) => setImmediate(resoudre));
  assert.deepEqual(recu, [['rapide', 'prêt']]);   // le rapide est rendu avant la fin du lent

  livrerLent('fini');
  await verification;
  assert.deepEqual(recu.at(-1), ['lent', 'fini']);
  lent.arreter(); rapide.arreter();
});

test('la caméra garde une collecte bloquante pour une image fraîche', async () => {
  const h = horlogeFactice();
  let appels = 0;
  const lire = cacheSource(() => {
    appels++;
    h.avancer(250);
    return 'image-' + appels;
  }, null, { duree: 900, enFond: false, horloge: h.lire });

  assert.equal(await lire(), 'image-1');
  h.avancer(901);
  const avant = h.lire();
  assert.equal(await lire(), 'image-2');
  assert.equal(h.lire() - avant, 250);
});

test('le cache expose l’échec de sa dernière collecte et attend le renouvellement', async () => {
  const h = horlogeFactice();
  let livrer;
  const lire = cacheSource(() => new Promise((resoudre, rejeter) => { livrer = { resoudre, rejeter }; }),
    null, { duree: 1_000, horloge: h.lire });

  const premier = lire();
  await new Promise((resoudre) => setImmediate(resoudre));
  livrer.resoudre('v1');
  await premier;
  assert.equal(lire.echec(), false);

  h.avancer(1_001);
  assert.equal(await lire(), 'v1');
  await new Promise((resoudre) => setImmediate(resoudre));
  livrer.rejeter(new Error('panne fictive'));
  await lire.attendre();
  assert.equal(lire.echec(), true);
});

// #529 : une source lente à froid (historique Tautulli) ne doit pas laisser le widget vide pendant 20 minutes.
test('un premier chargement trop long signale une collecte « en préparation » (#529)', async () => {
  let livrer;
  const lire = cacheSource(() => new Promise((resoudre) => { livrer = resoudre; }), null, { duree: 600_000, delaiMax: 30 });
  await assert.rejects(attendreAvant(lire(), 1_000, 'la collecte lente doit signaler sa préparation'),
    (e) => e.statut === 503 && e.preparation === true);
  livrer('agrégat');
  await lire.attendre();
  assert.equal(await lire(), 'agrégat');

  // Une vraie panne n'est pas une préparation.
  const panne = cacheSource(() => { throw new Error('refus'); }, null, { duree: 600_000 });
  await assert.rejects(panne(), (e) => e.statut === 503 && !e.preparation);
});

test('l’ordonnanceur relit vite une source en préparation au lieu d’attendre son long cycle (#529)', async () => {
  let temps = 0, delaiDemande = Infinity, appels = 0;
  const o = creerOrdonnanceur({ maintenant: () => temps, reveiller: (d) => { delaiDemande = d; }, minimum: () => 600_000 });
  const recu = [];
  const abonne = o.abonner('/api/widget/historique', async () => {
    appels++;
    if (appels === 1) throw Object.assign(new Error('HTTP 503'), { preparation: true, reessaiMs: 15_000 });
    return { jours: [] };
  }, async (p) => { recu.push(await p.then(() => 'ok', (e) => (e.preparation ? 'préparation' : 'panne'))); });
  abonne.visible(true);
  await o.verifier();
  assert.deepEqual(recu, ['préparation']);
  assert.equal(delaiDemande, 15_000);   // et non 600 s × 2 = 20 min

  temps = 15_000;
  await o.verifier();
  assert.deepEqual(recu, ['préparation', 'ok']);
  assert.equal(appels, 2);
  assert.equal(delaiDemande, 600_000);  // puis le rythme lent normal
  abonne.arreter();
});

test('la préparation respecte Retry-After même au-delà du cycle normal', async () => {
  for (const [minimum, reessaiMs, attendu] of [
    [5_000, 15_000, 15_000],
    [30_000, 45_000, 45_000],
    [600_000, 3_600_000, 3_600_000],
    [600_000, 0, 5_000],
    [600_000, 1, 5_000],
    [600_000, undefined, 15_000],
    [5_000, undefined, 5_000],
  ]) {
    let delaiDemande;
    const o = creerOrdonnanceur({ maintenant: () => 0, reveiller: (d) => { delaiDemande = d; }, minimum: () => minimum });
    const abonne = o.abonner('s', async () => { throw Object.assign(new Error('HTTP 503'), { preparation: true, reessaiMs }); }, async (p) => p.catch(() => {}));
    abonne.visible(true);
    await o.verifier();
    assert.equal(delaiDemande, attendu, 'Retry-After ' + reessaiMs);
    abonne.arreter();
  }
});
