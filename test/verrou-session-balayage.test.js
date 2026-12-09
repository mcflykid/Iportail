import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';

// #600 : balayage des familles de routes privées. Une session verrouillée reçoit 423 sur toutes les lectures et écritures
// privées, quelle que soit la méthode ; seuls l'état, le nombre de non lues, le déverrouillage et la déconnexion restent
// permis. Sans session, la réponse reste 401 ou 403 : le verrou ne devient jamais un indice pour un visiteur.

const PRIVEES = [
  '/admin/api/prive/acces', '/admin/api/prive/activite-tableaux', '/admin/api/prive/actualites', '/admin/api/prive/appareils-detectes',
  '/admin/api/prive/conteneurs', '/admin/api/prive/conteneurs-resume', '/admin/api/prive/diagnostic', '/admin/api/prive/enedis',
  '/admin/api/prive/freebox/details', '/admin/api/prive/hue/appairer', '/admin/api/prive/informations',
  '/admin/api/prive/journal-activite', '/admin/api/prive/journal-connexions', '/admin/api/prive/lumieres', '/admin/api/prive/lumieres/commande',
  '/admin/api/prive/machines', '/admin/api/prive/maison/energie', '/admin/api/prive/modules',
  '/admin/api/prive/recherche?q=essai', '/admin/api/prive/reseau', '/admin/api/prive/scenes/activer', '/admin/api/prive/securite/codes-secours',
  '/admin/api/prive/securite/nouveautes', '/admin/api/prive/securite/sessions', '/admin/api/prive/securite/sessions/revoquer-autres',
  '/admin/api/prive/service/appletv', '/admin/api/prive/services-supervises', '/admin/api/prive/suggestions-docker',
  '/admin/api/prive/supervision/capteurs', '/admin/api/prive/telecommande', '/admin/api/prive/coffre/exporter',
  '/admin/api/prive/notifications/centre', '/admin/api/prive/notifications/historique', '/admin/api/prive/route-inconnue',
  '/admin/api/disposition',
];
const METHODES = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

test('session verrouillée : 423 sur chaque route privée et chaque méthode, sans détail ni cache', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-verrou-balayage-'));
  const app = creerApplication({ role: 'prive', modulesActifs: ['notifications'], journal() {}, dossierDonnees: dossier, env: {} });
  const origine = await new Promise(resolve => app.admin.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + app.admin.address().port)));
  t.after(async () => {
    await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
    await app.supervision.arreter();
    await app.arreterModules();
    await rm(dossier, { recursive: true, force: true });
  });
  const session = () => {
    const { jeton } = app.auth.creerSession();
    const cookie = app.auth.nomCookie + '=' + jeton;
    return { cookie, csrf: app.auth.session({ headers: { cookie }, passif: true }).csrf };
  };
  const envoyer = (chemin, method, { cookie, csrf } = {}, origin = origine) => fetch(origine + chemin, {
    method, headers: { ...(cookie && { cookie }), ...(csrf && { 'X-CSRF': csrf }), ...(origin && { origin }),
      ...(!['GET', 'HEAD'].includes(method) && { 'Content-Type': 'application/json' }) },
    ...(!['GET', 'HEAD'].includes(method) && { body: '{}' }),
  });
  const admin = session();
  assert.equal((await envoyer('/admin/api/prive/securite/verrouiller', 'POST', admin)).status, 200);

  for (const chemin of PRIVEES) {
    for (const methode of METHODES) {
      const reponse = await envoyer(chemin, methode, admin);
      assert.equal(reponse.status, 423, `${methode} ${chemin}`);
      assert.equal(reponse.headers.get('cache-control'), 'no-store', `${methode} ${chemin}`);
      assert.equal(reponse.headers.get('set-cookie'), null, `${methode} ${chemin}`);
      if (methode !== 'HEAD') assert.deepEqual(await reponse.json(), { erreur: 'Session verrouillée' }, `${methode} ${chemin}`);
    }
    // Même verrouillée, une écriture d'une autre origine ou sans CSRF ne reçoit jamais 2xx.
    for (const [options, origin] of [[admin, 'https://ailleurs.example'], [{ cookie: admin.cookie }, origine]]) {
      const statut = (await envoyer(chemin, 'POST', options, origin)).status;
      assert.ok([403, 423].includes(statut), `POST ${chemin} → ${statut}`);
    }
  }

  // Routes d'apps désactivées (Freebox, Maison) : 404 identique avec ou sans session, avant tout traitement ; rien n'est lu.
  for (const chemin of ['/admin/api/prive/freebox/wifi', '/admin/api/prive/maison/activite']) {
    for (const options of [admin, {}]) assert.equal((await envoyer(chemin, 'GET', options)).status, 404, chemin);
  }

  // Sans session : jamais 423, quel que soit le chemin.
  for (const chemin of PRIVEES) {
    const statut = (await envoyer(chemin, 'GET')).status;
    assert.notEqual(statut, 423, chemin);
    assert.ok(statut >= 400, `${chemin} → ${statut}`);
  }

  // Routes permises pendant le verrou.
  assert.equal((await (await envoyer('/admin/api/etat', 'GET', admin)).json()).verrouillee, true);
  assert.deepEqual(await (await envoyer('/admin/api/prive/notifications/non-lues', 'GET', admin)).json(), { nonLues: 0 });
  assert.equal((await envoyer('/admin/api/prive/securite/deverrouiller', 'POST', admin)).status, 200);
  assert.equal((await envoyer('/admin/api/prive/modules', 'GET', admin)).status, 200);
  assert.equal((await envoyer('/admin/api/prive/securite/verrouiller', 'POST', admin)).status, 200);
  assert.equal((await envoyer('/admin/api/deconnexion', 'POST', admin)).status, 200);
  assert.equal((await envoyer('/admin/api/prive/modules', 'GET', admin)).status, 401);
});

test('mode local sans mot de passe : aucune session à verrouiller, et les routes de verrou refusent', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-verrou-balayage-local-'));
  const app = creerApplication({ role: 'tout', modulesActifs: [], journal() {}, dossierDonnees: dossier, env: { AUTH_DESACTIVEE: '1' } });
  const origine = await new Promise(resolve => app.admin.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + app.admin.address().port)));
  t.after(async () => {
    await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
    await app.supervision.arreter();
    await app.arreterModules();
    await rm(dossier, { recursive: true, force: true });
  });
  const etat = await (await fetch(origine + '/admin/api/etat')).json();
  assert.equal(etat.sansAuth, true);
  assert.equal(etat.verrouillee, false);
  for (const chemin of ['/admin/api/prive/securite/verrouiller', '/admin/api/prive/securite/deverrouiller']) {
    const reponse = await fetch(origine + chemin, { method: 'POST', headers: { origin: origine, 'X-CSRF': 'essai' } });
    assert.equal(reponse.status, 401, chemin);
    assert.equal(reponse.headers.get('set-cookie'), null);
  }
  // Les sessions actives exigent une vraie session même en local.
  assert.equal((await fetch(origine + '/admin/api/prive/securite/sessions')).status, 401);
});
