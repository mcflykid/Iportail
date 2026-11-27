import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { definirModules, moduleDisponible } from '../web/public/modules-apps.js';

const PROJET = resolve(import.meta.dirname, '..');
const IDS = ['maison', 'electricite', 'actualites', 'calendrier', 'fichiers', 'atelier3d', 'freebox', 'synology'];
const ASSETS = {
  maison: ['maison.js', 'maison.css'], electricite: ['electricite-app.js', 'electricite.css'],
  actualites: ['actualites.js', 'actualites-gestion.js'], calendrier: ['calendrier.js'],
  freebox: ['freebox.js', 'freebox.css'], synology: ['synology.js', 'synology.css'],
  fichiers: ['fichiers.js', 'fichiers.css'], atelier3d: ['atelier3d.js'],
};
const ROUTES = {
  synology: '/admin/api/prive/synology/dsm',
  maison: '/admin/api/prive/maison/activite',
  actualites: '/admin/api/prive/actualites/articles', fichiers: '/admin/api/prive/fichiers/liste', atelier3d: '/imprimante',
};
const ROUTES_PARTAGEES = [
  '/api/actualites', '/admin/api/prive/actualites', '/admin/api/prive/enedis',
  '/admin/api/prive/maison/energie', '/admin/api/prive/sorties?debut=2026-11-26&fin=2026-11-27',
];

async function preparerModules(dossier, { retirer = [], desactiver = [] } = {}) {
  const racine = join(dossier, 'modules');
  // Ces utilitaires sont partagés par l’hôte et le module; les garder aux chemins relatifs du dépôt rend la fixture fidèle.
  await mkdir(join(dossier, 'server', 'prive'), { recursive: true });
  await cp(join(PROJET, 'server', 'securite.js'), join(dossier, 'server', 'securite.js'));
  await cp(join(PROJET, 'server', 'prive', 'zip.js'), join(dossier, 'server', 'prive', 'zip.js'));
  await mkdir(racine, { recursive: true });
  for (const id of IDS) if (!retirer.includes(id)) await cp(join(PROJET, 'modules', id), join(racine, id), { recursive: true });
  return { racine, env: { DEV: '1', ATELIER3D_MODE: 'demo', FICHIERS_RACINE: join(dossier, 'fichiers'), MODULES_DESACTIVES: desactiver.join(',') } };
}

async function demarrer(t, dossier, options = {}) {
  const donnees = join(dossier, 'donnees');
  await mkdir(join(dossier, 'fichiers'), { recursive: true });
  await mkdir(donnees, { recursive: true });
  const config = await preparerModules(dossier, options);
  if (options.ancienneDisposition) {
    const source = JSON.parse(await readFile(join(PROJET, 'data/disposition.defaut.json'), 'utf8'));
    await writeFile(join(donnees, 'disposition.json'), JSON.stringify(ajouterAnciennesPlaces(source)));
  }
  const app = creerApplication({ role: 'tout', env: config.env, racineModules: config.racine, dossierDonnees: donnees, journal() {} });
  for (const serveur of [app.publique, app.admin]) await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await app.arreterModules();
    await Promise.all([app.publique, app.admin].map(s => new Promise(ok => { s.close(ok); s.closeAllConnections(); })));
    await rm(dossier, { recursive: true, force: true });
  });
  const session = app.auth.creerSession();
  return {
    app, dossier, donnees,
    publique: `http://127.0.0.1:${app.publique.address().port}`,
    admin: `http://127.0.0.1:${app.admin.address().port}`,
    cookie: `${app.auth.nomCookie}=${session.jeton}`,
  };
}

function ajouterAnciennesPlaces(disposition) {
  disposition.pages.push(
    { id: 'apps-publiques', prive: false, elements: ['actualites', 'calendrier'].map((id, col) => ({ type: 'systeme', id, col, lig: 0, w: 1, h: 1 })) },
    { id: 'apps-privees', prive: true, elements: ['maison', 'electricite', 'fichiers', 'freebox', 'synology'].map((id, col) => ({ type: 'systeme', id, col, lig: 0, w: 1, h: 1 })) },
  );
  return disposition;
}

