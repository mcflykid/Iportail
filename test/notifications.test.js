// Alertes Discord : secret jamais exposé, adresse validée, débit limité, bascules de Réglages respectées.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerNotifieur } from '../server/notifications.js';
import { creerApplication } from './serveur-fixture.mjs';

const WEBHOOK = 'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abc';
const dossierTemp = () => mkdtempSync(join(tmpdir(), 'portail-notif-'));

test('sans fichier : indisponible, rien n’est envoyé', async () => {
  const appels = []; const n = creerNotifieur({ env: {}, appeler: async (...a) => { appels.push(a); return { ok: true }; } });
  assert.equal(n.disponible, false);
  assert.equal(await n.envoyer('x'), false);
  assert.equal(appels.length, 0);
});

test('envoi : POST JSON sans mention, sans redirection, secret absent du journal', async () => {
  const d = dossierTemp(); const f = join(d, 'webhook'); writeFileSync(f, WEBHOOK + '\n');
  const appels = [], journaux = [];
  const n = creerNotifieur({ env: { DISCORD_WEBHOOK_FILE: f }, journal: (m) => journaux.push(m), appeler: async (url, opt) => { appels.push([url, opt]); return { ok: true }; } });
  try {
    assert.equal(n.disponible, true);
    assert.equal(await n.envoyer('Serveur : test'), true);
    const [url, opt] = appels[0];
    assert.equal(url, WEBHOOK); assert.equal(opt.method, 'POST'); assert.equal(opt.redirect, 'error');
    const corps = JSON.parse(opt.body); assert.equal(corps.content, 'Serveur : test'); assert.deepEqual(corps.allowed_mentions, { parse: [] });
    assert.ok(!journaux.join('\n').includes('AbCdEf'), 'le secret n’apparaît jamais dans le journal');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('adresse invalide (autre domaine, http, injection) : refusée, aucun appel réseau', async () => {
  const d = dossierTemp();
  try {
    for (const mauvais of ['https://evil.example/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123', 'http://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123', 'https://discord.com.evil.example/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123', 'https://discord.com/api/webhooks/1/x', 'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123?wait=true#x']) {
      const f = join(d, 'w'); writeFileSync(f, mauvais);
      let appele = false;
      const n = creerNotifieur({ env: { DISCORD_WEBHOOK_FILE: f }, appeler: async () => { appele = true; return { ok: true }; } });
      assert.equal(await n.envoyer('x'), false, mauvais);
      assert.equal(appele, false, mauvais);
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('débit limité à 6 par minute ; une panne de Discord ne lève jamais d’erreur', async () => {
  const d = dossierTemp(); const f = join(d, 'webhook'); writeFileSync(f, WEBHOOK);
  let appels = 0;
  const n = creerNotifieur({ env: { DISCORD_WEBHOOK_FILE: f }, appeler: async () => { appels++; return { ok: true }; } });
  const n2 = creerNotifieur({ env: { DISCORD_WEBHOOK_FILE: f }, appeler: async () => { throw new Error('réseau'); } });
  try {
    for (let i = 0; i < 10; i++) await n.envoyer('x');
    assert.equal(appels, 6);
    assert.equal(await n2.envoyer('x'), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('alertes de connexion : seulement si activées dans Réglages > Notifications', async () => {
  const dossier = dossierTemp(); const envoyes = [];
  let code; const app = creerApplication({ dossierDonnees: dossier, env: { EXIGER_2FA: '0' }, journal: (m) => { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(m)?.[1]; }, notifieur: { disponible: true, envoyer: async (t) => { envoyes.push(t); return true; } } });
  const base = await new Promise((ok) => app.admin.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${app.admin.address().port}`)));
  const post = (c, extra = {}) => fetch(base + '/admin/api/' + c, { method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(arguments[2] ?? {}) });
  const json = (chemin, corps, extra = {}) => fetch(base + '/admin/api/' + chemin, { method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(corps) });
  try {
    assert.equal((await json('installer', { code, utilisateur: 'proprietaire', motDePasse: 'un-mot-de-passe-de-test-solide', confirmationMotDePasse: 'un-mot-de-passe-de-test-solide' })).status, 200);
    await json('connexion', { utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux' });
    const ok1 = await json('connexion', { utilisateur: 'proprietaire', motDePasse: 'un-mot-de-passe-de-test-solide' });
    // Bascules désactivées : pas d’alerte de routine. Seule part l’alerte « nouvel appareil », active par défaut
    // (exigence du propriétaire, 2 décembre 2026), sans adresse ni mot de passe.
    assert.equal(envoyes.length, 1);
    assert.match(envoyes[0], /nouvel appareil/);
    const cookie = ok1.headers.get('set-cookie').split(';')[0], csrf = (await ok1.json()).csrf;
    const d = await (await fetch(base + '/admin/api/disposition', { headers: { cookie } })).json();
    d.reglages.notifications = { connexion: true, echecs: true };
    const put = await fetch(base + '/admin/api/disposition', { method: 'PUT', headers: { cookie, 'x-csrf': csrf, 'content-type': 'application/json' }, body: JSON.stringify(d) });
    assert.equal(put.status, 200);
    assert.deepEqual((await put.json()).reglages.notifications, { connexion: true, echecs: true });
    await json('connexion', { utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux' }); await json('connexion', { utilisateur: 'proprietaire', motDePasse: 'un-mot-de-passe-de-test-solide' });
    assert.equal(envoyes.length, 3, 'l’alerte « nouvel appareil » répétée dans la minute ne repart pas');
    assert.match(envoyes[1], /Connexion refusée/); assert.match(envoyes[2], /Connexion réussie/);
    assert.ok(envoyes.every((t) => !t.includes('un-mot-de-passe')), 'aucun mot de passe dans une alerte');
  } finally { app.publique.close(); app.admin.close(); app.publique.closeAllConnections(); app.admin.closeAllConnections(); rmSync(dossier, { recursive: true, force: true }); }
});

test('un afflux de refus ne masque pas une connexion réussie ; les refus en trop sont regroupés', async () => {
  const d = dossierTemp(); const f = join(d, 'webhook'); writeFileSync(f, WEBHOOK);
  const messages = [];
  const n = creerNotifieur({ env: { DISCORD_WEBHOOK_FILE: f }, appeler: async (_u, o) => { messages.push(JSON.parse(o.body).content); return { ok: true }; } });
  try {
    for (let i = 0; i < 10; i++) await n.envoyer('refus', { priorite: 'refus' });
    assert.equal(messages.length, 2, 'budget des refus limité');
    assert.equal(await n.envoyer('connexion réussie', { priorite: 'succes' }), true, 'la connexion réussie passe quand même');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
