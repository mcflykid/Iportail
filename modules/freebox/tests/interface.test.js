import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { viaMemoire } from '../../../test/maison-http-memoire.mjs';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { creerModule } from '../module.mjs';

const route = '/admin/api/prive/freebox/interface';

test('le lien Freebox OS est une redirection privée vers la configuration serveur', async t => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'freebox-interface-'));
  const app = creerApplication({ modulesActifs: ['freebox'], env: { DEV: '1', AUTH_DESACTIVEE: '1', FREEBOX_URL: 'https://box.example.test:8443' },
    dossierDonnees, journal() {} });
  t.after(async () => {
    await app.supervision.arreter();
    await app.arreterModules();
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const session = app.auth.creerSession();
  const origine = 'http://localhost:8081';
  const headers = { host: 'localhost:8081', cookie: app.auth.nomCookie + '=' + session.jeton };
  const { csrf } = app.auth.session({ headers });

  assert.equal((await viaMemoire(app.publique, route, { headers })).statut, 404);
  assert.equal((await viaMemoire(app.admin, route, { headers: { host: headers.host } })).statut, 401);
  const requete = route + '?destination=https%3A%2F%2Fautre.example.test';
  for (const method of ['GET', 'HEAD']) {
    const r = await viaMemoire(app.admin, requete, { method, headers });
    assert.equal(r.statut, 302);
    assert.equal(r.entetes.location, 'https://box.example.test:8443/');
    assert.equal(r.entetes['cache-control'], 'private, no-store');
    assert.equal(r.entetes['referrer-policy'], 'no-referrer');
  }
  const ecriture = await viaMemoire(app.admin, route, { method: 'POST',
    headers: { ...headers, origin: origine, 'x-csrf': csrf } });
  assert.equal(ecriture.statut, 405);
  assert.equal(ecriture.entetes.location, undefined);
});

test('la destination est relue et seules les adresses valides sont proposées', () => {
  let adresse;
  const module = creerModule({ lireAdresseFreebox: () => adresse });
  const servir = () => {
    let reponse;
    module.servir({ method: 'GET' }, {
      setHeader() {},
      writeHead(statut, entetes) { reponse = [statut, entetes?.Location]; },
      end() {},
    });
    return reponse;
  };
  assert.deepEqual(servir(), [302, 'http://mafreebox.freebox.fr/']);
  adresse = 'https://nouvelle-box.example.test/';
  assert.deepEqual(servir(), [302, adresse]);
  for (const valeur of ['file:///tmp/box', 'https://box.example.test/?cle=exemple', 'https://compte@box.example.test/']) {
    adresse = valeur;
    assert.deepEqual(servir(), [503, undefined]);
  }
});

test('le placement historique Freebox garde ses mesures et sa place quand le module est retiré', async t => {
  for (const actif of [true, false]) {
    const dossierDonnees = await mkdtemp(join(tmpdir(), 'widget-freebox-'));
    const app = creerApplication({ modulesActifs: ['freebox'], dossierDonnees, env: actif ? {} : { MODULES_DESACTIVES: 'freebox' }, journal() {} });
    t.after(async () => { await app.arreterModules(); await rm(dossierDonnees, { recursive: true, force: true }); });
    const headers = { cookie: app.auth.nomCookie + '=' + app.auth.creerSession().jeton };
    const reponse = await viaMemoire(app.admin, '/admin/api/disposition', { headers });
    assert.equal(reponse.statut, 200);
    const d = JSON.parse(reponse.corps);
    assert.equal(d.modulesActifs.includes('freebox'), actif);
    assert.equal(d.widgets['app-freebox'].type, 'prive-appareil');
    assert.equal(d.widgets['app-freebox'].config.appareil, 'freebox');
    const { script, feuille } = d.widgetsModules.freebox;
    for (const chemin of [script, feuille]) {
      assert.equal((await viaMemoire(app.admin, chemin, { headers })).statut, actif ? 200 : 404);
    }
  }
});
