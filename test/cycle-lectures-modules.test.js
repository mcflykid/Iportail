import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';
import { creerCycleVie } from '../server/application/cycle-vie.js';

test('le cycle démarre chaque module et mutualise les demandes d’arrêt', async () => {
  const traces = [];
  const service = { demarrer() {}, arreter() { return Promise.resolve(); } };
  const cycle = creerCycleVie({ env: {}, gestionnaire: () => () => {}, role: 'prive',
    modules: new Map([['exemple', { demarrer() { traces.push('début'); }, arreter() { traces.push('fin'); } }]]),
    privees: {}, annoncesLan: service, cameras: service, supervision: service, echeances: service, suiviServices: service });
  cycle.admin.emit('listening');
  await Promise.all([cycle.arreterModules(), cycle.arreterModules()]);
  assert.deepEqual(traces, ['début', 'fin']);
});

test('la source Actualités sert le chemin déclaré et le chemin historique dans le rôle public', async t => {
  const d = mkdtempSync(join(tmpdir(), 'lecture-module-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const serveur = retire => creerApplication({ role: 'public', dossierDonnees: d, env: { MODULES_DESACTIVES: retire }, journal() {} }).publique;
  const actif = serveur('');
  const chemins = ['/api/modules/actualites', '/api/actualites'];
  const reponses = await Promise.all(chemins.map(p => viaMemoire(actif, p + '?vue=app')));
  assert.equal(reponses[0].statut, 200);
  assert.deepEqual(reponses[0].corps, reponses[1].corps);
  const premier = JSON.parse(reponses[0].corps).articles[0];
  const article = await viaMemoire(actif, chemins[0] + '/article/' + premier.id);
  assert.equal(JSON.parse(article.corps).titre, premier.titre);
  const inactif = serveur('actualites');
  assert.equal((await viaMemoire(inactif, chemins[0])).statut, 404);
  assert.deepEqual(JSON.parse((await viaMemoire(inactif, chemins[1])).corps), { demo: true, elements: [] });
});

test('la disposition publique annonce l’écran et la pastille Actualités uniquement si le lecteur est actif', async t => {
  const d = mkdtempSync(join(tmpdir(), 'ecran-module-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const actif of [true, false]) {
    const app = creerApplication({ role: 'public', dossierDonnees: d, env: { MODULES_DESACTIVES: actif ? '' : 'actualites' }, journal() {} });
    const modele = JSON.parse((await viaMemoire(app.publique, '/api/disposition')).corps);
    assert.equal(modele.interfacesModules.actualites?.pastille === true, actif);
    if (actif) assert.equal((await viaMemoire(app.publique, modele.interfacesModules.actualites.script)).statut, 200);
  }
});

test('chaque instance Actualités possède un seul moteur paresseux et ne publie que ses lectures', async t => {
  const d = mkdtempSync(join(tmpdir(), 'instance-lecteur-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const { persistanceActualites } = await import('../server/prive/persistance-actualites.js');
  const { creerModule } = await import('../modules/actualites/module.mjs');
  let ouvertures = 0;
  const creer = () => creerModule({ preparerMoteur() { ouvertures++; return { persistance: persistanceActualites(d) }; } });
  const a = creer(), b = creer();
  assert.equal(ouvertures, 0);
  const [un, deux] = await Promise.all([a.ouvrirActualites(), a.ouvrirActualites()]);
  assert.ok(un?.moteur);
  assert.equal(un, deux);
  assert.deepEqual(Object.keys(await a.lecture()).sort(), ['image', 'lire', 'lister']);
  assert.notEqual(await b.ouvrirActualites(), un);
  assert.equal(ouvertures, 2);
});

test('les anciennes routes Actualités conservent leurs lectures en session et en essai local', async t => {
  const d = mkdtempSync(join(tmpdir(), 'compat-lecteur-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const racine = '/admin/api/prive/actualites/';
  const app = creerApplication({ role: 'tout', modulesActifs: ['actualites'], dossierDonnees: d, env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {} });
  const locale = { host: 'localhost' };
  const session = app.auth.creerSession();
  const connecte = { ...locale, cookie: app.auth.nomCookie + '=' + session.jeton };
  const anonymes = await viaMemoire(app.admin, racine + 'articles', { headers: locale });
  assert.equal(anonymes.statut, 200);
  assert.ok(Array.isArray(JSON.parse(anonymes.corps).articles));
  assert.equal((await viaMemoire(app.admin, racine + 'vues', { headers: locale })).statut, 401);
  assert.equal((await viaMemoire(app.admin, racine + 'vues', { headers: connecte })).statut, 200);
  assert.equal((await viaMemoire(app.admin, racine + 'vues', { headers: connecte, method: 'POST', body: '{}' })).statut, 403);
});

test('la vigilance météo démarre une seule collecte et la retire à chaque suspension', async () => {
  const { creerModule } = await import('../modules/meteo/module.mjs');
  let actives = 0, ouvertures = 0;
  const meteo = creerModule({ demarrerVigilance() {
    actives++; ouvertures++;
    return () => { actives--; };
  } });
  meteo.demarrer(); meteo.demarrer();
  assert.equal(actives, 1);
  meteo.suspendre(); meteo.arreter();
  assert.equal(actives, 0);
  meteo.demarrer();
  assert.equal(ouvertures, 2);
  meteo.arreter();
  assert.equal(actives, 0);
});

test('les deux routes météo partagent la collecte et disparaissent avec le module', async t => {
  const d = mkdtempSync(join(tmpdir(), 'lecture-meteo-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  let appels = 0;
  const serveur = retire => creerApplication({ role: 'public', dossierDonnees: d, env: { MODULES_DESACTIVES: retire },
    appelerMeteo() { appels++; return Response.json({ current: { temperature_2m: 18, weather_code: 0 } }); }, journal() {} }).publique;
  const actif = serveur(''), inactif = serveur('meteo');
  for (const chemin of ['/api/modules/meteo', '/api/meteo']) {
    const reponse = await viaMemoire(actif, chemin);
    assert.equal(reponse.statut, 200);
    assert.equal(JSON.parse(reponse.corps).temperature, 18);
    assert.equal(reponse.entetes['cache-control'], 'private, no-store');
    assert.equal((await viaMemoire(inactif, chemin)).statut, 404);
  }
  assert.equal(appels, 1);
});
