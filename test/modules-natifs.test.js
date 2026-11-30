import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { definirModules, moduleDisponible, redirigerElectriciteHistorique, avecEquipementsNatifs } from '../web/public/modules-apps.js';
import { appsNativesVisibles } from '../web/public/affichage.js';

const PROJET = resolve(import.meta.dirname, '..');
const IDS = ['maison', 'actualites', 'calendrier', 'fichiers', 'freebox', 'synology', 'hp'];
const ASSETS = {
  maison: ['maison.js', 'maison.css', 'maison-energie.js'],
  actualites: ['actualites.js', 'actualites-gestion.js'], calendrier: ['calendrier.js'],
  freebox: ['freebox.js', 'freebox.css'], synology: ['synology.js', 'synology.css'],
  fichiers: ['fichiers.js', 'fichiers.css'], hp: ['hp.js', 'hp.css'],
};
const ROUTES = {
  synology: '/admin/api/prive/synology/dsm',
  maison: '/admin/api/prive/maison/activite',
  actualites: '/admin/api/prive/actualites/articles', fichiers: '/admin/api/prive/fichiers/liste',
};
const ROUTES_PARTAGEES = [
  '/api/actualites', '/admin/api/prive/actualites', '/admin/api/prive/enedis',
  '/admin/api/prive/maison/energie', '/admin/api/prive/sorties?debut=2026-11-26&fin=2026-11-27',
  '/admin/api/prive/service/imprimante', '/admin/api/prive/appareil/hp',
];

async function preparerModules(dossier, { retirer = [], desactiver = [] } = {}) {
  const racine = join(dossier, 'modules');
  // Ces utilitaires sont partagés par l’hôte et le module; les garder aux chemins relatifs du dépôt rend la fixture fidèle.
  await mkdir(join(dossier, 'server', 'prive'), { recursive: true });
  await cp(join(PROJET, 'server', 'securite.js'), join(dossier, 'server', 'securite.js'));
  await cp(join(PROJET, 'server', 'prive', 'zip.js'), join(dossier, 'server', 'prive', 'zip.js'));
  await mkdir(join(dossier, 'server', 'prive', 'sources'), { recursive: true });
  for (const nom of ['natif-http.js','http.js']) await cp(join(PROJET,'server','prive','sources',nom), join(dossier,'server','prive','sources',nom));
  await mkdir(racine, { recursive: true });
  for (const id of IDS) if (!retirer.includes(id)) await cp(join(PROJET, 'modules', id), join(racine, id), {
    recursive: true, filter: (source) => !/(^|\/)(node_modules|test-results)(\/|$)/.test(source),
  });
  return { racine, env: { DEV: '1', FICHIERS_RACINE: join(dossier, 'fichiers'), MODULES_DESACTIVES: desactiver.join(',') } };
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
    { id: 'apps-privees', prive: true, elements: ['maison', 'electricite', 'fichiers', 'freebox', 'synology', 'hp'].map((id, col) => ({ type: 'systeme', id, col, lig: 0, w: 1, h: 1 })) },
  );
  return disposition;
}

test('les apps natives s’ouvrent par leurs routes et leurs assets de portée prévue', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'nx-modules-natifs-actifs-'));
  const port = await demarrer(t, dossier, { ancienneDisposition: true });
  const modules = await (await fetch(port.admin + '/admin/api/prive/modules', { headers: { cookie: port.cookie } })).json();
  for (const id of IDS) assert.ok(modules.modules.includes(id), `${id} doit être actif`);
  assert.equal(modules.modules.includes('electricite'), false, 'Électricité a été retirée du catalogue de modules');
  definirModules(modules.modules);
  assert.equal(moduleDisponible('electricite'), false, 'le rapprochement vers Maison ne recrée pas le module retiré');
  const catalogue = appsNativesVisibles({ session: true, privees: true });
  assert.ok(catalogue.some(([id]) => id === 'systeme:maison'), 'Maison reste dans la bibliothèque des apps natives');
  assert.equal(catalogue.some(([id]) => id === 'systeme:electricite'), false, 'Électricité n’est plus proposée à l’ajout');
  assert.ok(catalogue.some(([id]) => id === 'systeme:hp'), 'la HP DeskJet native reste proposée en session privée');
  assert.equal((await fetch(`${port.admin}/app/modules/electricite/electricite-app.js`, { headers: { cookie: port.cookie } })).status, 404,
    'l’ancienne app autonome n’est plus servie');

  for (const id of ['actualites', 'calendrier']) {
    for (const fichier of ASSETS[id]) {
      const reponse = await fetch(`${port.admin}/app/modules/${id}/${fichier}`);
      assert.equal(reponse.status, 200, `${id}/${fichier}`);
      assert.match(reponse.headers.get('content-type') ?? '', fichier.endsWith('.css') ? /text\/css/ : /javascript/);
    }
  }
  for (const id of ['maison', 'fichiers', 'freebox', 'synology']) for (const fichier of ASSETS[id]) {
    const reponse = await fetch(`${port.admin}/app/modules/${id}/${fichier}`, { headers: { cookie: port.cookie } });
    assert.equal(reponse.status, 200, `${id}/${fichier}`);
  }
  for (const fichier of ASSETS.hp) assert.equal((await fetch(`${port.admin}/app/modules/hp/${fichier}`, { headers: { cookie: port.cookie } })).status, 200);
  assert.equal((await fetch(`${port.admin}/app/modules/hp/hp.js`)).status, 401, 'les ressources de l’app privée HP exigent une session');
  assert.equal((await fetch(port.admin + '/admin/api/prive/appareil/hp', { headers: { cookie: port.cookie } })).status, 200);
  assert.equal((await fetch(port.admin + '/admin/api/prive/service/imprimante', { headers: { cookie: port.cookie } })).status, 200,
    'le module HP réutilise la route riche IPP du widget');
  for (const chemin of ['/imprimante', '/imprimante-api/status', '/admin/atelier3d/', '/admin/api/prive/kobra'])
    assert.equal((await fetch(port.admin + chemin, { headers: { cookie: port.cookie }, redirect: 'manual' })).status, 404);
  for (const id of ['maison', 'fichiers', 'freebox', 'synology'])
    assert.equal((await fetch(`${port.publique}/app/modules/${id}/${ASSETS[id][0]}`)).status, 404, `${id} reste privé`);
  assert.equal((await fetch(`${port.publique}/app/modules/hp/hp.js`)).status, 404, 'HP reste absent du serveur public');
  assert.equal((await fetch(port.publique + '/api/actualites')).status, 200, 'Actualités garde sa route publique');
  assert.equal((await fetch(port.admin + ROUTES.maison, { headers: { cookie: port.cookie } })).status, 200);
  assert.notEqual((await fetch(port.admin + '/admin/api/prive/enedis', { headers: { cookie: port.cookie } })).status, 404,
    'la lecture Enedis est aussi utilisée par le widget partagé');
  assert.equal((await fetch(port.admin + ROUTES.fichiers + '?chemin=', { headers: { cookie: port.cookie } })).status, 200);
  assert.notEqual((await fetch(port.admin + '/admin/api/prive/sorties?debut=2026-11-26&fin=2026-11-27', { headers: { cookie: port.cookie } })).status, 404,
    'la route Sorties reste une source partagée, indépendante de l’icône Calendrier');
});

