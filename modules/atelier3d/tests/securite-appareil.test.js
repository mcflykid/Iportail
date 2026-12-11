import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

function requete(serveur, action, method, headers = {}, corps = {}) {
  const req = Object.assign(new PassThrough(), {
    method, url: '/admin/api/prive/atelier3d/' + action, socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1', 'content-type': 'application/json', ...headers },
  });
  return new Promise(resolve => {
    const res = Object.assign(new EventEmitter(), { setHeader() {}, writeHead(code) { this.code = code; }, end() { this.emit('finish'); resolve(this.code); } });
    serveur.emit('request', req, res);
    req.end(JSON.stringify(corps));
  });
}

test('la passerelle impose origine exacte, session et CSRF avant tout prévol ou ordre', async t => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier-appareil-'));
  const app = creerApplication({ dossierDonnees, modulesActifs: ['atelier3d'], role: 'tout', journal() {},
    env: { DEV: '1', AUTH_DESACTIVEE: '1', ATELIER3D_COMMANDES: '1', ATELIER3D_PYTHON: '/python-fictif' } });
  t.after(async () => { await app.arreterModules(); await rm(dossierDonnees, { recursive: true, force: true }); });
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const valide = { cookie, origin: 'http://127.0.0.1', 'x-csrf': app.auth.session({ headers: { cookie } }).csrf };
  for (const action of ['commandes/secher/preparer', 'commandes/chauffer/preparer',
    'ace/reglages/modifier', 'historique/note', 'commandes/origine/preparer', 'commandes/deplacer/preparer',
    'commandes/liberer-moteurs/preparer', 'commandes/confirmer', 'appareil/actualiser', 'appareil/lire-ia', 'apercu-impression/actualiser']) {
    assert.equal(await requete(app.admin, action, 'POST', { origin: valide.origin }), 401, action);
    assert.equal(await requete(app.admin, action, 'POST', { ...valide, origin: 'https://exemple.invalid' }), 403, action);
    assert.equal(await requete(app.admin, action, 'POST', { ...valide, 'x-csrf': '' }), 403, action);
    assert.equal(await requete(app.admin, action, 'GET', valide), 405, action);
    assert.equal(await requete(app.admin, action, 'POST', valide, { force: true }), 400, action);
  }
  for (const action of ['fichiers-imprimante?source=usb&dossier=racine',
    'fichiers-imprimante/apercu?source=interne&ref=' + 'a'.repeat(32)]) {
    assert.equal(await requete(app.admin, action, 'POST', { origin: valide.origin }), 401, action);
    assert.equal(await requete(app.admin, action, 'POST', { ...valide, origin: 'https://exemple.invalid' }), 403, action);
    assert.equal(await requete(app.admin, action, 'POST', { ...valide, 'x-csrf': '' }), 403, action);
  }
  for (const suffixe of ['?source=lan&dossier=racine', '?source=usb&dossier=%2FProjets',
    '?source=usb&dossier=racine&path=%2F', '/apercu?source=usb&ref=racine']) {
    assert.equal(await requete(app.admin, 'fichiers-imprimante' + suffixe, 'POST', valide), 400);
  }
});
