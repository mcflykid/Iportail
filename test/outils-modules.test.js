// Outils remis aux apps par creerModule(outils) (server/prive/outils-modules.js ; fiche #883) : refus attendus.
import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerOutils, creerStockageModule } from '../server/prive/outils-modules.js';
import { creerModule, creerProprietaireRoute, dansRoutes, PERMISSIONS } from '../server/prive/modules.js';
import { creerInstallationModule } from '../server/prive/installation-modules.js';

const contexte = (dossierDonnees) => ({ journal() {}, versionPortail: '0.0.0', env: { FICTIF: '1' }, dossierDonnees,
  lireValeurPrivee: (cle) => `valeur-fictive-${cle}` });

async function dossier(t) {
  const d = await mkdtemp(join(tmpdir(), 'iportail-outils-'));
  t.after(() => rm(d, { recursive: true, force: true }));
  return d;
}

test('une permission absente : l’outil correspondant est absent', async (t) => {
  const d = await dossier(t);
  const aucun = creerOutils('alpha', { permissions: [] }, contexte(d));
  assert.deepEqual(Object.keys(aucun).sort(), ['journal', 'versionPortail']);
  const attendus = { stockage: 'stockage', coffre: 'coffre', internet: 'transport', 'reseau-local': 'transport',
    'sous-processus': 'sousProcessus', 'actions-modules': null, 'installation-locale': null };
  for (const permission of ['environnement', 'donnees-portail']) {
    assert.deepEqual(Object.keys(creerOutils('alpha', { permissions: [permission] }, contexte(d))).sort(), ['journal', 'versionPortail']);
  }
  assert.deepEqual(Object.keys(attendus).sort(), [...PERMISSIONS].sort());
  for (const [permission, outil] of Object.entries(attendus)) {
    const outils = creerOutils('alpha', { permissions: [permission] }, contexte(d));
    assert.deepEqual(Object.keys(outils).sort(), ['journal', ...(outil ? [outil] : []), 'versionPortail'].sort(), permission);
  }
  assert.equal(creerOutils('atelier3d', { permissions: ['installation-locale'] }, contexte(d)).installationLocale, undefined,
    'la permission seule ne crée aucune capacité locale; l’hôte fournit le service dédié au module concerné');
});

test('les accords du socle ne valent que pour leur app et les outils déclarés', async (t) => {
  const d = await dossier(t);
  const accordsModules = new Map([['alpha', new Set(['stockage', 'coffre'])], ['beta', new Set(['sous-processus'])]]);
  const hote = { ...contexte(d), accordsModules };
  const meta = { permissions: ['stockage', 'sous-processus', 'internet', 'reseau-local'] };
  const noms = (id, ctx = hote) => Object.keys(creerOutils(id, meta, ctx)).sort();
  const base = ['journal', 'versionPortail'];
  assert.deepEqual(noms('alpha'), ['journal', 'stockage', 'versionPortail']);
  assert.deepEqual(noms('beta'), ['journal', 'sousProcessus', 'versionPortail']);
  assert.deepEqual(noms('gamma'), base);
  accordsModules.delete('alpha');
  assert.deepEqual(noms('alpha'), base);
  for (const invalide of [undefined, null, {}, new Map([['alpha', 'stockage']])]) {
    assert.deepEqual(noms('alpha', { ...hote, accordsModules: invalide }), base);
  }
});

test('le registre filtre aussi l’installation locale et réserve les noms des outils', async (t) => {
  const d = await dossier(t);
  await writeFile(join(d, 'module.mjs'), 'export function creerModule(outils) { return { noms: Object.keys(outils).sort() }; }');
  const services = { alpha: { installationLocale: {}, coffre: {}, transport: {}, propre: true } };
  const droits = new Set();
  const hote = { ...contexte(d), services, accordsModules: new Map([['alpha', droits]]) };
  const charger = permissions => creerModule('alpha', { dossier: d, permissions }, hote).noms;
  const base = ['journal', 'propre', 'versionPortail'];
  assert.deepEqual(charger(['installation-locale']), base);
  droits.add('installation-locale');
  assert.deepEqual(charger([]), base);
  assert.deepEqual(charger(['installation-locale']), ['installationLocale', ...base]);
});

test('l’installation locale ne fournit qu’un espace temporaire confiné et nettoyable', async (t) => {
  const d = await dossier(t);
  const installationLocale = creerInstallationModule(d);
  const espace = await installationLocale.creerTemporaire();
  t.after(() => espace.fermer());
  assert.equal((await espace.stat()).mode & 0o777, 0o700);
  await espace.creerDossier('mqtt');
  await espace.ecrire('mqtt/certificat.crt', 'certificat-fictif');
  assert.equal(await readFile(await espace.chemin('mqtt/certificat.crt'), 'utf8'), 'certificat-fictif');
  await assert.rejects(espace.ecrire('../hors/certificat.crt', 'secret'), { code: 'OUTIL_REFUSE' });
  const dehors = join(d, 'dehors');
  await mkdir(dehors);
  await symlink(dehors, join(await espace.chemin('mqtt'), 'lien'));
  await assert.rejects(espace.ecrire('mqtt/lien/secret.crt', 'secret'), { code: 'OUTIL_REFUSE' });
  await link(await espace.chemin('mqtt/certificat.crt'), join(dehors, 'lien-dur.crt'));
  await assert.rejects(espace.chemin('mqtt/certificat.crt'), { code: 'OUTIL_REFUSE' });
  const racine = await espace.chemin();
  await espace.fermer();
  await assert.rejects(readFile(racine), { code: 'ENOENT' });
});

