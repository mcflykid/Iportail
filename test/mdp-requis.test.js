// Interrupteur « Demander le mot de passe » : confirmation par mot de passe, réseau privé seulement,
// refusé en production, réactivation sans mot de passe, persistance après redémarrage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { totpCode } from '../server/auth.js';

const MDP = 'un-mot-de-passe-de-test-solide';
const pas = () => Math.floor(Date.now() / 30000);
const ecoute = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)));
const post = (url, corps, extra = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(url).origin, ...extra }, body: JSON.stringify(corps) });

async function demarrer(env = {}, dossier = mkdtempSync(join(tmpdir(), 'portail-mdp-')), role = 'prive') {
  const journaux = [];
  const app = creerApplication({ dossierDonnees: dossier, env: { EXIGER_2FA: '0', ...env }, role, journal: (m) => journaux.push(m) });
  const base = await ecoute(app.admin);
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  const fin = () => { app.admin.close(); app.admin.closeAllConnections(); };
  return { app, base, code, dossier, fin };
}
async function connecter(t, extra = {}) {
  if (t.code) assert.equal((await post(t.base + '/admin/api/installer', { code: t.code, utilisateur: 'proprietaire', motDePasse: MDP }, extra)).status, 200);
  const r = await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP }, extra);
  assert.equal(r.status, 200);
  return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: (await r.json()).csrf };
}
const requis = (t, s, corps, extra = {}) => post(t.base + '/admin/api/securite/mot-de-passe-requis', corps, { cookie: s.cookie, 'x-csrf': s.csrf, ...extra });

test('couper le mot de passe : mauvais mot de passe refusé, bon accepté, puis administration ouverte et persistante', async () => {
  const t = await demarrer();
  try {
    const s = await connecter(t);
    assert.equal((await requis(t, s, { requis: false, motDePasse: 'faux' })).status, 400);
    assert.equal((await requis(t, s, { requis: 'non' })).status, 400, 'booléen obligatoire');
    assert.equal((await requis(t, s, { requis: false, motDePasse: MDP })).status, 200);
    const etat = await (await fetch(t.base + '/admin/api/etat')).json();
    assert.equal(etat.sansAuth, true); assert.equal(etat.connecte, true);
    // redémarrage : le choix persiste
    t.fin();
    const t2 = await demarrer({}, t.dossier);
    try {
      assert.equal((await (await fetch(t2.base + '/admin/api/etat')).json()).sansAuth, true);
      // réactivation sans mot de passe : une session réelle est rendue
      const r = await post(t2.base + '/admin/api/securite/mot-de-passe-requis', { requis: true }, { 'x-csrf': 'essai' });
      assert.equal(r.status, 200);
      assert.ok(r.headers.get('set-cookie'));
      const apres = await (await fetch(t2.base + '/admin/api/etat')).json();
      assert.equal(apres.sansAuth, false); assert.equal(apres.connecte, false, 'sans cookie : de nouveau fermé');
    } finally { t2.fin(); }
  } finally { rmSync(t.dossier, { recursive: true, force: true }); }
});

test('refusé et ignoré en production (COOKIE_SECURE, TRUST_PROXY) : le mot de passe reste exigé', async () => {
  for (const env of [{ COOKIE_SECURE: '1' }, { TRUST_PROXY: '1', PROXY_AUTORISES: '127.0.0.1' }]) {
    const t = await demarrer(env);
    try {
      const extra = env.COOKIE_SECURE ? { origin: 'https://' + new URL(t.base).host } : {};   // en HTTPS forcé, l'origine doit être https
      const s = await connecter(t, extra);
      const refus = await requis(t, s, { requis: false, motDePasse: MDP }, extra);
      assert.equal(refus.status, 403);
      assert.match((await refus.json()).erreur, /indisponible/, 'refus pour la bonne raison (pas un simple CSRF)');
      assert.equal(existsSync(join(t.dossier, 'sans-mot-de-passe.json')), false);
      const etat = await (await fetch(t.base + '/admin/api/etat')).json();
      assert.equal(etat.sansAuth, false); assert.equal(etat.modifiable, false);
    } finally { t.fin(); rmSync(t.dossier, { recursive: true, force: true }); }
  }
});