test('une ancienne disposition conserve le seul raccourci Maison vers Énergie sans doublon ni réécriture', async () => {
  const source = JSON.parse(await readFile(join(PROJET, 'data/disposition.defaut.json'), 'utf8'));
  const ancienne = ajouterAnciennesPlaces(source);
  const avant = JSON.stringify(ancienne);
  const vue = redirigerElectriciteHistorique(ancienne);
  assert.deepEqual(JSON.stringify(ancienne), avant, 'le modèle conservé sur disque reste intact');
  assert.ok(vue.pages.some((p) => p.elements.some((e) => e.type === 'systeme' && e.id === 'maison')));
  assert.equal(vue.pages.some((p) => p.elements.some((e) => e.type === 'systeme' && e.id === 'electricite')), false,
    'le doublon historique est masqué quand Maison est déjà placée');
  const seule = { ...ancienne, dock: [], pages: ancienne.pages.map((p) => ({ ...p,
    elements: p.elements.filter((e) => e.type === 'systeme' && e.id === 'electricite'),
  })) };
  const remplacement = redirigerElectriciteHistorique(seule);
  const ancien = remplacement.pages.flatMap((p) => p.elements).find((e) => e.ancienId === 'electricite');
  assert.equal(ancien?.id, 'maison');
  assert.equal(ancien?.ongletMaison, 'Énergie');
  assert.equal(remplacement.pages.flatMap((p) => p.elements).filter((e) => e.type === 'systeme' && e.id === 'maison').length, 1,
    'un seul raccourci Maison est affiché');
});

test('désactiver une app masque son icône disponible et ses routes, sans couper les autres', async t => {
  for (const id of IDS) {
    const dossier = await mkdtemp(join(tmpdir(), `nx-module-desactive-${id}-`));
    const port = await demarrer(t, dossier, { desactiver: [id], ancienneDisposition: true });
    const fichierDisposition = join(port.donnees, 'disposition.json');
    const avant = JSON.parse(await readFile(fichierDisposition, 'utf8'));
    const etat = await (await fetch(port.admin + '/admin/api/disposition', { headers: { cookie: port.cookie } })).json();
    assert.equal(etat.modulesActifs.includes(id), false, `${id} absent du catalogue actif`);
    assert.ok(etat.pages.some(p => p.elements.some(e => e.type === 'systeme' && e.id === id)), `${id} reste dans l’ancienne disposition`);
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
      const prive = ['maison', 'fichiers'].includes(id);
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
    assert.ok(retrouve.pages.some(p => p.elements.some(e => e.type === 'systeme' && e.id === id)));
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

test('l’app HP existante devient native seulement quand le module privé est actif', () => {
  const app = { href: 'https://hp.example.test/', label: 'HP DeskJet 2700' };
  definirModules(['hp']);
  assert.equal(avecEquipementsNatifs({ apps: { hp: app } }).apps.hp.systeme, 'hp');
  assert.equal(avecEquipementsNatifs({ apps: { imprimante: app } }).apps.imprimante.systeme, 'hp');
  const autre = { ...app, label: 'Imprimante laser' };
  assert.equal(avecEquipementsNatifs({ apps: { imprimante: autre } }).apps.imprimante.systeme, undefined);
  assert.ok(appsNativesVisibles({ session: true, privees: true }).some(([id]) => id === 'systeme:hp'));
  assert.equal(appsNativesVisibles({ session: false, privees: false }).some(([id]) => id === 'systeme:hp'), false);
  definirModules([]);
  assert.deepEqual(avecEquipementsNatifs({ apps: { hp: app } }).apps.hp, app, 'le raccourci ne devient pas natif si HP est absent');
});
