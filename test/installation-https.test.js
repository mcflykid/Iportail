import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { totpCode } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

const hote = 'admin.example.test';
const pair = '192.0.2.2';
const origine = 'https://' + hote;
const compte = { utilisateur: 'administrateur-fictif', motDePasse: 'mot-de-passe-de-test-646', confirmationMotDePasse: 'mot-de-passe-de-test-646' };
const env = { NODE_ENV: 'production', COOKIE_SECURE: '1', HOTES_ADMIN: hote,
  TRUST_PROXY: '1', PROXY_AUTORISES: pair };

function ouvrir(dossierDonnees, journal = () => {}, configuration = env) {
  return creerApplication({ role: 'prive', dossierDonnees, env: configuration, journal,
    appelerHttp: async () => { throw new Error('Réseau externe désactivé pour ce test'); } });
}

async function volume(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-gh646-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

function demander(app, chemin, { corps, adresse = pair, protocole = 'https', origin = origine, host = hote } = {}) {
  const req = Object.assign(Readable.from(corps ? [Buffer.from(JSON.stringify(corps))] : []), {
    url: chemin, method: corps ? 'POST' : 'GET', socket: { remoteAddress: adresse },
    headers: { host, origin, 'x-forwarded-proto': protocole, ...(corps && { 'content-type': 'application/json' }) },
  });
  return new Promise((resolve, reject) => {
    const headers = new Headers();
    const res = {
      setHeader(nom, valeur) { headers.set(nom, valeur); },
      writeHead(statut, extra) {
        this.statut = statut;
        for (const [nom, valeur] of Object.entries(extra ?? {})) this.setHeader(nom, valeur);
      },
      end(contenu) {
        this.writableEnded = true;
        resolve(new Response(contenu, { status: this.statut, headers }));
      },
    };
    app.admin.listeners('request')[0](req, res).catch(reject);
  });
}

const fichierCode = dossier => join(dossier, 'code-installation');
const lireCode = async dossier => (await readFile(fichierCode(dossier), 'utf8')).trim();
const pasTotp = () => Math.floor(Date.now() / 30_000);

async function terminer(app, code) {
  const creation = await demander(app, '/admin/api/installer', { corps: { code, ...compte } });
  assert.equal(creation.status, 200);
  const { totp } = await creation.json();
  assert.equal(creation.headers.has('set-cookie'), false);
  assert.equal(app.auth.configure(), false);
  assert.equal(await app.auth.verifier(compte.motDePasse, totpCode(totp.secret, pasTotp()), compte.utilisateur), false);
  const pas = pasTotp() - 1;
  const corps = { code, codeTotp: totpCode(totp.secret, pas) };
  assert.equal((await demander(app, '/admin/api/installer/confirmer', { protocole: 'http', corps })).status, 403);
  const confirmation = await demander(app, '/admin/api/installer/confirmer',
    { corps });
  assert.equal(confirmation.status, 200);
  assert.equal((await confirmation.json()).secours.length, 8);
  assert.equal(app.auth.configure(), true);
  return totp.secret;
}

test('première installation : diagnostic HTTP, refus des écritures, expiration et confirmation HTTPS avec TOTP', async t => {
  const dossier = await volume(t);
  const journaux = [];
  let maintenant = Date.now();
  t.mock.method(Date, 'now', () => maintenant);
  const app = ouvrir(dossier, ligne => journaux.push(ligne));
  try {
    const code = await lireCode(dossier);
    assert.equal((await stat(fichierCode(dossier))).mode & 0o777, 0o600);
    // #646 : le code figure une seule fois dans le journal du conteneur, dans son événement dédié.
    const annonce = (valeur) => journaux.filter(ligne => ligne.includes(valeur));
    assert.equal(annonce(code).length, 1);
    assert.match(annonce(code)[0], /"id":"installation_code"/);
    const installation = '/admin/api/installer';
    const http = { protocole: 'http', origin: 'http://' + hote };
    assert.equal((await demander(app, installation, { ...http, corps: { code, ...compte } })).status, 403);
    assert.equal(app.auth.configure(), false);

    const diagnostic = await demander(app, '/admin/', http);
    assert.equal(diagnostic.status, 200);
    const page = await diagnostic.text();
    assert.match(page, /HTTPS requis/);
    assert.doesNotMatch(page, /installation\.js|<form/);

    const assistant = await demander(app, '/admin/');
    assert.equal(assistant.status, 200);
    assert.match(await assistant.text(), /installation\.js/);
    assert.equal((await demander(app, '/admin/', { host: 'autre.example.test' })).status, 403);
    assert.equal((await demander(app, installation, { origin: 'https://autre.example.test', corps: { code, ...compte } })).status, 403);
    assert.equal((await demander(app, installation, { adresse: '192.0.2.3', corps: { code, ...compte } })).status, 403);
    assert.equal((await demander(app, installation, { protocole: 'http', corps: { code, ...compte } })).status, 403);

    maintenant += 15 * 60_000 + 1;
    assert.equal((await demander(app, installation, { corps: { code, ...compte } })).status, 400);
    const nouveau = await lireCode(dossier);
    assert.notEqual(nouveau, code);
    assert.equal(annonce(nouveau).length, 1);
    const secret = await terminer(app, nouveau);
    assert.ok(!journaux.some(ligne => ligne.includes(secret)));
    assert.equal(await app.auth.verifier(compte.motDePasse, totpCode(secret, pasTotp()), compte.utilisateur), true);
    await assert.rejects(stat(fichierCode(dossier)), { code: 'ENOENT' });
    assert.equal((await demander(app, installation, { corps: { code: nouveau, ...compte } })).status, 400);
  } finally { await app.fermer(); }
});

test('configuration HTTPS incomplète : le protocole transmis est ignoré sans liste de pairs', async t => {
  const dossier = await volume(t);
  const app = ouvrir(dossier, () => {}, { ...env, PROXY_AUTORISES: undefined });
  try {
    const diagnostic = await demander(app, '/admin/');
    assert.equal(diagnostic.status, 200);
    assert.match(await diagnostic.text(), /HTTPS requis/);
    assert.equal(app.auth.configure(), false);
  } finally { await app.fermer(); }
});

async function initialiser(dossier) {
  const app = ouvrir(dossier);
  try { return await terminer(app, await lireCode(dossier)); }
  finally { await app.fermer(); }
}

async function verifierReprise(dossier, secret) {
  const journaux = [];
  const app = ouvrir(dossier, ligne => journaux.push(ligne));
  try {
    assert.ok(!journaux.some(ligne => ligne.includes('installation_code')), 'aucun code annoncé quand un compte existe');
    await assert.rejects(stat(fichierCode(dossier)), { code: 'ENOENT' });
    assert.equal((await demander(app, '/admin/')).status, 303);
    assert.equal(await app.auth.verifier(compte.motDePasse, '', compte.utilisateur), false);
    assert.equal(await app.auth.verifier(compte.motDePasse, totpCode(secret, pasTotp()), compte.utilisateur), true);
  } finally { await app.fermer(); }
}

test('recréation : même volume, compte et TOTP persistants, aucun nouveau code', async t => {
  const dossier = await volume(t);
  await verifierReprise(dossier, await initialiser(dossier));
});

test('restauration à froid : le volume copié conserve le compte et le TOTP sans relancer l’installation', async t => {
  const source = await volume(t);
  const restaure = await volume(t);
  const secret = await initialiser(source);
  await cp(source, restaure, { recursive: true });
  await verifierReprise(restaure, secret);
});
