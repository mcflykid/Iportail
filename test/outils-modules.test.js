// Outils remis aux apps par creerModule(outils) (server/prive/outils-modules.js ; fiche #883) : refus attendus.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerOutils, creerStockageModule } from '../server/prive/outils-modules.js';
import { creerProprietaireRoute, dansRoutes, PERMISSIONS } from '../server/prive/modules.js';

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
    'sous-processus': 'sousProcessus', environnement: 'env', 'donnees-portail': 'dossierDonnees' };
  assert.deepEqual(Object.keys(attendus).sort(), [...PERMISSIONS].sort());
  for (const [permission, outil] of Object.entries(attendus)) {
    const outils = creerOutils('alpha', { permissions: [permission] }, contexte(d));
    assert.deepEqual(Object.keys(outils).sort(), ['journal', outil, 'versionPortail'].sort(), permission);
  }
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