test('les apps natives s’ouvrent par leurs routes et leurs assets de portée prévue', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'nx-modules-natifs-actifs-'));
  const port = await demarrer(t, dossier, { ancienneDisposition: true });
  const modules = await (await fetch(port.admin + '/admin/api/prive/modules', { headers: { cookie: port.cookie } })).json();
  for (const id of IDS) assert.ok(modules.modules.includes(id), `${id} doit être actif`);

  for (const id of ['actualites', 'calendrier']) {
    for (const fichier of ASSETS[id]) {
      const reponse = await fetch(`${port.admin}/app/modules/${id}/${fichier}`);
      assert.equal(reponse.status, 200, `${id}/${fichier}`);
      assert.match(reponse.headers.get('content-type') ?? '', fichier.endsWith('.css') ? /text\/css/ : /javascript/);
    }
  }
  for (const id of ['maison', 'electricite', 'fichiers', 'freebox', 'synology']) for (const fichier of ASSETS[id]) {
    const reponse = await fetch(`${port.admin}/app/modules/${id}/${fichier}`, { headers: { cookie: port.cookie } });
    assert.equal(reponse.status, 200, `${id}/${fichier}`);
  }
  for (const fichier of ASSETS.atelier3d) {
    const reponse = await fetch(`${port.admin}/app/modules/atelier3d/${fichier}`, { headers: { cookie: port.cookie } });
    assert.equal(reponse.status, 200, `atelier3d/${fichier}`);
  }
  assert.equal((await fetch(port.admin + '/imprimante', { redirect: 'manual' })).status, 303, 'le raccourci historique ouvre Atelier 3D');
  for (const id of ['maison', 'electricite', 'fichiers', 'atelier3d', 'freebox', 'synology'])
    assert.equal((await fetch(`${port.publique}/app/modules/${id}/${ASSETS[id][0]}`)).status, 404, `${id} reste privé`);
  assert.equal((await fetch(port.publique + '/api/actualites')).status, 200, 'Actualités garde sa route publique');
  assert.equal((await fetch(port.admin + ROUTES.maison, { headers: { cookie: port.cookie } })).status, 200);
  assert.notEqual((await fetch(port.admin + '/admin/api/prive/enedis', { headers: { cookie: port.cookie } })).status, 404,
    'la lecture Enedis est aussi utilisée par le widget partagé');
  assert.equal((await fetch(port.admin + ROUTES.fichiers + '?chemin=', { headers: { cookie: port.cookie } })).status, 200);
  assert.notEqual((await fetch(port.admin + '/admin/api/prive/sorties?debut=2026-11-26&fin=2026-11-27', { headers: { cookie: port.cookie } })).status, 404,
    'la route Sorties reste une source partagée, indépendante de l’icône Calendrier');
});

test('désactiver une app masque son icône disponible et ses routes, sans couper les autres', async t => {
  for (const id of IDS) {
    const dossier = await mkdtemp(join(tmpdir(), `nx-module-desactive-${id}-`));
    const port = await demarrer(t, dossier, { desactiver: [id], ancienneDisposition: true });
    const fichierDisposition = join(port.donnees, 'disposition.json');
    const avant = JSON.parse(await readFile(fichierDisposition, 'utf8'));
    const etat = await (await fetch(port.admin + '/admin/api/disposition', { headers: { cookie: port.cookie } })).json();
    assert.equal(etat.modulesActifs.includes(id), false, `${id} absent du catalogue actif`);
    if (id !== 'atelier3d') assert.ok(etat.pages.some(p => p.elements.some(e => e.type === 'systeme' && e.id === id)), `${id} reste dans l’ancienne disposition`);
    const api = ROUTES[id];
    if (api) assert.equal((await fetch(port.admin + api, { headers: { cookie: port.cookie } })).status, 404, `${id} API historique désactivée`);
    for (const route of ROUTES_PARTAGEES) {
      const reponse = await fetch(port.admin + route, { headers: { cookie: port.cookie } });
      assert.notEqual(reponse.status, 404, `${id} désactivée ne coupe pas la source partagée ${route}`);
      if (id === 'actualites' && route === '/api/actualites') {
        assert.equal(reponse.status, 200);
        assert.deepEqual(await reponse.json(), { demo: true, elements: [] }, 'sans module, le widget public reçoit une liste vide au lieu d’importer son code');
      }
    }
    for (const fichier of ASSETS[id]) {
      const prive = ['maison', 'electricite', 'fichiers'].includes(id);
      const reponse = await fetch(`${port.admin}/app/modules/${id}/${fichier}`, prive ? { headers: { cookie: port.cookie } } : {});
      assert.equal(reponse.status, 404, `${id}/${fichier} désactivé`);
    }
    for (const autre of IDS.filter(x => x !== id)) assert.ok(etat.modulesActifs.includes(autre), `${autre} reste indépendant`);
    assert.deepEqual(JSON.parse(await readFile(fichierDisposition, 'utf8')), avant, 'la disposition enregistrée n’est pas réécrite');
  }
});

