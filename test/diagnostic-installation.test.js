import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creerApplication } from './serveur-fixture.mjs';

const outil = fileURLToPath(new URL('../outils/diagnostic-installation.mjs', import.meta.url));

async function volume(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-diagnostic-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

async function ecouter(t, serveur) {
  await new Promise((ok, erreur) => serveur.once('error', erreur).listen(0, '127.0.0.1', ok));
  t.after(() => {
    serveur.closeAllConnections();
    return new Promise(ok => serveur.close(ok));
  });
  return String(serveur.address().port);
}

function diagnostiquer(role, env) {
  return new Promise(ok => execFile(process.execPath, [outil, role], { env, timeout: 8000 },
    (erreur, stdout, stderr) => ok({ code: erreur?.code ?? 0, stdout, stderr })));
}

test('la commande vérifie le volume et le rôle effectivement servi avant connexion', async t => {
  const dossier = await volume(t);
  const hote = 'portail.example.test:8443';
  const envServeur = { HOTES_ADMIN: hote, COOKIE_SECURE: '1', ADMIN_PROXY_AUTORISES: '192.0.2.2' };
  const app = creerApplication({ role: 'unique', dossierDonnees: dossier, env: envServeur, journal: () => {} });
  const port = await ecouter(t, app.admin);
  const env = { ...envServeur, DATA_DIR: dossier, PORT_ADMIN: port, ROLE: 'unique' };
  const avant = (await readdir(dossier)).sort();
  const r = await diagnostiquer('unique', env);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Volume : accessible/);
  assert.match(r.stdout, /Instance : disponible/);
  assert.match(r.stdout, /Rôle : conforme/);
  assert.equal(r.stdout.includes(dossier), false);
  assert.deepEqual((await readdir(dossier)).sort(), avant);
  const different = await diagnostiquer('prive', env);
  assert.equal(different.code, 1);
  assert.match(different.stdout, /Rôle : différent du rôle attendu/);
});

test('la sonde publique conserve sa réponse ordinaire et le diagnostic refuse une réponse imprévue', async t => {
  const dossier = await volume(t);
  const app = creerApplication({ role: 'public', dossierDonnees: dossier, env: {}, journal: () => {} });
  const port = await ecouter(t, app.publique);
  const sante = await fetch('http://127.0.0.1:' + port + '/health');
  assert.deepEqual(await sante.json(), { ok: true });
  assert.equal(sante.headers.has('x-iportail-role'), false);
  const relayee = await fetch('http://127.0.0.1:' + port + '/health', {
    headers: { 'X-Iportail-Diagnostic': '1', 'X-Forwarded-For': '192.0.2.5' },
  });
  assert.equal(relayee.headers.has('x-iportail-role'), false);
  const env = { DATA_DIR: dossier, PORT_PUBLIC: port, ROLE: 'public' };
  assert.equal((await diagnostiquer('public', env)).code, 0);
  const faux = await ecouter(t, createServer((_req, res) => res.end('détail confidentiel fictif')));
  const r = await diagnostiquer('public', { ...env, PORT_PUBLIC: faux });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /Instance : réponse inattendue/);
  assert.doesNotMatch(r.stdout + r.stderr, /confidentiel/);
});

test('volume absent et instance arrêtée donnent des indications sans exposer la configuration', async t => {
  const dossier = await volume(t);
  const serveur = createServer();
  await new Promise((ok, erreur) => serveur.once('error', erreur).listen(0, '127.0.0.1', ok));
  const port = String(serveur.address().port);
  await new Promise(ok => serveur.close(ok));
  const r = await diagnostiquer('unique', { DATA_DIR: join(dossier, 'configuration-fictive'), PORT_ADMIN: port, PORTAIL_INUTILE: 'valeur-fictive' });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /Volume : inaccessible/);
  assert.match(r.stdout, /Instance : injoignable/);
  assert.doesNotMatch(r.stdout + r.stderr, /configuration-fictive|valeur-fictive/);
  assert.equal((await readdir(dossier)).length, 0);
});
