// Sécurité de la partie privée exposée sur Internet : double authentification, rejeu, codes de secours,
// adresse réelle du visiteur derrière Cloudflare, cookie __Host-, HSTS, journal des accès.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { totpCode } from '../server/auth.js';

const MDP = 'un-mot-de-passe-de-test-solide';
const pas = () => Math.floor(Date.now() / 30000);
const ecoute = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)));
const post = (url, corps, extra = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(corps) });

async function demarrer(env = {}, { avecPartages = false } = {}) {
  const baseTemporaire = mkdtempSync(join(tmpdir(), 'portail-2fa-'));
  const dossier = join(baseTemporaire, 'donnees');
  if (avecPartages) env.FICHIERS_RACINE = mkdtempSync(join(baseTemporaire, 'partages-'));
  const journaux = [];
  const app = creerApplication({ ...(avecPartages ? { modulesActifs: ['fichiers'] } : {}), dossierDonnees: dossier, env, role: 'prive', journal: (m) => journaux.push(m) });
  const base = await ecoute(app.admin);
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  const fin = () => { app.admin.close(); app.admin.closeAllConnections(); rmSync(baseTemporaire, { recursive: true, force: true }); };
  return { app, base, code, dossier, journaux, fin };
}

async function installer(t, entetes = {}) {
  const a = await post(t.base + '/admin/api/installer', { code: t.code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP }, entetes);
  assert.equal(a.status, 200);
  const { totp } = await a.json();
  const b = await post(t.base + '/admin/api/installer/confirmer', { code: t.code, codeTotp: totpCode(totp.secret, pas()) }, entetes);
  assert.equal(b.status, 200);
  return { secret: totp.secret, secours: (await b.json()).secours };
}

test('une confirmation absente ou différente empêche la création du premier compte', async () => {
  const t = await demarrer();
  const identifiants = { code: t.code, utilisateur: 'proprietaire', motDePasse: MDP };
  try {
    for (const confirmation of [undefined, MDP + ' ']) {
      const r = await post(t.base + '/admin/api/installer', { ...identifiants, confirmationMotDePasse: confirmation });
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), { erreur: 'Les mots de passe ne correspondent pas' });
      assert.equal((await (await fetch(t.base + '/admin/api/etat')).json()).configure, false);
    }
    const r = await post(t.base + '/admin/api/installer', { ...identifiants, confirmationMotDePasse: MDP });
    assert.equal(r.status, 200);
    assert.ok((await r.json()).totp);
    assert.ok(t.journaux.every(ligne => !ligne.includes(MDP)));
  } finally { t.fin(); }
});

test('installation en deux étapes : mot de passe puis code TOTP, avec codes de secours', async () => {
  const t = await demarrer();
  try {
    assert.equal((await post(t.base + '/admin/api/installer', { code: 'AAAA-AAAA', utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP })).status, 400, 'mauvais code d’installation');
    const a = await (await post(t.base + '/admin/api/installer', { code: t.code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP })).json();
    assert.match(a.totp.secret, /^[A-Z2-7]{32}$/);
    assert.match(a.totp.uri, /^otpauth:\/\/totp\//);
    let etat = await (await fetch(t.base + '/admin/api/etat')).json();
    assert.equal(etat.configure, false, 'pas configuré tant que le TOTP n’est pas confirmé');
    assert.equal((await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP, code2fa: totpCode(a.totp.secret, pas()) })).status, 401, 'connexion impossible avant la confirmation');
    assert.equal((await post(t.base + '/admin/api/installer/confirmer', { code: t.code, codeTotp: '000000' })).status, 400, 'mauvais code TOTP');
    const c = await (await post(t.base + '/admin/api/installer/confirmer', { code: t.code, codeTotp: totpCode(a.totp.secret, pas()) })).json();
    assert.equal(c.secours.length, 8);
    assert.ok(c.secours.every((x) => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(x)));
    etat = await (await fetch(t.base + '/admin/api/etat')).json();
    assert.equal(etat.configure, true);
    assert.equal(existsSync(join(t.dossier, 'auth.json')), false);
    const stocke = readFileSync(join(t.dossier, 'coffre.json'), 'utf8');
    assert.ok(!stocke.includes(a.totp.secret));
    for (const x of c.secours) assert.ok(!stocke.includes(x), 'codes de secours stockés hachés');
    assert.ok(!stocke.includes(MDP));
  } finally { t.fin(); }
});

test('connexion : le mot de passe seul ne suffit pas ; le code TOTP ne se rejoue pas ; message identique', async () => {
  const t = await demarrer();
  try {
    const { secret } = await installer(t);
    const sans = await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP });
    assert.equal(sans.status, 401);
    const mauvaisMdp = await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux', code2fa: totpCode(secret, pas() + 1) });
    assert.equal(mauvaisMdp.status, 401);
    assert.equal((await sans.json()).erreur, (await mauvaisMdp.json()).erreur, 'même message : on ne révèle pas quel élément est faux');
    const code = totpCode(secret, pas() + 1);                       // pas suivant : accepté (tolérance) et postérieur à la confirmation
    assert.equal((await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP, code2fa: code })).status, 200);
    assert.equal((await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP, code2fa: code })).status, 401, 'rejeu du même code refusé');
  } finally { t.fin(); }
});

test('codes de secours : usage unique', async () => {
  const t = await demarrer();
  try {
    const { secours } = await installer(t);
    assert.equal((await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP, code2fa: secours[0] })).status, 200);
    assert.equal((await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP, code2fa: secours[0] })).status, 401, 'déjà utilisé');
    assert.equal((await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux', code2fa: secours[1] })).status, 401, 'mauvais mot de passe : le code de secours n’est pas consommé');
    assert.equal((await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP, code2fa: secours[1] })).status, 200);
  } finally { t.fin(); }
});

