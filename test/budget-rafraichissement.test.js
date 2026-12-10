// Budget de rafraîchissement (docs/etude/architecture-modules.md, § 5.5 ; fiche #883). Données fictives, horloge simulée.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DECALAGE_MAX, PLANCHERS, cadenceRetenue, decalageSource, reculer } from '../web/public/cadences-sources.js';
import { creerOrdonnanceur } from '../web/public/rafraichissement.js';
import { cacheSource, creerLimite } from '../server/sources/commun.js';
import { lireManifestesModules } from '../server/prive/modules.js';
import { creerOutils } from '../server/prive/outils-modules.js';
import { avecReleves, entetesReleve } from '../server/releve.js';

const laisserPasser = () => new Promise((r) => setImmediate(r));

async function manifestes(t, sources) {
  const racine = await mkdtemp(join(tmpdir(), 'iportail-budget-'));
  t.after(() => rm(racine, { recursive: true, force: true }));
  await mkdir(join(racine, 'essai'));
  await writeFile(join(racine, 'essai', 'manifest.json'), JSON.stringify({ id: 'essai', contrat: 1, nom: 'Essai', portee: 'privee', sources }));
  const journal = [];
  return { meta: lireManifestesModules(racine, (m) => journal.push(m)).get('essai'), journal };
}

test('le socle retient la plus lente entre la source, le plancher de sa cible et le réglage', () => {
  assert.deepEqual(PLANCHERS, { local: 5_000, maison: 15_000, internet: 300_000 });
  assert.equal(cadenceRetenue({ cadence: 'rapide', cible: 'internet' }), 300_000);
  assert.equal(cadenceRetenue({ cadence: 'qbittorrent', cible: 'maison' }), 15_000);
  assert.equal(cadenceRetenue({ cadence: 'meteo', cible: 'internet' }), 600_000);
  assert.equal(cadenceRetenue({ cadence: 'docker', cible: 'local' }, 30_000), 30_000);
  // Une justification écrite au manifeste lève le plancher, jamais la cadence choisie ni le réglage.
  assert.equal(cadenceRetenue({ cadence: 'qbittorrent', cible: 'maison', justification: 'Débit en direct' }), 5_000);
  assert.equal(cadenceRetenue({ cadence: 'qbittorrent', cible: 'maison', justification: 'Débit en direct' }, 60_000), 60_000);
});

test('le manifeste déclare ses sources ; plus rapide que le plancher exige une justification', async (t) => {
  const { meta } = await manifestes(t, [
    { id: 'etat', cible: 'maison', cadence: 'freebox' },
    { id: 'profil', cible: 'internet', cadence: 'profilConsole', limite: { appels: 300, fenetre: 900 } },
    { id: 'direct', cible: 'maison', cadence: 'qbittorrent', justification: 'Débit affiché en direct pendant un transfert' },
  ]);
  assert.deepEqual(meta.sources, [
    { id: 'etat', cible: 'maison', cadence: 'freebox' },
    { id: 'profil', cible: 'internet', cadence: 'profilConsole', limite: { appels: 300, fenetre: 900_000 } },
    { id: 'direct', cible: 'maison', cadence: 'qbittorrent', justification: 'Débit affiché en direct pendant un transfert' },
  ]);
  for (const invalide of [
    [{ id: 'trop-vite', cible: 'internet', cadence: 'actualites' }],
    [{ id: 'vide', cible: 'maison', cadence: 'qbittorrent', justification: ' ' }],
    [{ id: 'cible', cible: 'ailleurs', cadence: 'meteo' }],
    [{ id: 'cadence', cible: 'internet', cadence: 'inconnue' }],
    [{ id: 'limite', cible: 'internet', cadence: 'meteo', limite: { appels: 0, fenetre: 900 } }],
    [{ id: 'limite', cible: 'internet', cadence: 'meteo', limite: { appels: 10, fenetre: 900, plus: 1 } }],
    [{ id: 'champ', cible: 'internet', cadence: 'meteo', duree: 1 }],
    [{ id: 'double', cible: 'internet', cadence: 'meteo' }, { id: 'double', cible: 'local', cadence: 'docker' }],
  ]) {
    const { meta: ecarte, journal } = await manifestes(t, invalide);
    assert.equal(ecarte, undefined, JSON.stringify(invalide));
    assert.deepEqual(journal, ['[modules] Impossible de charger le module essai.']);
  }
});

