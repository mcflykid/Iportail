// Verrouillage progressif après échecs de connexion, sans blocage durable du propriétaire. Données fictives uniquement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerVerrouProgressif, PALIERS_ADRESSE, PALIERS_COMPTE } from '../server/prive/verrouillage.js';
import { totpCode } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

const MINUTE = 60_000, HEURE = 60 * MINUTE;

test('Le verrou d’une source s’allonge à chaque récidive, plafonne à 24 h et s’oublie après 24 h de calme', () => {
  let date = 0;
  const verrou = creerVerrouProgressif({ seuil: 5, fenetreMs: 15 * MINUTE, paliersMs: PALIERS_ADRESSE, horloge: () => date });
  const salve = () => { let fin; for (let i = 0; i < 5; i++) fin = verrou.echec('c:203.0.113.9'); return fin; };
  assert.deepEqual(PALIERS_ADRESSE.slice(0, 3), [15 * MINUTE, 30 * MINUTE, HEURE]);
  assert.equal(PALIERS_ADRESSE.at(-1), 24 * HEURE);
  assert.deepEqual(salve(), { verrouille: true, dureeMs: 15 * MINUTE });
  assert.equal(verrou.verifier('c:203.0.113.9').ok, false);
  assert.equal(verrou.verifier('c:198.51.100.1').ok, true, 'une autre adresse n’est pas gênée');
  date += 15 * MINUTE;
  assert.equal(verrou.verifier('c:203.0.113.9').ok, true, 'levé par le temps');
  assert.equal(salve().dureeMs, 30 * MINUTE, 'récidive : palier suivant');
  for (let i = 0; i < 10; i++) { date += 25 * HEURE - 1; date = Math.max(date, verrou.jusqua('c:203.0.113.9') ?? date); salve(); }
  date = verrou.jusqua('c:203.0.113.9');
  date += 24 * HEURE + 1;
  assert.equal(salve().dureeMs, 15 * MINUTE, 'oublié après 24 h sans échec');
  verrou.reussite('c:203.0.113.9');
  assert.equal(verrou.verifier('c:203.0.113.9').ok, true);
});

test('Le verrou plafonne à 24 h par adresse et à 60 min pour le compte', () => {
  let date = 0;
  const adresse = creerVerrouProgressif({ seuil: 1, fenetreMs: MINUTE, paliersMs: PALIERS_ADRESSE, horloge: () => date });
  const compte = creerVerrouProgressif({ seuil: 1, fenetreMs: MINUTE, paliersMs: PALIERS_COMPTE, horloge: () => date });
  let a, c;
  for (let i = 0; i < 12; i++) {
    a = adresse.echec('x'); c = compte.echec('compte');
    date = Math.max(adresse.jusqua('x'), compte.jusqua('compte'));
  }
  assert.equal(a.dureeMs, 24 * HEURE);
  assert.equal(c.dureeMs, 60 * MINUTE);
  assert.deepEqual(PALIERS_COMPTE, [5, 10, 20, 40, 60].map(m => m * MINUTE));
});

async function demarrer(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'verrouillage-'));
  let code;
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive',
    env: { EXIGER_2FA: '1', TRUST_PROXY: '1', PROXY_AUTORISES: '127.0.0.1' },
    journal(message) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(message)?.[1]; } });
  await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    app.admin.closeAllConnections();
    await new Promise(resolve => app.admin.close(resolve));
    await app.supervision?.arreter();
    await rm(dossier, { recursive: true, force: true });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const motDePasse = 'mot-de-passe-fictif-verrou';
  const installation = await app.auth.installer(code, motDePasse, 'administrateur-fictif');
  let pas = Math.floor(Date.now() / 30_000);
  const { secours } = await app.auth.confirmerInstallation(code, totpCode(installation.totp.secret, pas));
  const totp = () => totpCode(installation.totp.secret, ++pas);
  const essayer = (ip, corps, cookie = '') => fetch(origine + '/admin/api/connexion', { method: 'POST',
    headers: { origin: origine, 'Content-Type': 'application/json', 'cf-connecting-ip': ip, ...(cookie && { cookie }) },
    body: JSON.stringify({ utilisateur: 'administrateur-fictif', motDePasse, ...corps }) });
  return { app, origine, motDePasse, secours, totp, essayer };
}

