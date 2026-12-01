import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { viaMemoire } from './maison-http-memoire.mjs';

test('aperçu visiteur : même projection, brouillon non enregistré et frontières HTTP', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-apercu-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {} });
  t.after(() => { app.admin.close(); app.publique.close(); });
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const { csrf } = JSON.parse((await viaMemoire(app.admin, '/admin/api/etat', { headers: { cookie } })).corps);
  const chemin = '/admin/api/disposition/apercu-visiteur';
  const original = structuredClone(app.stockage.lire());
  const envoyer = (disposition, headers = {}, serveur = app.admin) => viaMemoire(serveur, chemin, {
    method: 'POST', headers: { host: '127.0.0.1:18081', 'Content-Type': 'application/json', origin: 'http://127.0.0.1:18081',
      cookie, 'X-CSRF': csrf, ...headers }, body: JSON.stringify(disposition),
  });

  assert.equal((await envoyer(original, { cookie: '' })).statut, 401);
  assert.equal((await envoyer(original, { origin: 'https://exemple.invalid' })).statut, 403);
  assert.equal((await envoyer(original, { 'X-CSRF': '' })).statut, 403);
  assert.equal((await envoyer(original, {}, app.publique)).statut, 405);
  const accueilPublic = await viaMemoire(app.publique, '/');
  assert.match(accueilPublic.entetes['content-security-policy'], /frame-ancestors 'none'/);
  assert.doesNotMatch(accueilPublic.entetes['content-security-policy'], /frame-src/);
  const cadre = '/admin/app/apercu-visiteur.html';
  assert.equal((await viaMemoire(app.admin, cadre)).statut, 401);
  assert.equal((await viaMemoire(app.publique, cadre, { headers: { cookie } })).statut, 404);
  const cadrePrive = await viaMemoire(app.admin, cadre, { headers: { cookie } });
  assert.equal(cadrePrive.statut, 200);
  assert.equal(cadrePrive.entetes['x-frame-options'], 'SAMEORIGIN');
  assert.match(cadrePrive.entetes['content-security-policy'], /frame-ancestors 'self'/);
  const publicSans = await viaMemoire(app.publique, '/api/disposition');
  const publicAvec = await viaMemoire(app.admin, '/api/disposition', { headers: { cookie } });
  const publicMemeEcoute = await viaMemoire(app.publique, '/api/disposition', { headers: { cookie } });
  assert.deepEqual(JSON.parse(publicSans.corps), JSON.parse(publicMemeEcoute.corps));
  assert.deepEqual(JSON.parse(publicSans.corps), JSON.parse(publicAvec.corps));
  const identique = await envoyer(original);
  assert.equal(identique.statut, 200);
  assert.deepEqual(JSON.parse(identique.corps), JSON.parse(publicSans.corps));

  const brouillon = structuredClone(original);
  brouillon.widgets['lampe-confidentielle'] = { type: 'prive-lumieres', label: 'Lampe fictive privée', config: {} };
  brouillon.apps['lien-confidentiel'] = { label: 'Lien fictif privé', href: 'http://192.168.10.8/', icone: '/assets/icons/portail.png' };
  brouillon.apps['lien-a-venir'] = { label: 'Lien fictif visible', href: 'https://exemple.invalid/', icone: '/assets/icons/portail.png' };
  brouillon.apps['lan-dossier-confidentiel'] = { ...brouillon.apps['lien-confidentiel'] };
  brouillon.apps['lien-dossier-visible'] = { ...brouillon.apps['lien-a-venir'] };
  brouillon.dossiers['dossier-fictif'] = { label: 'Dossier fictif', enfants: ['lien-dossier-visible', 'lan-dossier-confidentiel'] };
  brouillon.pages.push({ id: 'page-brouillon', elements: [
    { type: 'widget', id: 'lampe-confidentielle', col: 0, lig: 0, w: 4, h: 2 },
    { type: 'app', id: 'lien-confidentiel', col: 4, lig: 0, w: 1, h: 1 },
    { type: 'app', id: 'lien-a-venir', col: 5, lig: 0, w: 1, h: 1 },
    { type: 'dossier', id: 'dossier-fictif', col: 6, lig: 0, w: 1, h: 1 },
  ] });
  const resultat = await envoyer(brouillon);
  assert.equal(resultat.statut, 200);
  assert.equal(resultat.entetes['cache-control'], 'no-store');
  assert.match(resultat.corps.toString(), /Lien fictif visible/);
  assert.deepEqual(JSON.parse(resultat.corps).dossiers['dossier-fictif'].enfants, ['lien-dossier-visible']);
  assert.doesNotMatch(resultat.corps.toString(), /confidentiel|ficti[fve]+ privé|192\.168/);
  assert.equal((await envoyer({ pages: [] })).statut, 400);
  assert.deepEqual(app.stockage.lire(), original);
});
