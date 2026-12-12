import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { ecrireCatalogueCoffre } from '../server/prive/catalogue-coffre.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerModules } from '../server/prive/modules.js';
import { definirModules, moduleDisponible, redirigerElectriciteHistorique, avecEquipementsNatifs } from '../web/public/modules-apps.js';
import { appsNativesVisibles } from '../web/public/affichage.js';

const PROJET = resolve(import.meta.dirname, '..');
const RACINE_MODULES = join(PROJET, 'modules');
const LIVRES = new Map();
for (const entree of await readdir(RACINE_MODULES, { withFileTypes: true })) {
  if (!entree.isDirectory()) continue;
  const id = entree.name;
  const contenu = await readFile(join(RACINE_MODULES, id, 'manifest.json'), 'utf8').catch(erreur => {
    if (erreur.code === 'ENOENT') return null;
    throw erreur;
  });
  if (contenu !== null) LIVRES.set(id, JSON.parse(contenu));
}
const IDS = [...LIVRES.keys()];
const ASSETS = Object.fromEntries(await Promise.all(IDS.map(async id => {
  const fichiers = await readdir(join(RACINE_MODULES, id, 'portail')).catch(erreur => {
    if (erreur.code === 'ENOENT') return [];
    throw erreur;
  });
  return [id, fichiers.filter(nom => /\.(css|js)$/.test(nom))];
})));
const ROUTES = {
  freebox: '/admin/api/prive/freebox/interface',
  synology: '/admin/api/prive/synology/dsm',
  airvpn: '/admin/api/prive/airvpn/etat',
  notifications: '/admin/api/prive/notifications/historique',
  maison: '/admin/api/prive/maison/activite',
  actualites: '/admin/api/prive/actualites/articles', fichiers: '/admin/api/prive/fichiers/liste',
};
const ROUTES_PARTAGEES = [
  '/api/actualites', '/admin/api/prive/actualites', '/admin/api/prive/enedis',
  '/admin/api/prive/maison/energie', '/admin/api/prive/sorties?debut=2026-11-26&fin=2026-11-27',
  '/admin/api/prive/service/imprimante', '/admin/api/prive/appareil/hp',
];

test('chaque manifeste livré respecte le contrat et est découvert par le registre', async () => {
  const racine = join(PROJET, 'modules');
  const attendus = new Map();
  assert.ok(LIVRES.size);
  for (const [id, manifeste] of LIVRES) {
    assert.match(id, /^[a-z][a-z0-9-]*$/);
    assert.equal(manifeste.id, id);
    assert.ok(['publique', 'privee'].includes(manifeste.portee), id);
    assert.ok(typeof manifeste.nom === 'string' && manifeste.nom.trim(), id);
    assert.ok(manifeste.sessionReelle === undefined || typeof manifeste.sessionReelle === 'boolean', id);
    attendus.set(id, { portee: manifeste.portee, sessionReelle: manifeste.sessionReelle === true });
  }
  const journal = [];
  for (const publicSeulement of [false, true]) {
    const modules = creerModules({ racine, env: {}, journal: message => journal.push(message), publicSeulement });
    const projection = new Map([...modules].map(([id, { portee, sessionReelle }]) => [id, { portee, sessionReelle }]));
    assert.deepEqual(projection, new Map([...attendus].filter(([, { portee }]) => !publicSeulement || portee === 'publique')));
  }
  assert.deepEqual(journal, []);
});

