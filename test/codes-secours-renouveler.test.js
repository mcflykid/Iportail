// Nouveaux codes de secours depuis Réglages > Compte : vraie session, origine exacte, X-CSRF, mot de passe et code à
// 6 chiffres actuel. Les anciens codes cessent de fonctionner, les nouveaux sont affichés une fois et jamais journalisés.
// Données fictives uniquement.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { totpCode } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

const CHEMIN = '/admin/api/prive/securite/codes-secours';
const MDP = 'mot-de-passe-fictif-secours';
const pas = () => Math.floor(Date.now() / 30000);
const post = (url, corps, entetes = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...entetes }, body: JSON.stringify(corps) });

async function demarrer(t) {
  const racine = mkdtempSync(join(tmpdir(), 'iportail-secours-'));
  const journaux = [];
  const app = creerApplication({ dossierDonnees: join(racine, 'donnees'), role: 'prive', journal: (m) => journaux.push(String(m)) });
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${app.admin.address().port}`;
  t.after(async () => {
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await app.supervision?.arreter();
    await app.arreterModules?.();
    rmSync(racine, { recursive: true, force: true });
  });
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  const { totp } = await (await post(base + '/admin/api/installer', { code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP })).json();
  // Pas précédent pour l'installation : le pas actuel reste libre pour la suite (anti-rejeu).
  const confirmation = await (await post(base + '/admin/api/installer/confirmer', { code, codeTotp: totpCode(totp.secret, pas() - 1) })).json();
  const { jeton, csrf } = app.auth.creerSession();
  const admin = { cookie: `${app.auth.nomCookie}=${jeton}`, 'x-csrf': csrf, origin: base };
  return { app, base, racine, journaux, secret: totp.secret, anciens: confirmation.secours, admin };
}

const connexion = (t, secours) => post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP, code2fa: secours }, { origin: t.base });

test('le renouvellement remplace tous les anciens codes, une seule fois et sans trace des nouveaux', async (t) => {
  const e = await demarrer(t);
  // Le même code sert aux deux envois : relu à chaque fois, il changeait si le pas de 30 s basculait entre eux.
  const codeTotp = totpCode(e.secret, pas());
  const reponse = await post(e.base + CHEMIN, { motDePasse: MDP, codeTotp }, e.admin);
  assert.equal(reponse.status, 200);
  assert.equal(reponse.headers.get('cache-control'), 'private, no-store');
  const { secours } = await reponse.json();
  assert.equal(secours.length, 8);
  assert.ok(secours.every((c) => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(c)));
  assert.equal(e.app.auth.secoursRestants(), 8);
  // Rien en clair sur disque ni au journal du conteneur.
  const disque = readdirSync(join(e.racine, 'donnees'), { recursive: true }).filter((f) => /\.json$/.test(f))
    .map((f) => readFileSync(join(e.racine, 'donnees', f), 'utf8')).join('\n');
  for (const c of secours) {
    assert.ok(!disque.includes(c) && !disque.includes(c.replace('-', '')), 'code en clair sur disque');
    assert.ok(e.journaux.every((ligne) => !ligne.includes(c)), 'code au journal');
  }
  assert.ok(e.journaux.some((ligne) => ligne.includes('Nouveaux codes de secours créés')));
  // Les anciens codes ne servent plus ; un nouveau fonctionne.
  assert.equal((await connexion(e, e.anciens[0])).status, 401);
  assert.equal((await connexion(e, secours[0])).status, 200);
  // Le même code à 6 chiffres ne sert pas deux fois (anti-rejeu).
  const rejeu = await post(e.base + CHEMIN, { motDePasse: MDP, codeTotp }, e.admin);
  assert.equal(rejeu.status, 400);
});

test('refus : sans session, mauvaise origine, sans CSRF, mauvais code ou mot de passe, code de secours seul', async (t) => {
  const e = await demarrer(t);
  const corps = () => ({ motDePasse: MDP, codeTotp: totpCode(e.secret, pas()) });
  const { cookie, 'x-csrf': csrf, origin } = e.admin;
  assert.equal((await post(e.base + CHEMIN, corps(), { origin, 'x-csrf': csrf })).status, 401, 'sans session');
  assert.equal((await post(e.base + CHEMIN, corps(), { cookie, 'x-csrf': csrf, origin: 'http://intrus.invalid' })).status, 403, 'mauvaise origine');
  assert.equal((await post(e.base + CHEMIN, corps(), { cookie, 'x-csrf': csrf })).status, 403, 'sans origine');
  assert.equal((await post(e.base + CHEMIN, corps(), { cookie, origin })).status, 403, 'sans CSRF');
  assert.equal((await fetch(e.base + CHEMIN, { headers: { cookie } })).status, 405, 'lecture refusée');
  assert.equal((await post(e.base + CHEMIN, { motDePasse: MDP, codeTotp: '000000' }, e.admin)).status, 400, 'mauvais code TOTP');
  assert.equal((await post(e.base + CHEMIN, { motDePasse: 'faux-mot-de-passe', codeTotp: totpCode(e.secret, pas()) }, e.admin)).status, 400, 'mauvais mot de passe');
  assert.equal((await post(e.base + CHEMIN, { motDePasse: MDP, codeTotp: e.anciens[1] }, e.admin)).status, 400, 'code de secours refusé');
  // Aucun refus n'a touché aux codes existants.
  assert.equal(e.app.auth.secoursRestants(), 8);
  assert.equal((await connexion(e, e.anciens[2])).status, 200);
});

test('deux demandes simultanées avec le même code : une seule crée des codes (anti-rejeu)', async (t) => {
  const e = await demarrer(t);
  const corps = { motDePasse: MDP, codeTotp: totpCode(e.secret, pas()) };
  const statuts = (await Promise.all([post(e.base + CHEMIN, corps, e.admin), post(e.base + CHEMIN, corps, e.admin)])).map((r) => r.status);
  assert.deepEqual(statuts.sort(), [200, 400]);
});

test('plafond : cinq essais ratés bloquent l’adresse, même avec ensuite les bons identifiants', async (t) => {
  const e = await demarrer(t);
  for (let i = 0; i < 5; i++) assert.equal((await post(e.base + CHEMIN, { motDePasse: MDP, codeTotp: '111111' }, e.admin)).status, 400);
  assert.equal((await post(e.base + CHEMIN, { motDePasse: MDP, codeTotp: totpCode(e.secret, pas()) }, e.admin)).status, 429);
});
