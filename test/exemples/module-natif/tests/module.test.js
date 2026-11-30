import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { creerApplication } from '../../../../test/serveur-fixture.mjs';
import { lireManifestesModules } from '../../../../server/prive/modules.js';
import { rendreInventaire } from '../portail/inventaire.mjs';

const projet = new URL('../../../../', import.meta.url);
const exemple = new URL('../', import.meta.url);
const id = 'module-natif';
const route = '/admin/api/prive/module-natif/inventaire';
const css = '/app/modules/module-natif/inventaire.css';

async function monter(t, { installer = true, desactiver = false, role = 'tout' } = {}) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-exemple-module-'));
  const racineModules = join(dossier, 'modules');
  const serveurs = [];
  t.after(async () => {
    await Promise.all(serveurs.map(serveur => new Promise(ok => {
      serveur.close(ok);
      serveur.closeAllConnections();
    })));
    await rm(dossier, { recursive: true, force: true });
  });

  await mkdir(racineModules);
  await cp(new URL('modules/horloge/', projet), join(racineModules, 'horloge'), { recursive: true });
  if (installer) await cp(exemple, join(racineModules, id), { recursive: true });

  const app = creerApplication({
    role,
    env: { AUTH_DESACTIVEE: role === 'public' ? '0' : '1', MODULES_DESACTIVES: desactiver ? id : '' },
    racineModules,
    dossierDonnees: join(dossier, 'donnees'),
    journal() {},
  });

  async function ouvrir(serveur) {
    await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
    serveurs.push(serveur);
    const base = `http://127.0.0.1:${serveur.address().port}`;
    return (chemin, options) => fetch(base + chemin, options);
  }

  const publicLire = await ouvrir(app.publique);
  if (!app.admin) return { publicLire };

  const priveLire = await ouvrir(app.admin);
  const session = app.auth.creerSession();
  const avecSession = { headers: { cookie: `${app.auth.nomCookie}=${session.jeton}` } };
  return { priveLire, publicLire, avecSession };
}

async function catalogue(lire, chemin, options) {
  const reponse = await lire(chemin, options);
  assert.equal(reponse.status, 200);
  return (await reponse.json()).modules.sort();
}

test('le dépôt livre son exemple hors de la racine des modules découverts', () => {
  const racine = new URL('modules/', projet);
  assert.equal(lireManifestesModules(fileURLToPath(racine)).has(id), false);
});

test('le rendu traite les valeurs comme du texte', () => {
  const page = rendreInventaire({ id, nom: 'Inventaire' }, [{ nom: '<papier> & carton', quantite: 12 }]);
  assert.match(page, /&lt;papier&gt; &amp; carton/);
});

test('le module chargé exige une vraie session pour la page et le CSS, même en mode local', async t => {
  const { priveLire, publicLire, avecSession } = await monter(t);
  const cheminCatalogue = '/admin/api/prive/modules';
  assert.deepEqual(await catalogue(priveLire, cheminCatalogue), ['horloge']);
  assert.deepEqual(await catalogue(priveLire, cheminCatalogue, avecSession), ['horloge', id]);
  assert.deepEqual(await catalogue(publicLire, '/api/modules'), ['horloge']);

  for (const chemin of [route, css]) {
    assert.equal((await priveLire(chemin)).status, 401);
    assert.equal((await publicLire(chemin)).status, 404);
    assert.equal((await priveLire(chemin, avecSession)).status, 200);
  }

  const page = await priveLire(route, avecSession);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  assert.match(await page.text(), /Papier &amp; carton/);
  const entete = await priveLire(route, { ...avecSession, method: 'HEAD' });
  assert.equal(entete.status, 200);
  assert.equal(await entete.text(), '');
  const ecriture = await priveLire(route, {
    method: 'POST',
    headers: { ...avecSession.headers, origin: new URL(page.url).origin },
  });
  assert.equal(ecriture.status, 405);
  assert.equal(ecriture.headers.get('allow'), 'GET, HEAD');
  assert.equal((await priveLire(route + '/autre', avecSession)).status, 404);
  assert.equal((await priveLire('/app/modules/module-natif/inventaire.json', avecSession)).status, 404);
});

test('le rôle public seul conserve Horloge et écarte le module privé', async t => {
  const { publicLire } = await monter(t, { role: 'public' });
  assert.deepEqual(await catalogue(publicLire, '/api/modules'), ['horloge']);
  assert.equal((await publicLire(route)).status, 404);
  assert.equal((await publicLire(css)).status, 404);
});

for (const [libelle, options] of [
  ['désactivé', { desactiver: true }],
  ['omis', { installer: false }],
]) {
  test(`module ${libelle}, le socle et Horloge restent disponibles`, async t => {
    const { priveLire, publicLire, avecSession } = await monter(t, options);
    assert.deepEqual(await catalogue(priveLire, '/admin/api/prive/modules', avecSession), ['horloge']);
    assert.deepEqual(await catalogue(publicLire, '/api/modules'), ['horloge']);
    assert.equal((await priveLire(route, avecSession)).status, 404);
    assert.equal((await priveLire(css, avecSession)).status, 404);
    assert.equal((await publicLire('/health')).status, 200);
    assert.equal((await publicLire('/app/modules/horloge/horloge.js')).status, 200);
  });
}