test('un dossier de module physiquement absent ne démarre pas, et son retrait conserve données et placements', async t => {
  for (const id of IDS) {
    const dossier = await mkdtemp(join(tmpdir(), `nx-module-absent-${id}-`));
    const port = await demarrer(t, dossier, { retirer: [id], ancienneDisposition: true });
    const fichierDisposition = join(port.donnees, 'disposition.json');
    const marqueur = join(port.donnees, 'donnees-existantes.json');
    await writeFile(marqueur, '{"conserve":true}');
    const modules = await (await fetch(port.admin + '/admin/api/prive/modules', { headers: { cookie: port.cookie } })).json();
    assert.equal(modules.modules.includes(id), false);
    const api = ROUTES[id];
    if (api) assert.equal((await fetch(port.admin + api, { headers: { cookie: port.cookie } })).status, 404);
    for (const route of ROUTES_PARTAGEES) {
      const reponse = await fetch(port.admin + route, { headers: { cookie: port.cookie } });
      assert.notEqual(reponse.status, 404, `${id} retirée ne coupe pas la source partagée ${route}`);
      if (id === 'actualites' && route === '/api/actualites') {
        assert.equal(reponse.status, 200);
        assert.deepEqual(await reponse.json(), { demo: true, elements: [] }, 'sans module, le widget public reçoit une liste vide au lieu d’importer son code');
      }
    }
    for (const fichier of ASSETS[id]) assert.equal((await fetch(`${port.admin}/app/modules/${id}/${fichier}`, { headers: { cookie: port.cookie } })).status, 404);

    // Réactivation avec le même dossier de données : mêmes places et même contenu conservé.
    const config = await preparerModules(dossier);
    const redemarre = creerApplication({ role: 'tout', env: config.env, racineModules: config.racine, dossierDonnees: port.donnees, journal() {} });
    await new Promise(ok => redemarre.admin.listen(0, '127.0.0.1', ok));
    t.after(async () => { await redemarre.arreterModules(); await new Promise(ok => { redemarre.admin.close(ok); redemarre.admin.closeAllConnections(); }); });
    const cookie = `${redemarre.auth.nomCookie}=${redemarre.auth.creerSession().jeton}`;
    const urlAdmin = `http://127.0.0.1:${redemarre.admin.address().port}`;
    const retrouve = await (await fetch(urlAdmin + '/admin/api/disposition', { headers: { cookie } })).json();
    assert.ok(retrouve.modulesActifs.includes(id));
    if (id !== 'atelier3d') assert.ok(retrouve.pages.some(p => p.elements.some(e => e.type === 'systeme' && e.id === id)));
    assert.equal(await readFile(marqueur, 'utf8'), '{"conserve":true}');
    await redemarre.arreterModules();
    await new Promise(ok => { redemarre.admin.close(ok); redemarre.admin.closeAllConnections(); });
  }
});

test('Réglages reste disponible dans le socle même si toutes les apps sont désactivées', () => {
  definirModules([]);
  assert.equal(moduleDisponible('reglages'), true);
  assert.equal(moduleDisponible('maison'), false);
});
