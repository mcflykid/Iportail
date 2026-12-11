import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { viaMemoire } from '../../../test/maison-http-memoire.mjs';
import { lireManifestesModules } from '../../../server/prive/modules.js';

const racine = '/admin/api/prive/assistant/';
const script = '/app/modules/assistant/assistant.js';
async function portail(t, active, role = 'tout') {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'module-assistant-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const app = creerApplication({ role, dossierDonnees, modulesActifs: ['actualites', 'serveur', 'maison', ...(active ? ['assistant'] : [])],
    env: { DEV: '1' }, journal() {} });
  t.after(() => app.supervision?.arreter());
  return app;
}
const donnees = (r) => JSON.parse(r.corps);

test('module facultatif privé, droits minimaux et route réservée', () => {
  const meta = lireManifestesModules(join(import.meta.dirname, '../../..', 'modules')).get('assistant');
  assert.ok(meta);
  assert.equal(meta.portee, 'privee');
  assert.equal(meta.sessionReelle, true);
  assert.equal(meta.fiche.indispensable, false);
  assert.deepEqual(meta.permissions.toSorted(), ['coffre', 'internet', 'stockage']);
  assert.deepEqual(meta.routes, [racine]);
});

test('session, origine exacte et CSRF protègent la clé et les aperçus', async (t) => {
  const app = await portail(t, true);
  const { jeton, csrf } = app.auth.creerSession();
  const headers = { host: 'localhost', origin: 'http://localhost', cookie: app.auth.nomCookie + '=' + jeton,
    'x-csrf': csrf, 'content-type': 'application/json' };
  const faire = (action, method, corps, h = headers) => viaMemoire(app.admin, racine + action, { headers: h, method, body: JSON.stringify(corps) });
  assert.equal((await viaMemoire(app.admin, script)).statut, 401);
  assert.equal((await viaMemoire(app.admin, racine + 'etat')).statut, 401);
  for (const [action, methode] of [['cle','PUT'], ['apercu','POST'], ['envoyer','POST'], ['historique','DELETE']]) {
    assert.equal((await faire(action, methode, {}, { ...headers, cookie: '' })).statut, 401);
    assert.equal((await faire(action, methode, {}, { ...headers, origin: 'https://ailleurs.invalid' })).statut, 403);
    assert.equal((await faire(action, methode, {}, { ...headers, 'x-csrf': '' })).statut, 403);
  }
  assert.equal((await faire('cle', 'PUT', { cle: 'fictive-pour-les-tests' })).statut, 200);
  const etat = await faire('etat', 'GET');
  assert.equal(donnees(etat).moteur, 'deepseek');
  assert.doesNotMatch(String(etat.corps), /fictive-pour/);
  const disposition = donnees(await viaMemoire(app.admin, '/admin/api/disposition', { headers }));
  assert.ok(disposition.extensionsModules.assistant);
  assert.equal(disposition.extensionsModules.assistant.categorie, 'Utilitaires');
  const catalogue = donnees(await viaMemoire(app.admin, '/admin/api/prive/catalogue-apps', { headers }));
  assert.equal(catalogue.apps.find(a => a.id === 'assistant')?.iconeNative, true);
  assert.equal((await viaMemoire(app.admin, script, { headers })).statut, 200);
  assert.equal((await faire('cle', 'PUT', { cle: '' })).statut, 200);
  assert.equal(donnees(await faire('etat', 'GET')).moteur, null);
});

test('sans Assistant les trois apps restent actives et leurs actions facultatives disparaissent', async (t) => {
  const app = await portail(t, false);
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const r = donnees(await viaMemoire(app.admin, '/admin/api/disposition', { headers: { cookie } }));
  for (const id of ['actualites', 'serveur', 'maison']) assert.ok(r.modulesActifs.includes(id));
  assert.ok(!r.modulesActifs.includes('assistant'));
  assert.ok(!r.extensionsModules?.assistant);
  for (const chemin of [script, racine + 'etat']) assert.equal((await viaMemoire(app.admin, chemin, { headers: { cookie } })).statut, 404);
});

test('en rôle public ni manifeste, ni script, ni route privée', async (t) => {
  const app = await portail(t, true, 'public');
  for (const chemin of ['/api/modules','/api/disposition']) assert.doesNotMatch(String((await viaMemoire(app.publique, chemin)).corps), /"assistant"/);
  for (const chemin of [script, racine + 'etat']) assert.equal((await viaMemoire(app.publique, chemin)).statut, 404);
});