test('plancher appliqué par l’outil source : une source de la maison n’est pas relue avant 15 s', async () => {
  // Même une déclaration qui aurait échappé au contrôle du manifeste reste soumise au plancher de sa cible.
  const meta = { permissions: [], sources: [{ id: 'etat', cible: 'maison', cadence: 'rapide' }] };
  let maintenant = 0, appels = 0;
  const { source } = creerOutils('essai', meta, { journal() {} });
  // L’app propose 1 s : le socle garde le plancher de sa cible.
  const lire = source('etat', async () => ++appels, { duree: 1_000, horloge: () => maintenant });
  assert.equal(await lire(), 1);
  maintenant = 14_999;
  assert.equal(await lire(), 1);
  maintenant = 15_000;
  await lire();
  await lire.attendre();
  assert.equal(appels, 2);
  assert.throws(() => source('non-declaree', async () => 1), { code: 'OUTIL_REFUSE' });
  assert.equal(creerOutils('essai', { permissions: [] }, {}).source, undefined);
});

test('échecs ralentis : l’attente double jusqu’à dix fois la normale, puis revient au premier succès (serveur)', async () => {
  let maintenant = 0, echoue = true;
  const appels = [];
  const lire = cacheSource(async () => { appels.push(maintenant); if (echoue) throw new Error('panne fictive'); return 'ok'; },
    null, { duree: 10_000, horloge: () => maintenant });
  const attentes = [];
  for (let i = 0; i < 7; i++) {
    const avant = appels.length;
    await assert.rejects(lire());
    await lire.attendre();
    assert.equal(appels.length, avant + 1);
    const echeance = appels.at(-1) + reculer(10_000, i);
    maintenant = echeance - 1;
    await assert.rejects(lire());
    assert.equal(appels.length, avant + 1);
    attentes.push(echeance - appels.at(-1));
    maintenant = echeance;
  }
  assert.deepEqual(attentes, [10_000, 20_000, 40_000, 80_000, 100_000, 100_000, 100_000]);
  echoue = false;
  assert.equal(await lire(), 'ok');
  const retour = maintenant;
  maintenant = retour + 10_000;
  await lire();
  await lire.attendre();
  assert.equal(appels.at(-1), retour + 10_000);
});

test('échecs ralentis dans le navigateur : dix fois la normale au plus, normale au premier succès', async () => {
  let maintenant = 0, echoue = true, appels = 0;
  const o = creerOrdonnanceur({ maintenant: () => maintenant, reveiller() {}, minimum: () => 5_000 });
  const charger = async () => { appels++; if (echoue) throw new Error('panne fictive'); return { ok: true }; };
  for (const facteur of [2, 4, 8, 10, 10, 10]) {
    const avant = appels;
    await o.lire('/api/essai', charger).catch(() => {});
    assert.equal(appels, avant + 1);
    maintenant += 5_000 * facteur - 1;
    await o.lire('/api/essai', charger).catch(() => {});
    assert.equal(appels, avant + 1, `attente ${facteur} fois la normale`);
    maintenant += 1;
  }
  echoue = false;
  await o.lire('/api/essai', charger);
  maintenant += 5_000;
  const avant = appels;
  await o.lire('/api/essai', charger);
  assert.equal(appels, avant + 1);
});

test('limite d’appels du fournisseur respectée, la dernière valeur servie entre-temps', async () => {
  let maintenant = 0;
  const appels = [];
  const limite = creerLimite({ appels: 3, fenetre: 60_000 });
  const lire = cacheSource(async () => { appels.push(maintenant); return appels.length; }, null,
    { duree: 5_000, horloge: () => maintenant, limite });
  for (; maintenant < 180_000; maintenant += 1_000) {
    await lire();
    await lire.attendre();
    const fenetre = appels.filter((d) => d > maintenant - 60_000);
    assert.ok(fenetre.length <= 3, `${fenetre.length} appels en une minute à ${maintenant} ms`);
  }
  assert.deepEqual(appels, [0, 5_000, 10_000, 60_000, 65_000, 70_000, 120_000, 125_000, 130_000]);
});