test('le coffre ne lit que les clés déclarées par l’app', async (t) => {
  const { coffre } = creerOutils('alpha', { permissions: ['coffre'], cles: ['ALPHA_URL'] }, contexte(await dossier(t)));
  assert.equal(coffre.lire('ALPHA_URL'), 'valeur-fictive-ALPHA_URL');
  for (const cle of ['BETA_URL', 'alpha_url', '__proto__', undefined]) assert.throws(() => coffre.lire(cle), { code: 'OUTIL_REFUSE' }, String(cle));
});

test('le transport respecte internet et réseau local', async (t) => {
  const d = await dossier(t);
  const serveur = createServer((_req, res) => res.end('ok'));
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => serveur.close(ok)));
  const local = `http://127.0.0.1:${serveur.address().port}`;
  const appel = (permissions, options = {}) => creerOutils('alpha', { permissions }, contexte(d)).transport(local, { delai: 2000, ...options })(local + '/');
  const accordsModules = new Map([['alpha', new Set(['internet'])]]);
  const limite = creerOutils('alpha', { permissions: ['internet', 'reseau-local'] }, { ...contexte(d), accordsModules });
  await assert.rejects(limite.transport(local, { boucleLocale: true })(local + '/'), /Destination de service refusée/);
  // Avec les deux permissions, le transport garde les choix de l’app : la boucle locale répond.
  assert.equal((await appel(['internet', 'reseau-local'])).status, 200);
  assert.equal((await appel(['reseau-local'], { boucleLocale: true })).status, 200);
  // Sans « reseau-local », une adresse locale est refusée avant toute connexion, même si l’app demande la boucle locale.
  await assert.rejects(appel(['internet'], { boucleLocale: true, localeSeulement: true }), /Destination de service refusée/);
  // Sans « internet », une adresse publique est refusée avant toute connexion.
  const publique = creerOutils('alpha', { permissions: ['reseau-local'] }, contexte(d))
    .transport('http://service.exemple.test', { resoudre: async () => [{ address: '203.0.113.10', family: 4 }], publiqueSeulement: true });
  await assert.rejects(publique('http://service.exemple.test/'), /Destination de service refusée/);
});

test('le stockage écrit, relit et supprime dans DATA_DIR/modules/<id>/', async (t) => {
  const d = await dossier(t);
  const stockage = creerStockageModule(d, 'alpha');
  assert.equal(await stockage.lire('notes/a.json'), null);
  await stockage.ecrire('notes/a.json', '{"ok":true}');
  assert.equal(await readFile(join(d, 'modules', 'alpha', 'notes', 'a.json'), 'utf8'), '{"ok":true}');
  assert.equal(String(await stockage.lire('notes/a.json')), '{"ok":true}');
  assert.deepEqual(await stockage.lister('notes'), ['a.json']);
  assert.equal(await stockage.supprimer('notes/a.json'), true);
  assert.equal(await stockage.supprimer('notes/a.json'), false);
});