test('derrière Cloudflare : la limite d’essais suit l’adresse réelle, et seulement si TRUST_PROXY=1', async () => {
  const t = await demarrer({ TRUST_PROXY: '1', PROXY_AUTORISES: '127.0.0.1,::1' });
  try {
    await installer(t);
    const essai = (ip) => post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux', code2fa: '123456' }, { 'cf-connecting-ip': ip });
    let dernier; for (let i = 0; i < 6; i++) dernier = (await essai('203.0.113.7')).status;
    assert.equal(dernier, 429, 'cette adresse est bloquée');
    assert.equal((await essai('198.51.100.9')).status, 401, 'une autre adresse n’est pas bloquée');
    assert.equal((await essai('pas-une-ip')).status, 401, 'valeur invalide ignorée (on retombe sur l’adresse de la connexion)');
  } finally { t.fin(); }
  const u = await demarrer({});
  try {
    await installer(u);
    const essai = (ip) => post(u.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux', code2fa: '123456' }, { 'cf-connecting-ip': ip });
    let dernier; for (let i = 0; i < 6; i++) dernier = (await essai('10.0.0.' + i)).status;
    assert.equal(dernier, 429, 'sans TRUST_PROXY, l’en-tête est ignoré : on ne peut pas changer d’adresse pour contourner la limite');
  } finally { u.fin(); }
});

test('HTTPS : cookie __Host-, Secure, HttpOnly, SameSite=Strict, et HSTS', async () => {
  const t = await demarrer({ COOKIE_SECURE: '1', TRUST_PROXY: '1', PROXY_AUTORISES: '127.0.0.1' }, { avecPartages: true });
  try {
    const { secours } = await installer(t, { origin: 'https://' + new URL(t.base).host, 'x-forwarded-proto': 'https' });
    const r = await post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP, code2fa: secours[0] });
    const sc = r.headers.get('set-cookie');
    assert.match(sc, /^__Host-nexus_session=/);
    for (const m of [/Secure/, /HttpOnly/, /SameSite=Strict/, /Path=\//]) assert.match(sc, m);
    assert.ok(!/Domain=/i.test(sc), 'aucun Domain (exigé par __Host-)');
    assert.match(r.headers.get('strict-transport-security'), /max-age=/);
    const cookie = sc.split(';')[0];
    const csrf = (await r.json()).csrf;
    await post(t.base + '/admin/api/connexion', { utilisateur: 'nom-invente-par-le-visiteur', motDePasse: 'incorrect' });
    await fetch(t.base + '/');
    await fetch(t.base + '/partage/' + 'x'.repeat(22), { headers: { cookie } });
    await fetch(t.base + '/adresse-inconnue?repere=ne-jamais-journaliser', { headers: { accept: 'text/html' } });
    const j = await (await fetch(t.base + '/admin/api/journal-acces', { headers: { cookie } })).json();
    const historique = await (await fetch(t.base + '/admin/api/prive/journal-connexions', { headers: { cookie } })).json();
    assert.equal(historique.totaux.connexion, 1);
    assert.equal(historique.sessionsOuvertes, 1);
    assert.equal(historique.totaux.visite, 3, historique.lignes.map(l => l.evenement + ' ' + l.entree).join(', '));
    const evenement = (type, entree) => historique.lignes.find(l => l.evenement === type && (!entree || l.entree === entree));
    assert.equal(evenement('visite', 'Accueil').compte, '');
    assert.equal(evenement('visite', 'Partage').compte, 'proprietaire');
    assert.equal(evenement('connexion').ip, '127.0.0.1');
    assert.equal(evenement('connexion').compte, 'proprietaire');
    assert.equal(evenement('refus').compte, '');
    assert.doesNotMatch(JSON.stringify(historique), /nom-invente|ne-jamais-journaliser|xxxxxxxx/);
    await post(t.base + '/admin/api/deconnexion', {}, { cookie, 'x-csrf': csrf });
    assert.equal((await fetch(t.base + '/admin/api/prive/journal-connexions', { headers: { cookie } })).status, 401);
    assert.equal(j.secoursRestants, 7);
    assert.ok(csrf);
  } finally { t.fin(); }
});

test('journal des accès : réservé aux sessions ouvertes', async () => {
  const t = await demarrer();
  try {
    assert.equal((await fetch(t.base + '/admin/api/journal-acces')).status, 401);
  } finally { t.fin(); }
});

test('TRUST_PROXY sans PROXY_AUTORISES : l’adresse transmise est ignorée (aucune confiance par défaut)', async () => {
  const t = await demarrer({ TRUST_PROXY: '1' });
  try {
    await installer(t);
    const essai = (ip) => post(t.base + '/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux', code2fa: '123456' }, { 'cf-connecting-ip': ip });
    let dernier; for (let i = 0; i < 6; i++) dernier = (await essai('10.1.1.' + i)).status;
    assert.equal(dernier, 429, 'toutes les requêtes comptent pour l’adresse de la connexion');
  } finally { t.fin(); }
});

test('lecture Plex privée : session obligatoire ; la route publique ne renvoie jamais utilisateur ni appareil', async () => {
  const sans = await demarrer({});
  try {
    assert.equal((await fetch(sans.base + '/admin/api/prive/lecture')).status, 401, 'sans session : refusé');
    const pub = await (await fetch(sans.base + '/api/widget/lecture')).text();
    assert.ok(!/utilisateur|appareil/.test(pub), 'rien de personnel côté public');
  } finally { sans.fin(); }
  const essai = await demarrer({ AUTH_DESACTIVEE: '1' });
  try {
    const r = await fetch(essai.base + '/admin/api/prive/lecture');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.ok(Array.isArray((await r.json()).lectures));
  } finally { essai.fin(); }
});