test('le registre isole les modules invalides et le rôle public ignore leur code serveur', async t => {
  const racine = await mkdtemp(join(tmpdir(), 'nx-manifestes-'));
  const instances = [];
  t.after(async () => {
    for (const { app, serveur } of instances) {
      await app.arreterModules();
      await new Promise(ok => { serveur.close(ok); serveur.closeAllConnections(); });
    }
    await rm(racine, { recursive: true, force: true });
  });
  const route = '/admin/api/prive/fixture-module';
  const journal = [];
  const modules = [
    ['a-json', '{', ''],
    ['b-id', { id: 'autre', portee: 'privee' }, ''],
    ['c-portee', { id: 'c-portee', portee: 'inconnue' }, ''],
    ['d-panne', { id: 'd-panne', contrat: 1, portee: 'privee' },
      'export function creerModule() { throw new Error("marqueur interne fictif"); }'],
    ['e-voisin', { id: 'e-voisin', contrat: 1, portee: 'privee', routes: [route] }, `
      import { writeFileSync } from 'node:fs';
      writeFileSync(new URL('./importe', import.meta.url), '');
      export function creerModule() {
        return {
          accepte: chemin => chemin === ${JSON.stringify(route)},
          servir: (_req, res) => res.end('donnee-privee-fictive'),
        };
      }`],
    ['f-public', { id: 'f-public', contrat: 1, portee: 'publique' }, `
      import { writeFileSync } from 'node:fs';
      writeFileSync(new URL('./importe', import.meta.url), '');`],
    ['g-interface', { id: 'g-interface', contrat: 1, portee: 'publique' }],
    ['h-session-invalide', { id: 'h-session-invalide', contrat: 1, portee: 'privee', sessionReelle: 'oui' }, ''],
    ['i-session', { id: 'i-session', contrat: 1, portee: 'privee', sessionReelle: true }],
    // Contrat inconnu : le module est écarté sans que son code soit lu, avec un diagnostic limité à l’identifiant.
    ['j-contrat', { id: 'j-contrat', contrat: 2, portee: 'privee' }, `
      import { writeFileSync } from 'node:fs';
      writeFileSync(new URL('./importe', import.meta.url), '');
      export function creerModule() { return { accepte: () => true, servir: (_req, res) => res.end('fuite-contrat') }; }`],
    // Route hors du préfixe déclaré : le routeur des modules ne la lui confie pas, même si le module la réclame.
    ['k-hors-prefixe', { id: 'k-hors-prefixe', contrat: 1, portee: 'privee', routes: ['/admin/api/prive/k-hors-prefixe/'] }, `
      export function creerModule() { return { accepte: () => true, servir: (_req, res) => res.end('fuite-hors-prefixe') }; }`],
    // Préfixe qui couvrirait tout un espace du socle, ou permission inconnue : le module est écarté.
    ['l-routes-socle', { id: 'l-routes-socle', contrat: 1, portee: 'privee', routes: ['/admin/api/'] }, ''],
    ['m-permission', { id: 'm-permission', contrat: 1, portee: 'privee', permissions: ['racine'] }, ''],
  ];
  for (const [id, manifeste, code] of modules) {
    const dossier = join(racine, id);
    await mkdir(join(dossier, 'portail'), { recursive: true });
    await writeFile(join(dossier, 'manifest.json'), typeof manifeste === 'string' ? manifeste : JSON.stringify(manifeste));
    await writeFile(join(dossier, 'portail', 'fixture.js'), '/* interface fictive */');
    if (code !== undefined) await writeFile(join(dossier, 'module.mjs'), code);
  }

  const dossierDonnees = join(racine, 'donnees');
  await mkdir(dossierDonnees);
  const fixture = JSON.parse(await readFile(join(PROJET, 'test/exemples/catalogue.json'), 'utf8'));
  const place = id => ({ type: 'systeme', id, col: 0, lig: 0, w: 1, h: 1 });
  fixture.pages.push(
    { id: 'public-fixture', elements: [place('g-interface')] },
    { id: 'prive-fixture', prive: true, elements: [place('i-session')] },
  );
  await writeFile(join(dossierDonnees, 'disposition.json'), JSON.stringify(fixture));

  async function ouvrir(role, env = {}) {
    const app = creerApplication({
      role, env, racineModules: racine, racineDistribution: join(racine, 'distribution-vide'), dossierDonnees,
      journal: message => journal.push(message),
    });
    const serveur = app.admin ?? app.publique;
    instances.push({ app, serveur });
    await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${serveur.address().port}`;
    return { app, origine: base, lire: (chemin, options) => fetch(base + chemin, options) };
  }

  const publicSeul = await ouvrir('public');
  assert.equal(publicSeul.app.admin, null);
  assert.deepEqual((await (await publicSeul.lire('/api/modules')).json()).modules.sort(), ['f-public', 'g-interface']);
  assert.equal((await publicSeul.lire('/app/modules/f-public/fixture.js')).status, 200);
  assert.equal((await publicSeul.lire('/app/modules/e-voisin/fixture.js')).status, 404);
  assert.equal((await publicSeul.lire('/app/modules/i-session/fixture.js')).status, 404);
  assert.equal((await publicSeul.lire(route)).status, 404);
  const projection = await (await publicSeul.lire('/api/disposition')).json();
  assert.deepEqual(projection.modulesActifs.sort(), ['f-public', 'g-interface']);
  assert.deepEqual(projection.pages.find(page => page.id === 'public-fixture').elements, [place('g-interface')]);
  assert.equal(projection.pages.some(page => page.id === 'prive-fixture'), false);
  for (const id of ['e-voisin', 'f-public'])
    await assert.rejects(readFile(join(racine, id, 'importe')), { code: 'ENOENT' });

  const prive = await ouvrir('prive', { AUTH_DESACTIVEE: '1' });
  const cheminModules = '/admin/api/prive/modules';
  const cheminDisposition = '/admin/api/disposition';
  const lireJson = async (chemin, options) => {
    const reponse = await prive.lire(chemin, options);
    assert.equal(reponse.status, 200);
    return reponse.json();
  };
  assert.equal((await lireJson('/admin/api/etat')).csrf, 'essai');
  const catalogueLocal = ['e-voisin', 'f-public', 'g-interface', 'k-hors-prefixe'];
  assert.deepEqual((await lireJson(cheminModules)).modules.sort(), catalogueLocal);
  const dispositionLocale = await lireJson(cheminDisposition);
  assert.deepEqual(dispositionLocale.modulesActifs.sort(), catalogueLocal);
  // Le modèle d’édition garde l’emplacement même quand son raccourci n’est pas disponible.
  assert.deepEqual(dispositionLocale.pages.find(page => page.id === 'prive-fixture').elements, [place('i-session')]);
  assert.equal((await prive.lire('/app/modules/i-session/fixture.js')).status, 401);
  assert.equal((await prive.lire('/app/modules/e-voisin/fixture.js')).status, 200);
  const visiteur = { headers: { cookie: 'nexus_visiteur_local=1' } };
  assert.equal((await prive.lire(cheminModules, visiteur)).status, 401);
  assert.equal((await prive.lire(cheminDisposition, visiteur)).status, 401);
  assert.equal((await prive.lire('/app/modules/e-voisin/fixture.js', visiteur)).status, 401);
  const session = prive.app.auth.creerSession();
  const options = { headers: { cookie: `${prive.app.auth.nomCookie}=${session.jeton}` } };
  const cataloguePrive = [...catalogueLocal, 'i-session'].sort();
  assert.deepEqual((await lireJson(cheminModules, options)).modules.sort(), cataloguePrive);
  assert.deepEqual((await lireJson(cheminDisposition, options)).modulesActifs.sort(), cataloguePrive);
  assert.equal((await prive.lire('/app/modules/i-session/fixture.js', options)).status, 200);
  const placementPublicInvalide = structuredClone(prive.app.stockage.lire());
  placementPublicInvalide.pages.push({ id: 'placement-invalide', elements: [place('e-voisin')] });
  const refus = prive.app.stockage.ecrire(placementPublicInvalide);
  assert.equal(refus.ok, false);
  assert.match(refus.erreurs.join(' '), /cette icône exige une page privée/);
  const suivant = structuredClone(prive.app.stockage.lire());
  suivant.pages.find(page => page.id === 'prive-fixture').elements.push({ ...place('e-voisin'), col: 1 });
  assert.equal(prive.app.stockage.ecrire(suivant).ok, true);
  assert.equal((await prive.lire(route)).status, 401);
  assert.equal(await (await prive.lire(route, options)).text(), 'donnee-privee-fictive');
  const origine = prive.origine;
  const { csrf } = await lireJson('/admin/api/etat', options);
  const ecrire = headers => prive.lire(route, { method: 'POST', headers });
  assert.equal((await ecrire({ origin: origine })).status, 401);
  assert.equal((await ecrire({ ...options.headers, 'x-csrf': csrf })).status, 403);
  assert.equal((await ecrire({ ...options.headers, origin: origine })).status, 403);
  assert.equal((await ecrire({ ...options.headers, origin: origine, 'x-csrf': 'jeton-fictif-incorrect' })).status, 403);
  assert.equal((await ecrire({ ...options.headers, origin: origine, 'x-csrf': csrf })).status, 200);
  for (const id of ['e-voisin', 'f-public']) assert.equal(await readFile(join(racine, id, 'importe'), 'utf8'), '');
  await assert.rejects(readFile(join(racine, 'j-contrat', 'importe')), { code: 'ENOENT' });
  assert.equal((await prive.lire('/app/modules/j-contrat/fixture.js', options)).status, 404);
  for (const chemin of ['/admin/api/prive/fixture-hors-prefixe', '/admin/api/prive/j-contrat/x']) {
    const reponse = await prive.lire(chemin, options);
    assert.equal(reponse.status, 404, chemin);
    assert.doesNotMatch(await reponse.text(), /fuite/);
  }
  const invalidesManifestes = ['a-json', 'b-id', 'c-portee', 'h-session-invalide', 'l-routes-socle', 'm-permission'];
  const invalides = [...invalidesManifestes, 'd-panne'];
  for (const id of invalides)
    assert.equal((await prive.lire(`/app/modules/${id}/fixture.js`, options)).status, 404);
  assert.deepEqual(journal.filter(message => message.startsWith('[modules]')).sort(), [
    ...[...invalidesManifestes, ...invalides].map(id => `[modules] Impossible de charger le module ${id}.`),
    ...['public', 'prive'].map(() => '[modules] Contrat inconnu pour le module j-contrat.'),
  ].sort());
});

async function preparerModules(dossier, { retirer = [], desactiver = [] } = {}) {
  const racine = join(dossier, 'modules');
  // Ces utilitaires sont partagés par l’hôte et le module; les garder aux chemins relatifs du dépôt rend la fixture fidèle.
  await mkdir(join(dossier, 'server', 'prive'), { recursive: true });
  for (const nom of ['securite.js', 'releve.js', 'socle.js']) await cp(join(PROJET, 'server', nom), join(dossier, 'server', nom));
  await cp(join(PROJET, 'server', 'chemins-donnees.js'), join(dossier, 'server', 'chemins-donnees.js'));
  await cp(join(PROJET, 'server', 'prive', 'coffre-materiel-atelier3d.js'),
    join(dossier, 'server', 'prive', 'coffre-materiel-atelier3d.js'));
  // Route partagée des fiches de jeu PlayStation et Xbox (leurs module.mjs l’importent).
  for (const nom of ['zip.js', 'consoles-route.js']) await cp(join(PROJET, 'server', 'prive', nom), join(dossier, 'server', 'prive', nom));
  await cp(join(PROJET, 'server', 'prive', 'fichiers-coffre.js'), join(dossier, 'server', 'prive', 'fichiers-coffre.js'));
  await cp(join(PROJET, 'server', 'prive', 'actualites-coffre.js'), join(dossier, 'server', 'prive', 'actualites-coffre.js'));
  await mkdir(join(dossier, 'server', 'stockage'), { recursive: true });
  for (const nom of ['reprise-coffre.js', 'dissociation-atelier3d.js', 'noms-documents.js']) {
    await cp(join(PROJET, 'server', 'stockage', nom), join(dossier, 'server', 'stockage', nom));
  }
  await mkdir(join(dossier, 'server', 'prive', 'sources'), { recursive: true });
  for (const nom of ['natif-http.js','http.js','destinations.js']) await cp(join(PROJET,'server','prive','sources',nom), join(dossier,'server','prive','sources',nom));
  await mkdir(join(dossier, 'server', 'sources'), { recursive: true });
  for (const nom of ['commun.js', 'annulation.js']) await cp(join(PROJET, 'server', 'sources', nom), join(dossier, 'server', 'sources', nom));
  await mkdir(join(dossier, 'server', 'medias'), { recursive: true });
  for (const nom of ['http.js', 'secret.js']) await cp(join(PROJET, 'server', 'medias', nom), join(dossier, 'server', 'medias', nom));
  await mkdir(join(dossier, 'web', 'public'), { recursive: true });
  await cp(join(PROJET, 'web', 'public', 'cadences-sources.js'), join(dossier, 'web', 'public', 'cadences-sources.js'));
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
  // Douze colonnes par rangée : au-delà, les apps passent à la rangée suivante.
  const places = ids => ids.map((id, i) => ({ type: 'systeme', id, col: i % 12, lig: Math.floor(i / 12), w: 1, h: 1 }));
  const ids = portee => IDS.filter(id => LIVRES.get(id).portee === portee);
  disposition.pages.push(
    { id: 'apps-publiques', prive: false, elements: places(ids('publique')) },
    { id: 'apps-privees', prive: true, elements: places([...ids('privee'), 'electricite']) },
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
  for (const fichier of ['hp.js', 'hp.css']) assert.equal((await fetch(`${port.admin}/app/modules/hp/${fichier}`, { headers: { cookie: port.cookie } })).status, 200);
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
  const airvpn = ROUTES.airvpn;
  assert.equal((await fetch(port.admin + airvpn)).status, 401);
  assert.equal((await fetch(port.publique + airvpn, { headers: { cookie: port.cookie } })).status, 404);
  const vpn = await fetch(port.admin + airvpn, { headers: { cookie: port.cookie } });
  assert.equal(vpn.status, 200);
  assert.equal(vpn.headers.get('cache-control'), 'private, no-store');
  assert.equal((await vpn.json()).compte.etat, 'non-configure');
  const client = await fetch(port.admin + '/admin/api/prive/airvpn/client?cible=https://exemple.test', {
    headers: { cookie: port.cookie }, redirect: 'manual',
  });
  assert.equal(client.status, 302);
  assert.equal(client.headers.get('location'), 'https://airvpn.org/client/');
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
    const enPage = etat.pages.some(p => p.elements.some(e => e.type === 'systeme' && e.id === id));
    assert.equal(enPage, id !== 'appstore', `${id} : placement de page après désactivation`);
    if (id === 'appstore') assert.equal(etat.dock.includes(id), false);
    const publique = await (await fetch(port.publique + '/api/disposition')).json();
    assert.equal(publique.modulesActifs.includes(id), false);
    assert.equal(publique.pages.some(p => p.elements.some(e => e.type === 'systeme' && e.id === id)), false);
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
    const marqueur = join(port.donnees, 'donnees-existantes.json');
    await writeFile(marqueur, '{"conserve":true}');
    const modules = await (await fetch(port.admin + '/admin/api/prive/modules', { headers: { cookie: port.cookie } })).json();
    assert.equal(modules.modules.includes(id), false);
    const publique = await (await fetch(port.publique + '/api/disposition')).json();
    assert.equal(publique.modulesActifs.includes(id), false);
    assert.equal(publique.pages.some(p => p.elements.some(e => e.type === 'systeme' && e.id === id)), false);
    assert.equal(port.app.stockage.ecrire(port.app.stockage.lire()).ok, true, 'un autre enregistrement conserve la disposition malgré le dossier absent');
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
    if (id === 'appstore') assert.deepEqual(retrouve.dock.slice(-2), ['appstore', 'reglages']);
    else assert.ok(retrouve.pages.some(p => p.elements.some(e => e.type === 'systeme' && e.id === id)));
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

test('l’Apple TV n’a plus d’icône d’app, même pour une session privée', () => {
  definirModules(['appletv', 'xbox']);
  const ids = appsNativesVisibles({ session: true, privees: true }).map(([id]) => id);
  assert.deepEqual(ids.filter((id) => /appletv|xbox/.test(id)), ['systeme:xbox']);
});

const appsPrivees = ['fichiers', 'maison', 'guide'];

async function ouvrirAvecGuide(t, env) {
  const dossier = await mkdtemp(join(tmpdir(), 'session-ressources-'));
  ecrireCatalogueCoffre(creerCoffre({ dossier, env }), dossier,
    { version: 1, rev: 1, installes: ['guide'], desactives: [], migrations: ['hp-optionnel'] });
  const app = creerApplication({ role: 'tout', dossierDonnees: dossier, env, journal() {} });
  t.after(async () => {
    await app.fermer({ ecoutes: [app.admin, app.publique] });
    await rm(dossier, { recursive: true, force: true });
  });
  const ecouter = async serveur => {
    await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
    return 'http://127.0.0.1:' + serveur.address().port;
  };
  const admin = await ecouter(app.admin);
  const publique = await ecouter(app.publique);
  const session = app.auth.creerSession();
  return { admin, publique, cookie: { cookie: app.auth.nomCookie + '=' + session.jeton } };
}

async function verifierAccesModules(base, catalogue, headers, statut) {
  const reponse = await fetch(base + catalogue, { headers });
  assert.equal(reponse.status, 200);
  const { modules } = await reponse.json();
  assert.ok(modules.includes('calendrier'));
  assert.equal((await fetch(base + '/app/modules/calendrier/calendrier.js', { headers })).status, 200);
  for (const id of appsPrivees) {
    assert.equal(modules.includes(id), statut === 200, id + ' dans le catalogue');
    const script = await fetch(base + '/app/modules/' + id + '/' + id + '.js', { headers });
    assert.equal(script.status, statut, id + ' sur ' + catalogue);
  }
}

test('la démo locale garde les ressources privées hors du catalogue et exige une session', async t => {
  const { admin } = await ouvrirAvecGuide(t, { AUTH_DESACTIVEE: '1' });
  assert.equal((await (await fetch(admin + '/admin/api/etat')).json()).sansAuth, true);
  await verifierAccesModules(admin, '/admin/api/prive/modules', {}, 401);
});

test('la session donne accès aux apps privées sur le seul serveur privé', async t => {
  const { admin, publique, cookie } = await ouvrirAvecGuide(t, {});
  for (const headers of [{}, cookie]) await verifierAccesModules(publique, '/api/modules', headers, 404);
  assert.equal((await fetch(admin + '/admin/api/prive/modules')).status, 401);
  for (const id of appsPrivees) assert.equal((await fetch(admin + '/app/modules/' + id + '/' + id + '.js')).status, 401, id);
  await verifierAccesModules(admin, '/admin/api/prive/modules', cookie, 200);
});

test('une session ne réactive pas les apps désactivées, y compris le Guide installé', async t => {
  const { admin, cookie } = await ouvrirAvecGuide(t, { MODULES_DESACTIVES: appsPrivees.join(',') });
  await verifierAccesModules(admin, '/admin/api/prive/modules', cookie, 404);
});