test('Dix échecs répartis verrouillent le compte ; un code de secours et un appareil de confiance passent encore', async t => {
  const { app, secours, totp, essayer } = await demarrer(t);
  // Le propriétaire s’est déjà connecté depuis son iPad : appareil de confiance.
  const ipad = await essayer('198.51.100.7', { code2fa: secours[1] });
  assert.equal(ipad.status, 200);
  const confiance = ipad.headers.getSetCookie().find(c => c.startsWith('nexus_appareil='))?.split(';')[0];
  assert.ok(confiance);
  for (let i = 1; i <= 10; i++) assert.equal((await essayer('203.0.113.' + i, { motDePasse: 'incorrect-fictif', code2fa: '000000' })).status, 401);
  const bloque = await essayer('203.0.113.50', { code2fa: '000000' });
  assert.equal(bloque.status, 429, 'compte verrouillé, même avec le bon mot de passe');
  assert.ok(Number(bloque.headers.get('retry-after')) >= 4 * 60);
  assert.match((await bloque.json()).erreur, /Réessayez dans 5 min.*code de secours/);
  assert.equal((await essayer('203.0.113.51', { code2fa: secours[0] })).status, 200, 'le code de secours reste accepté');
  assert.equal((await essayer('203.0.113.52', { code2fa: totp() }, confiance)).status, 200, 'l’appareil de confiance reste accepté');
  const vue = app.supervision.lireCentre().entrees.map(e => e.type);
  assert.ok(vue.includes('blocage'), 'alerte de verrouillage');
});

test('Un nom d’utilisateur inconnu ne verrouille pas le compte du propriétaire', async t => {
  const { totp, essayer } = await demarrer(t);
  for (let i = 1; i <= 12; i++)
    assert.equal((await essayer('203.0.113.' + i, { utilisateur: 'inconnu-fictif', motDePasse: 'x', code2fa: '000000' })).status, 401);
  assert.equal((await essayer('198.51.100.9', { code2fa: totp() })).status, 200);
});

test('Des faux codes de secours et des échecs répartis n’empêchent pas le vrai code d’être accepté', async t => {
  const { secours, essayer } = await demarrer(t);
  // Un attaquant sature tout ce qu’il peut : faux codes de secours et faux mots de passe depuis plusieurs adresses.
  for (let i = 1; i <= 12; i++) await essayer('203.0.113.' + i, { motDePasse: 'incorrect-fictif', code2fa: 'ABCDE-FGHIJ' });
  for (let i = 20; i < 32; i++) await essayer('203.0.113.' + i, { motDePasse: 'incorrect-fictif', code2fa: '000000' });
  assert.equal((await essayer('198.51.100.30', { code2fa: '000000' })).status, 429, 'compte protégé');
  assert.equal((await essayer('198.51.100.30', { code2fa: secours[2] })).status, 200, 'le vrai code de secours passe depuis l’adresse du propriétaire');
});

test('Les autres actions limitées (lumières, appairage) gardent une fenêtre fixe de 15 min, sans palier progressif', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-02T10:00:00Z') });
  const { app, origine } = await demarrer(t);
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const { csrf } = await fetch(origine + '/admin/api/etat', { headers: { cookie } }).then(r => r.json());
  // Une commande vers une lampe inconnue échoue (hors ligne, introuvable) : chaque échec compte dans la limite.
  const commander = () => fetch(origine + '/admin/api/prive/lumieres/commande', { method: 'POST',
    headers: { origin: origine, cookie, 'X-CSRF': csrf, 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.40' },
    body: JSON.stringify({ id: 'lampe-fictive', action: 'allumer' }) }).then(r => r.status);
  const premiere = [];
  for (let i = 0; i < 6; i++) premiere.push(await commander());
  assert.deepEqual(premiere.map(s => s === 429), [false, false, false, false, false, true], '5 essais, puis limité');
  // Trois salves de plus : le blocage se lève toujours au bout de 15 min (un palier progressif donnerait 30 min, 1 h…).
  for (let salve = 1; salve <= 3; salve++) {
    t.mock.timers.tick(15 * 60_000 + 1000);
    const statuts = [];
    for (let i = 0; i < 6; i++) statuts.push(await commander());
    assert.notEqual(statuts[0], 429, `salve ${salve} : libéré au bout de 15 min`);
    assert.equal(statuts.at(-1), 429, `salve ${salve} : de nouveau limité après 5 essais`);
  }
});

test('Le Journal signale un compte protégé et la limite d’une adresse ne touche pas les autres', async t => {
  const { app, origine, totp, essayer } = await demarrer(t);
  for (let i = 0; i < 5; i++) await essayer('203.0.113.200', { motDePasse: 'incorrect-fictif', code2fa: '000000' });
  assert.equal((await essayer('203.0.113.200', { code2fa: '000000' })).status, 429, 'adresse verrouillée');
  assert.equal((await essayer('198.51.100.20', { code2fa: totp() })).status, 200, 'une autre adresse entre');
  for (let i = 1; i <= 10; i++) await essayer('192.0.2.' + i, { motDePasse: 'incorrect-fictif', code2fa: '000000' });
  const session = app.auth.creerSession();
  const vue = await fetch(origine + '/admin/api/prive/journal-connexions', { headers: { cookie: app.auth.nomCookie + '=' + session.jeton } }).then(r => r.json());
  assert.ok(vue.compteProtegeJusqua > Date.now(), 'compte protégé, avec son échéance');
  assert.ok(vue.bilan.jours7.limitations >= 1);
});
