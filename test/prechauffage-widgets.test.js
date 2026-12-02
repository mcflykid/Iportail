import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prechaufferWidgets } from '../server/prechauffage-widgets.js';
import { cacheSource } from '../server/sources/commun.js';
import { avecReleves, entetesReleve } from '../server/releve.js';
import { creerApplication } from './serveur-fixture.mjs';

const widget = (id) => ({ type: 'widget', id });
const page = (elements, prive = false) => ({ prive, elements });
const lecture = { type: 'lecture', config: {} };
const disque = (source) => ({ type: 'disques', config: { source } });
const appareil = (appareil, variante) => ({ type: 'prive-appareil', config: { appareil, variante } });
const disposition = (pages, widgets, piles = {}) => ({ pages, widgets, piles });
const tour = () => new Promise((ok) => setImmediate(ok));

test('le préchauffage retient les sources configurées des deux premières pages utiles de chaque portée', async () => {
  const d = disposition([
    page([widget('a'), widget('a'), widget('b'), widget('hors-accueil'), widget('non-configure')]),
    page([{ type: 'pile', id: 'suivante' }]),
    page([widget('loin')]),
    page([widget('c')], true),
  ], {
    a: lecture, b: disque('nexus'), 'hors-accueil': disque('synology'), 'non-configure': appareil('freebox'),
    loin: disque('synology'), c: appareil('freebox', 'freebox-debits'),
  }, { suivante: { widgets: ['hors-accueil', 'loin'] } });

  const demarres = [];
  let actifs = 0, maximum = 0;
  const creerLecteur = (cle) => cacheSource(async () => {
    demarres.push(cle);
    maximum = Math.max(maximum, ++actifs);
    await tour();
    actifs--;
    return { releve: cle };
  });
  const a = creerLecteur('lecture'), b = creerLecteur('disques:nexus'), c = creerLecteur('serveur:freebox');
  const disqueSuivant = creerLecteur('disques:synology');
  const sources = { cacheWidget: (nom, arg) => nom === 'lecture' ? a : arg === 'nexus' ? b : disqueSuivant };
  const privees = { cacheWidget: (nom, arg) => nom === 'serveur' && arg === 'freebox' ? c : null };

  await prechaufferWidgets({ publique: d, sources });
  assert.deepEqual(demarres, ['lecture', 'disques:nexus', 'disques:synology']);
  assert.equal(maximum, 2);
  await prechaufferWidgets({ publique: d, privee: d, sources, privees });
  assert.deepEqual(demarres, ['lecture', 'disques:nexus', 'disques:synology', 'serveur:freebox']);
});

test('une requête à froid rejoint le préchauffage et conserve le repli et les délais de réessai', async () => {
  let maintenant = 0, appels = 0, terminer;
  const lire = cacheSource(() => {
    appels++;
    return new Promise((ok, erreur) => { terminer = { ok, erreur }; });
  }, null, { duree: 100, ageMax: 1_000, horloge: () => maintenant, delaiMax: 50 });
  const d = disposition([page([widget('a')])], { a: lecture });
  const options = { publique: d, sources: { cacheWidget: () => lire } };

  const amorcage = prechaufferWidgets(options);
  const premier = lire();
  await tour();
  assert.equal(appels, 1, 'l’ouverture rejoint la collecte en vol');
  await Promise.all([assert.rejects(premier, { statut: 503, preparation: true }), pause(55)]);
  terminer.ok({ mesure: 'fictive' });
  await amorcage;
  assert.deepEqual(await lire(), { mesure: 'fictive' });
  assert.equal(appels, 1);

  maintenant = 101;
  const apresExpiration = prechaufferWidgets(options);
  await tour();
  terminer.erreur(Object.assign(new Error('panne fictive'), { reessaiMs: 200 }));
  await apresExpiration;
  await avecReleves(async () => {
    assert.deepEqual(await lire(), { mesure: 'fictive' });
    assert.equal(entetesReleve()['X-Releve-Echec'], '1');
  });
  maintenant = 300;
  await prechaufferWidgets(options);
  assert.equal(appels, 2, 'respecte le délai de reprise donné par la source');
  maintenant = 1_001;
  const panneDurable = lire();
  await tour();
  terminer.erreur(new Error('panne fictive'));
  await assert.rejects(panneDurable, { statut: 503 });
});

test('la passe privée réchauffe le cache de la route sans rendre ses données publiques', { timeout: 5_000 }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-prechauffage-prive-'));
  const fichierDefaut = join(dossier, 'modele.json');
  const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  d.widgets = { imprimante: { ...appareil('imprimante'), label: 'Imprimante fictive' } };
  d.pages = [
    { id: 'public', elements: [] },
    { id: 'prive', prive: true, elements: [{ ...widget('imprimante'), col: 0, lig: 0, w: 2, h: 2 }] },
  ];
  d.reglages.aujourdhui = [];
  await writeFile(fichierDefaut, JSON.stringify(d));
  const amorcee = Promise.withResolvers();
  let appels = 0;
  const lire = cacheSource(async () => {
    appels++;
    amorcee.resolve();
    return { etat: 'ok', valeurs: [{ libelle: 'État', valeur: 'Fictif' }] };
  });
  const lecteur = (nom, arg) => nom === 'service' && arg === 'imprimante' ? lire : null;
  const app = creerApplication({
    role: 'prive', dossierDonnees: dossier, fichierDefaut, journal() {},
    env: { DEV: '1', PRECHAUFFAGE_WIDGETS: '1' },
    sources: {},
    sourcesPrivees: { cacheWidget: lecteur, lire: (nom, arg) => lecteur(nom, arg)?.() },
    appelerHttp: async () => { throw new Error('Un appel externe est interdit dans ce test.'); },
  });
  t.after(async () => {
    app.admin.closeAllConnections();
    await app.fermer({ ecoutes: [app.admin] });
    await rm(dossier, { recursive: true, force: true });
  });
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  await amorcee.promise;
  const origine = `http://127.0.0.1:${app.admin.address().port}`;
  const chemin = origine + '/admin/api/prive/service/imprimante';
  assert.equal((await fetch(chemin)).status, 401);
  const session = app.auth.creerSession();
  const reponse = await fetch(chemin, { headers: { Cookie: app.auth.nomCookie + '=' + session.jeton } });
  assert.equal(reponse.status, 200);
  assert.equal((await reponse.json()).valeurs[0].valeur, 'Fictif');
  assert.equal(appels, 1);
});
