import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { creerApplication } from './serveur-fixture.mjs';
import { acces, simuler } from './appletv-simulation.js';

// Traverse les véritables gestionnaires HTTP en mémoire, sans ouvrir de port.
function appeler(serveur, url, { method = 'GET', headers = {}, corps } = {}) {
  const requete = new PassThrough();
  Object.assign(requete, { method, url, socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1', ...(corps === undefined ? {} : { 'content-type': 'application/json' }), ...headers } });
  return new Promise((resolve) => {
    const entetes = {};
    let statut;
    const reponse = {
      setHeader(nom, v) { entetes[nom.toLowerCase()] = v; },
      writeHead(code, ceux = {}) { statut = code; for (const [nom, v] of Object.entries(ceux)) this.setHeader(nom, v); },
      end(contenu) { this.writableEnded = true; resolve({ statut, entetes, donnees: contenu ? JSON.parse(contenu.toString()) : null }); },
    };
    serveur.emit('request', requete, reponse);
    requete.end(corps === undefined ? undefined : JSON.stringify(corps));
  });
}

test('la lecture Apple TV exige une session et reste hors du public (les commandes passent par /admin/api/prive/telecommande)', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'appletv-http-'));
  t.after(() => rm(dossierDonnees, { recursive: true, force: true }));
  const journaux = [];
  const { connecter } = simuler();
  const app = creerApplication({ dossierDonnees, env: { EXIGER_2FA: '0', DEV: '1', ...acces },
    connecterAppleTv: connecter, journal: (m) => journaux.push(m) });
  const post = (url, corps, headers, serveur = app.admin) => appeler(serveur, url, { method: 'POST', corps, headers });
  const lecture = '/admin/api/prive/service/appletv';
  assert.equal((await appeler(app.publique, lecture)).statut, 404);
  assert.equal((await appeler(app.admin, lecture)).statut, 401);
  const disposition = (await appeler(app.publique, '/api/disposition')).donnees;
  assert.ok(!Object.values(disposition.widgets).some((w) => w.config?.appareil === 'appletv'));
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  const connexion = { utilisateur: 'proprietaire', motDePasse: 'mot-de-passe-fictif-123' };
  assert.equal((await post('/admin/api/installer', { ...connexion, code, confirmationMotDePasse: connexion.motDePasse })).statut, 200);
  const auth = await post('/admin/api/connexion', connexion);
  assert.equal(auth.statut, 200);
  const cookie = [].concat(auth.entetes['set-cookie'])[0].split(';')[0], csrf = auth.donnees.csrf;
  const headers = { cookie, 'x-csrf': csrf };
  const resultat = await appeler(app.admin, lecture, { headers });
  assert.equal(resultat.statut, 200);
  assert.equal(resultat.entetes['cache-control'], 'no-store');
  assert.equal(resultat.donnees.telecommande, true);
  assert.deepEqual(resultat.donnees.valeurs, [{ libelle: 'État', valeur: 'Allumée' }]);
  for (const secret of Object.values(acces)) {
    assert.ok(!JSON.stringify(resultat.donnees).includes(secret));
    assert.ok(!journaux.join('\n').includes(secret));
  }
});
