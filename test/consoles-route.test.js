// Route de la fiche d’un jeu de console (#877, #844) : session réelle, lecture seule, identifiant validé, retrait du module.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerApplication } from './serveur-fixture.mjs';

async function montage(t, env = {}) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-consoles-'));
  const demandes = [];
  const sources = creerSourcesPrivees({ env: {} });
  sources.lireJeuConsole = async (nom, cle) => {
    demandes.push([nom, cle]);
    if (cle === '503') throw new Error('jeton-fictif https://titlehub.xboxlive.com');
    return cle === '404' ? null : { elements: [{ titre: 'Premier podium', obtenu: true }], secret: 'non transmis' };
  };
  const app = creerApplication({ dossierDonnees: dossier, sourcesPrivees: sources, modulesActifs: ['xbox', 'playstation', 'notifications'],
    env: { SUPERVISION_ACTIVE: '0', ...env } });
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  t.after(async () => {
    app.admin.closeAllConnections();
    await new Promise((fin) => app.admin.close(fin));
    await app.arreterModules?.();
    await rm(dossier, { recursive: true, force: true });
  });
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  const appeler = (chemin, { avecSession = true, ...options } = {}) => fetch(origine + chemin, { ...options, headers: { ...(avecSession && { cookie }), ...options.headers } });
  return { appeler, demandes, origine, csrf };
}

test('la fiche d’un jeu exige une vraie session et reste en lecture seule', async (t) => {
  const { appeler, demandes, origine, csrf } = await montage(t);
  assert.equal((await appeler('/admin/api/prive/xbox/jeu/1000', { avecSession: false })).status, 401);
  const r = await appeler('/admin/api/prive/xbox/jeu/1000');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await r.json(), { elements: [{ titre: 'Premier podium', obtenu: true }] });
  const ps = await appeler('/admin/api/prive/playstation/jeu/NPWR12345_00');
  assert.equal(ps.status, 200);
  // Écriture refusée, même avec origine exacte et jeton CSRF.
  for (const method of ['POST', 'DELETE']) {
    assert.equal((await appeler('/admin/api/prive/xbox/jeu/1000', { method })).status, 403, method);
    assert.equal((await appeler('/admin/api/prive/xbox/jeu/1000', { method, headers: { origin: origine, 'x-csrf': csrf } })).status, 405, method);
  }
  assert.deepEqual(demandes, [['xbox', '1000'], ['playstation', 'NPWR12345_00']]);
});

test('un identifiant mal formé est refusé sans interroger la source ; une panne ne révèle rien', async (t) => {
  const { appeler, demandes } = await montage(t);
  for (const chemin of ['/admin/api/prive/xbox/jeu/NPWR12345_00', '/admin/api/prive/playstation/jeu/1000', '/admin/api/prive/xbox/jeu/12345678901',
    '/admin/api/prive/xbox/jeu/1000%2F..', '/admin/api/prive/xbox/jeu/xuid(1)', '/admin/api/prive/playstation/jeu/NPWR12345_00/x']) {
    assert.equal((await appeler(chemin)).status, 404, chemin);
  }
  assert.deepEqual(demandes, []);
  assert.equal((await appeler('/admin/api/prive/xbox/jeu/404')).status, 404);
  const panne = await appeler('/admin/api/prive/xbox/jeu/503');
  assert.equal(panne.status, 503);
  assert.doesNotMatch(await panne.text(), /jeton|https?:/);
});

test('module désactivé : la fiche disparaît, l’autre console répond encore', async (t) => {
  const { appeler, demandes } = await montage(t, { MODULES_DESACTIVES: 'xbox' });
  assert.equal((await appeler('/admin/api/prive/xbox/jeu/1000')).status, 404);
  assert.equal((await appeler('/app/modules/xbox/xbox.js')).status, 404);
  assert.equal((await appeler('/admin/api/prive/playstation/jeu/NPWR12345_00')).status, 200);
  assert.deepEqual(demandes, [['playstation', 'NPWR12345_00']]);
});
