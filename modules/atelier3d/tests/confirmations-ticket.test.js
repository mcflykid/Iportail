// #895 : les confirmations de l’Atelier n’attendent plus de mot à taper. Chaque route de confirmation garde
// la vraie session, l’origine exacte, le jeton CSRF et un corps réduit au ticket ; l’ancien mot devient un champ refusé.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

const route = '/admin/api/prive/atelier3d/';
const jeton = 'd'.repeat(32);
const CONFIRMATIONS = [
  ['commandes/confirmer', 'ARRÊTER'],
  ['commandes/confirmer', 'ÉCLAIRER'],
  ['fichiers-cloud/gestion/confirmer', 'SUPPRIMER'],
  ['fichiers-imprimante/supprimer/confirmer', 'SUPPRIMER'],
  ['imprimante/renommer', 'RENOMMER'],
  ['notifications/effacer', 'EFFACER'],
];

test('chaque confirmation exige session, origine, CSRF et le ticket seul', async t => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-ticket-'));
  const app = creerApplication({ dossierDonnees, modulesActifs: ['atelier3d'], role: 'tout', journal() {}, env: {
    DEV: '1', ATELIER3D_PYTHON: '/chemin-fictif/python', ATELIER3D_COMMANDES: '1',
  } });
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await app.arreterModules();
    await new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const admin = 'http://127.0.0.1:' + app.admin.address().port;
  const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
  const autorise = { cookie, Origin: admin, 'X-CSRF': app.auth.session({ headers: { cookie } }).csrf };
  const envoyer = (chemin, entetes, corps) => fetch(admin + route + chemin, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(corps),
  });
  for (const [chemin, ancienMot] of CONFIRMATIONS) {
    assert.equal((await envoyer(chemin, { Origin: admin }, { jeton })).status, 401, chemin + ' sans session');
    assert.equal((await envoyer(chemin, { ...autorise, Origin: 'https://exemple.invalid' }, { jeton })).status, 403,
      chemin + ' autre origine');
    assert.equal((await envoyer(chemin, { ...autorise, 'X-CSRF': 'fictif' }, { jeton })).status, 403, chemin + ' CSRF');
    for (const corps of [{}, { jeton: '/faux' }, { jeton, saisie: ancienMot }]) {
      assert.equal((await envoyer(chemin, autorise, corps)).status, 400, chemin + ' ' + JSON.stringify(corps));
    }
    // Le ticket seul passe le contrôle de forme ; sans lecteur, la suite échoue sans erreur 400.
    assert.notEqual((await envoyer(chemin, autorise, { jeton })).status, 400, chemin + ' ticket seul');
  }
});
