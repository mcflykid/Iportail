// #869 : après une saisie réussie du mot de passe administrateur (connexion ou confirmation), les confirmations ordinaires
// ne le redemandent plus pendant 15 minutes, dans la même session seulement. La fenêtre vit côté serveur : elle disparaît
// à la déconnexion, au verrouillage et au changement de mot de passe, et ne se prolonge pas toute seule. Les actions les
// plus graves (coffre, mot de passe) exigent toujours le mot de passe. Origine exacte et CSRF restent exigés.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DUREE_CONFIRMATION_MS } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

const MDP = 'un-mot-de-passe-de-test-solide';
const CLE = 'cle-fictive-0123456789abcdef';

async function demarrer(t) {
  const dossier = mkdtempSync(join(tmpdir(), 'confirmation-'));
  const journaux = [];
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', journal: (m) => journaux.push(m),
    env: { EXIGER_2FA: '0', SONARR_URL_ORIGINES: 'http://sonarr:8989' } });
  const base = await new Promise((ok) => app.admin.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${app.admin.address().port}`)));
  t.after(async () => {
    await new Promise((r) => { app.admin.close(r); app.admin.closeAllConnections(); });
    rmSync(dossier, { recursive: true, force: true });
  });
  const post = (chemin, corps, entetes = {}) => fetch(base + chemin, { method: 'POST',
    headers: { 'content-type': 'application/json', origin: base, ...entetes }, body: JSON.stringify(corps) });
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  assert.equal((await post('/admin/api/installer', { code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP })).status, 200);
  const connecter = async () => {
    const r = await post('/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP });
    assert.equal(r.status, 200);
    return { cookie: r.headers.get('set-cookie').split(';')[0], 'x-csrf': (await r.json()).csrf };
  };
  const cle = (session, motDePasse) => post('/admin/api/prive/acces/sonarr', { champs: { cle: CLE }, ...(motDePasse && { motDePasse }) }, session);
  const restante = async (session) => (await (await fetch(base + '/admin/api/etat', { headers: { cookie: session.cookie } })).json()).confirmationRestanteMs;
  return { app, base, post, connecter, cle, restante };
}

test('15 minutes sans redemander le mot de passe après la connexion, puis de nouveau exigé', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const { connecter, cle, restante, post } = await demarrer(t);
  assert.equal(DUREE_CONFIRMATION_MS, 15 * 60 * 1000);
  const a = await connecter();
  assert.equal(await restante(a), DUREE_CONFIRMATION_MS);
  assert.equal((await cle(a)).status, 200, 'juste après la connexion');
  // La fenêtre exige toujours l’origine exacte et le jeton CSRF.
  assert.equal((await cle({ ...a, origin: 'http://autre.example.test' })).status, 403);
  assert.equal((await cle({ ...a, 'x-csrf': 'faux' })).status, 403);
  t.mock.timers.tick(DUREE_CONFIRMATION_MS - 1000);
  assert.equal((await cle(a)).status, 200, 'encore dans la fenêtre');
  // L’utiliser ne la prolonge pas.
  t.mock.timers.tick(2000);
  const refus = await cle(a);
  assert.equal(refus.status, 400, 'après 15 minutes');
  assert.equal((await refus.json()).motDePasseRequis, true);
  assert.equal(await restante(a), 0);
  // Une nouvelle saisie rouvre la fenêtre.
  assert.equal((await cle(a, MDP)).status, 200);
  assert.equal((await cle(a)).status, 200);
  // Les actions les plus graves exigent toujours le mot de passe, même dans la fenêtre.
  for (const [chemin, corps] of [['/admin/api/prive/coffre/exporter', { phrase: 'phrase-fictive-assez-longue' }],
    ['/admin/api/mot-de-passe', { nouveau: 'nouveau-mot-de-passe-fictif' }]]) {
    const r = await post(chemin, corps, a);
    assert.equal(r.status, 400, chemin);
    assert.match((await r.json()).erreur, /Mot de passe .*incorrect/, chemin);
  }
});

test('fenêtre non partagée entre deux sessions, fermée par le verrou, la déconnexion et le changement de mot de passe', async (t) => {
  const { app, connecter, cle, restante, post } = await demarrer(t);
  const a = await connecter();
  // Session créée sans saisie du mot de passe : aucune fenêtre, même si une autre session en a une.
  const { jeton } = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + jeton;
  const b = { cookie, 'x-csrf': app.auth.session({ headers: { cookie } }).csrf };
  assert.equal(await restante(b), 0);
  assert.equal((await cle(b)).status, 400, 'autre session');
  assert.equal((await cle(a)).status, 200);
  // Verrou puis déverrouillage : la fenêtre ne revient pas.
  assert.equal((await post('/admin/api/prive/securite/verrouiller', {}, a)).status, 200);
  assert.equal((await post('/admin/api/prive/securite/deverrouiller', {}, a)).status, 200);
  assert.equal((await cle(a)).status, 400, 'après le verrou');
  // Une saisie sur une autre session ne rouvre pas celle-ci.
  assert.equal((await cle(b, MDP)).status, 200);
  assert.equal((await cle(a)).status, 400);
  // Changement de mot de passe : toutes les sessions et leurs fenêtres disparaissent, la nouvelle session n’en a pas.
  const c = await post('/admin/api/mot-de-passe', { actuel: MDP, nouveau: 'nouveau-mot-de-passe-fictif' }, b);
  assert.equal(c.status, 200);
  const nouvelle = { cookie: c.headers.get('set-cookie').split(';')[0], 'x-csrf': (await c.json()).csrf };
  assert.equal((await cle(b)).status, 401);
  assert.equal((await cle(nouvelle)).status, 400, 'après le changement de mot de passe');
  assert.equal((await post('/admin/api/deconnexion', {}, nouvelle)).status, 200);
  assert.equal((await cle(nouvelle)).status, 401);
});