test('garde-fou par app : 2 lectures simultanées au plus, au-delà la dernière valeur avec son âge', async (t) => {
  const { meta } = await manifestes(t, ['a', 'b', 'c'].map((id) => ({ id, cible: 'local', cadence: 'rapide' })));
  const { source } = creerOutils('essai', meta, { journal() {} });
  let maintenant = 0, actives = 0, max = 0;
  const enAttente = [];
  const charger = (valeur) => () => new Promise((resoudre) => {
    actives++;
    max = Math.max(max, actives);
    enAttente.push(() => { actives--; resoudre(valeur); });
  });
  const [a, b, c] = ['a', 'b', 'c'].map((id) => source(id, charger(id), { horloge: () => maintenant }));
  const premieres = [a(), b(), c()];
  await laisserPasser();
  assert.equal(enAttente.length, 2, 'la troisième source, sans valeur, attend une place');
  enAttente.shift()();
  await laisserPasser();
  assert.equal(enAttente.length, 2);
  while (enAttente.length) enAttente.shift()();
  assert.deepEqual(await Promise.all(premieres), ['a', 'b', 'c']);
  assert.equal(max, 2);

  // Toutes expirées : a et b occupent la garde, c sert sa dernière valeur avec son âge, sans collecte.
  maintenant = 12_000;
  a(); b();
  await laisserPasser();
  assert.equal(enAttente.length, 2);
  const servie = await avecReleves(async () => ({ valeur: await c(), entetes: entetesReleve() }));
  assert.equal(servie.valeur, 'c');
  assert.equal(servie.entetes['X-Releve-Age'], '12');
  assert.equal(enAttente.length, 2);
  assert.equal(max, 2);
  while (enAttente.length) enAttente.shift()();
});

test('« Relire maintenant » au plus une fois toutes les 5 s par source (serveur et navigateur)', async () => {
  let maintenant = 0, appels = 0;
  const lire = cacheSource(async () => ++appels, null, { duree: 60_000, horloge: () => maintenant });
  await lire();
  assert.equal(lire.relireMaintenant(), true);
  await lire();
  await lire.attendre();
  assert.equal(appels, 2);
  maintenant = 4_999;
  assert.equal(lire.relireMaintenant(), false);
  await lire();
  assert.equal(appels, 2);
  maintenant = 5_000;
  assert.equal(lire.relireMaintenant(), true);
  await lire();
  await lire.attendre();
  assert.equal(appels, 3);

  let t = 0, lectures = 0;
  const o = creerOrdonnanceur({ maintenant: () => t, reveiller() {}, minimum: () => 60_000 });
  const abonne = o.abonner('/api/essai', async () => ++lectures, () => {});
  abonne.visible(true);
  await o.verifier();
  assert.equal(lectures, 1);
  assert.equal(o.relireMaintenant('/api/essai'), true);
  await o.verifier();
  assert.equal(lectures, 2);
  t = 4_999;
  assert.equal(o.relireMaintenant('/api/essai'), false);
  await o.verifier();
  assert.equal(lectures, 2);
  t = 5_000;
  assert.equal(o.relireMaintenant('/api/essai'), true);
  await o.verifier();
  assert.equal(lectures, 3);
  assert.equal(o.relireMaintenant('/api/inconnue'), false);
});

test('démarrage décalé : les cycles des sources s’étalent sur quelques secondes, de façon stable', async () => {
  const cles = ['/api/meteo', '/api/actualites', '/admin/api/prive/conteneurs', '/admin/api/prive/service/freebox'];
  for (const cle of cles) {
    assert.equal(decalageSource(cle), decalageSource(cle));
    assert.ok(decalageSource(cle) >= 0 && decalageSource(cle) <= DECALAGE_MAX);
  }
  assert.ok(new Set(cles.map(decalageSource)).size > 1);

  let t = 0;
  const lectures = [];
  const o = creerOrdonnanceur({ maintenant: () => t, reveiller() {}, minimum: () => 5_000, decaler: (cle) => (cle === '/b' ? 2_000 : 0) });
  for (const cle of ['/a', '/b']) o.abonner(cle, async () => lectures.push([cle, t]), () => {}).visible(true);
  await o.verifier();
  t = 5_000;
  await o.verifier();
  t = 7_000;
  await o.verifier();
  // Premier rendu immédiat pour toutes, puis cycles décalés.
  assert.deepEqual(lectures, [['/a', 0], ['/b', 0], ['/a', 5_000], ['/b', 7_000]]);
});