test('le stockage refuse tout chemin hors de son dossier, liens compris', async (t) => {
  const d = await dossier(t);
  const stockage = creerStockageModule(d, 'alpha');
  await mkdir(join(d, 'modules', 'beta'), { recursive: true });
  await writeFile(join(d, 'modules', 'beta', 'secret.json'), 'secret-fictif');
  await writeFile(join(d, 'auth.json'), 'secret-fictif');
  for (const chemin of ['../beta/secret.json', '../../auth.json', '/etc/passwd', 'a/../../beta/secret.json', './a.json', '.cache',
    'a//b', '', 'a/', 'a\\b', 'a\0b', 'x'.repeat(401), 42]) {
    await assert.rejects(stockage.ecrire(chemin, 'x'), { code: 'OUTIL_REFUSE' }, JSON.stringify(chemin));
    await assert.rejects(stockage.lire(chemin), { code: 'OUTIL_REFUSE' }, JSON.stringify(chemin));
  }
  // Lien vers l’extérieur : sur le fichier final, sur un dossier intermédiaire, et sur le dossier de l’app lui-même.
  await stockage.ecrire('vrai.json', 'ok');
  await link(join(d, 'modules', 'alpha', 'vrai.json'), join(d, 'lien-dur.json'));
  await assert.rejects(stockage.lire('vrai.json'), { code: 'OUTIL_REFUSE' });
  await symlink(join(d, 'auth.json'), join(d, 'modules', 'alpha', 'lien.json'));
  await assert.rejects(stockage.lire('lien.json'), { code: 'OUTIL_REFUSE' });
  await symlink(join(d, 'modules', 'beta'), join(d, 'modules', 'alpha', 'dossier-lien'));
  await assert.rejects(stockage.lire('dossier-lien/secret.json'), { code: 'OUTIL_REFUSE' });
  await assert.rejects(stockage.ecrire('dossier-lien/nouveau.json', 'x'), { code: 'OUTIL_REFUSE' });
  await assert.rejects(stockage.lister('dossier-lien'), { code: 'OUTIL_REFUSE' });
  const gamma = creerStockageModule(d, 'gamma');
  await symlink(join(d, 'modules', 'beta'), join(d, 'modules', 'gamma'));
  await assert.rejects(gamma.lire('secret.json'), { code: 'OUTIL_REFUSE' });
  await assert.rejects(gamma.ecrire('secret.json', 'remplace'), { code: 'OUTIL_REFUSE' });
  // Écrire à la place d’un lien remplace le lien lui-même, sans toucher à sa cible.
  await stockage.ecrire('lien.json', 'remplace');
  assert.equal(await readFile(join(d, 'auth.json'), 'utf8'), 'secret-fictif');
  assert.equal(await readFile(join(d, 'modules', 'beta', 'secret.json'), 'utf8'), 'secret-fictif');
});

test('le stockage refuse un identifiant de module qui sort de modules/', async (t) => {
  const d = await dossier(t);
  for (const id of ['../ailleurs', 'alpha/../beta', '/beta', 'alpha\\beta', '..']) {
    assert.throws(() => creerStockageModule(d, id), { code: 'OUTIL_REFUSE' }, id);
  }
  const stockage = creerStockageModule(d, 'alpha');
  await stockage.ecrire('preuve.json', 'dans-alpha');
  assert.equal(await readFile(join(d, 'modules', 'alpha', 'preuve.json'), 'utf8'), 'dans-alpha');
  await assert.rejects(readFile(join(d, 'ailleurs', 'preuve.json'), 'utf8'), { code: 'ENOENT' });
});

test('le stockage refuse une racine DATA_DIR symbolique', async (t) => {
  const d = await dossier(t);
  const alias = join(d, 'alias');
  await symlink(d, alias);
  const stockage = creerStockageModule(alias, 'alpha');
  await assert.rejects(stockage.ecrire('preuve.json', 'hors-racine'), { code: 'OUTIL_REFUSE' });
  await assert.rejects(readFile(join(d, 'modules', 'alpha', 'preuve.json'), 'utf8'), { code: 'ENOENT' });
});

test('les routes réservées : préfixe avec ou sans barre finale, le plus long l’emporte, rien hors préfixe', () => {
  assert.equal(dansRoutes(['/admin/api/prive/alpha/'], '/admin/api/prive/alpha/etat'), true);
  assert.equal(dansRoutes(['/admin/api/prive/alpha/'], '/admin/api/prive/alpha'), false);
  assert.equal(dansRoutes(['/admin/api/prive/alpha'], '/admin/api/prive/alpha'), true);
  assert.equal(dansRoutes(['/admin/api/prive/alpha'], '/admin/api/prive/alpha/etat'), true);
  assert.equal(dansRoutes(['/admin/api/prive/alpha'], '/admin/api/prive/alphabet'), false);
  assert.equal(dansRoutes([], '/admin/api/prive/alpha'), false);
  assert.equal(dansRoutes(undefined, '/admin/api/prive/alpha'), false);
  const proprietaire = creerProprietaireRoute(new Map([['alpha', { routes: ['/admin/api/prive/commun/'] }]]),
    new Map([['beta', { routes: ['/admin/api/prive/commun/beta'] }], ['gamma', {}]]));
  assert.equal(proprietaire('/admin/api/prive/commun/x'), 'alpha');
  assert.equal(proprietaire('/admin/api/prive/commun/beta/x'), 'beta');
  assert.equal(proprietaire('/admin/api/prive/autre'), null);
});

test('le coffre ne résout un secret monté que pour une clé déclarée du module', async () => {
  const appels = [];
  const coffre = creerOutils('alpha', { permissions: ['coffre'], cles: ['CLE_TEST'] }, {
    secretsMontes: new Map([['alpha', new Map([
      ['CLE_TEST', () => { appels.push('alpha'); return 'valeur-fictive'; }],
      ['AUTRE_CLE', () => { throw new Error('Résolution non autorisée'); }],
    ])]]),
  }).coffre;
  assert.throws(() => coffre.lireSecret('AUTRE_CLE'), { code: 'OUTIL_REFUSE' });
  assert.equal(await coffre.lireSecret('CLE_TEST'), 'valeur-fictive');
  assert.deepEqual(appels, ['alpha']);
});
