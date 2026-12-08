import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as patienter } from 'node:timers/promises';
import { test } from 'node:test';
import { totpCode } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

import { composePresent, lancerCompose } from '../outils/banc/compose.mjs';

const caddy = process.env.CADDY_BIN || 'caddy';
const caddyPresent = spawnSync(caddy, ['version'], { stdio: 'ignore' }).status === 0;
const domaine = 'portail.example.test';
const hoteOperateur = 'localhost:8443';
const racine = new URL('../', import.meta.url);

async function ecouter(serveur, port = 0) {
  serveur.listen(port, '127.0.0.1');
  await once(serveur, 'listening');
  return serveur.address().port;
}

async function portDisponible() {
  const serveur = createServer();
  const port = await ecouter(serveur);
  await new Promise(resolve => serveur.close(resolve));
  return port;
}

function appeler(port, hote, path, { ca, cookie, corps } = {}) {
  const donnees = corps && JSON.stringify(corps);
  const headers = { host: hote, 'cf-connecting-ip': '192.0.2.10' };
  if (cookie) headers.cookie = cookie;
  if (donnees) Object.assign(headers, {
    origin: 'https://' + hote, 'content-type': 'application/json',
    'content-length': Buffer.byteLength(donnees),
  });
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port, path, servername: hote.split(':')[0],
      method: donnees ? 'POST' : 'GET', headers, ca,
    }, res => {
      res.setEncoding('utf8');
      let texte = '';
      res.on('data', bloc => { texte += bloc; });
      res.on('end', () => resolve({ statut: res.statusCode, headers: res.headers, texte }));
    });
    req.setTimeout(1_000, () => req.destroy(new Error('Délai de recette HTTPS dépassé')));
    req.on('error', reject);
    req.end(donnees);
  });
}

test('la surcharge du Compose de release exige un domaine et retire la publication du listener admin', async () => {
  const fichier = await readFile(new URL('deploiement/options/compose.domaine.yaml', racine), 'utf8');
  assert.match(fichier, /^    ports: !reset \[\]$/m);
  assert.match(fichier, /^      HOTES_ADMIN: .*\$\{IPORTAIL_DOMAINE:\?[^}]+\},localhost:8443/m);
  assert.match(fichier, /^      - "127\.0\.0\.1:8443:8443"$/m);
});

test('le domaine HTTPS permet la connexion et réserve le bootstrap au canal opérateur, y compris après un reset', {
  skip: (caddyPresent && composePresent) || process.env.IPORTAIL_EXIGER_HTTPS === '1' ? false : 'Caddy et Docker Compose requis.',
}, async t => {
  assert.ok(caddyPresent && composePresent, 'Installer Caddy et Docker Compose ou renseigner CADDY_BIN et COMPOSE_BIN.');
  const tmp = await mkdtemp(join(tmpdir(), 'iportail-domaine-'));
  let app, proxy;
  t.after(async () => {
    if (proxy?.exitCode === null && proxy.signalCode === null) {
      proxy.kill();
      await once(proxy, 'exit');
    }
    await app?.fermer({ ecoutes: [app.admin] });
    await rm(tmp, { recursive: true, force: true });
  });

  async function demarrer(nom, port, pair = '127.0.0.1') {
    const dossierDonnees = join(tmp, nom);
    app = creerApplication({ role: 'unique', dossierDonnees, journal() {}, env: {
      HOTES_ADMIN: `${domaine},${hoteOperateur}`, ADMIN_PROXY_AUTORISES: pair, TRUST_PROXY: '1',
      PROXY_AUTORISES: '127.0.0.1', COOKIE_SECURE: '1', EXIGER_2FA: '1', NODE_ENV: 'production',
    } });
    return { dossierDonnees, port: await ecouter(app.admin, port) };
  }

  const premier = await demarrer('premier');
  const publicPort = await portDisponible();
  const operateurPort = await portDisponible();
  const publie = spawnSync(process.execPath, ['outils/compose-release.mjs', 'ghcr.io/exemple/iportail', 'sha256:' + 'b'.repeat(64),
    '--bundle', tmp], { cwd: racine, encoding: 'utf8' });
  assert.equal(publie.status, 0, publie.stderr);
  // Le fichier publié par la release est exactement celui vérifié plus haut.
  assert.equal(await readFile(join(tmp, 'compose.domaine.yaml'), 'utf8'),
    await readFile(new URL('deploiement/options/compose.domaine.yaml', racine), 'utf8'));
  const lireCompose = IPORTAIL_DOMAINE => lancerCompose([
    '--env-file', '/dev/null', '-f', 'compose.yaml', '-f', 'compose.domaine.yaml', 'config', '--format', 'json',
  ], { cwd: tmp, encoding: 'utf8', env: { PATH: process.env.PATH, IPORTAIL_DOMAINE } });
  const domaineAbsent = lireCompose('');
  assert.notEqual(domaineAbsent.status, 0);
  assert.match(domaineAbsent.stderr, /Renseigner le nom DNS HTTPS/);
  const rendu = lireCompose(domaine);
  assert.equal(rendu.status, 0, rendu.stderr);
  const compose = JSON.parse(rendu.stdout);
  assert.equal(compose.services.portail.ports?.length ?? 0, 0);
  assert.equal(compose.services.proxy.ports.find(p => p.target === 8443)?.host_ip, '127.0.0.1');

  // La sortie de Compose échappe les dollars pour pouvoir être relue comme configuration.
  const commandeProxy = compose.services.proxy.command[0].replaceAll('$$', '$');
  const mauvaisDomaine = spawnSync('sh', ['-eu', '-c', commandeProxy], {
    encoding: 'utf8', env: { ...process.env, IPORTAIL_DOMAINE: 'https://portail.example.test' },
  });
  assert.equal(mauvaisDomaine.status, 1);
  assert.match(mauvaisDomaine.stderr, /IPORTAIL_DOMAINE.*nom DNS/);

  const cheminCaddy = join(tmp, 'Caddyfile');
  const configCaddy = compose.configs['caddy-domaine'].content
    .replaceAll('$$', '$')
    .replace('admin off', 'admin off\n\tdefault_bind 127.0.0.1\n\tlocal_certs\n\tauto_https disable_redirects')
    .replace('https://{$IPORTAIL_DOMAINE}:443', `https://{$IPORTAIL_DOMAINE}:${publicPort}`)
    .replace('https://localhost:8443', `https://localhost:${operateurPort}`)
    .replaceAll('portail:8081', `127.0.0.1:${premier.port}`);
  await writeFile(cheminCaddy, configCaddy);
  proxy = spawn(caddy, ['run', '--config', cheminCaddy, '--adapter', 'caddyfile'], {
    env: { ...process.env, XDG_DATA_HOME: join(tmp, 'data'), XDG_CONFIG_HOME: join(tmp, 'config'), IPORTAIL_DOMAINE: domaine },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let journal = '';
  proxy.stderr.setEncoding('utf8').on('data', bloc => { journal += bloc; });
  let ca, accueil;
  const certificat = join(tmp, 'data/caddy/pki/authorities/local/root.crt');
  const publicHttps = (path, opts) => appeler(publicPort, domaine, path, { ...opts, ca });
  const operateur = (path, opts) => appeler(operateurPort, hoteOperateur, path, { ...opts, ca });
  for (let tentative = 0; tentative < 40 && !accueil && proxy.exitCode === null; tentative++) {
    ca ??= await readFile(certificat).catch(() => null);
    if (ca) accueil = await publicHttps('/').catch(() => null);
    if (!accueil) await patienter(50);
  }
  assert.equal(accueil?.statut, 200, journal);

  async function verifierVolumeVierge() {
    assert.equal(JSON.parse((await publicHttps('/admin/api/etat')).texte).configure, false);
    assert.equal((await publicHttps('/admin/')).statut, 401);
    assert.equal((await publicHttps('/public/../admin/')).statut, 401);
    assert.equal((await publicHttps('/admin\\')).statut, 404);
    assert.equal((await publicHttps('/admin/api/installer', { corps: {} })).statut, 403);
    assert.equal((await publicHttps('/admin/api/installer/confirmer', { corps: {} })).statut, 403);
    assert.equal((await publicHttps('/admin/app/installation.js')).statut, 403);
    assert.match((await operateur('/admin/')).texte, /installation\.js/);
  }
  await verifierVolumeVierge();

  const code = (await readFile(join(premier.dossierDonnees, 'code-installation'), 'utf8')).trim();
  const utilisateur = 'recette-domaine';
  const motDePasse = 'mot-de-passe-de-recette-fictif';
  const installation = await operateur('/admin/api/installer', {
    corps: { code, utilisateur, motDePasse, confirmationMotDePasse: motDePasse },
  });
  assert.equal(installation.statut, 200);
  const { totp } = JSON.parse(installation.texte);
  const confirmation = await operateur('/admin/api/installer/confirmer', {
    corps: { code, codeTotp: totpCode(totp.secret, Math.floor(Date.now() / 30_000)) },
  });
  assert.equal(confirmation.statut, 200);
  assert.equal(JSON.parse((await publicHttps('/admin/api/etat')).texte).configure, true);
  assert.equal((await publicHttps('/')).statut, 200);
  assert.equal((await publicHttps('/admin/api/prive/modules')).statut, 401);
  assert.equal((await publicHttps('/admin/api/connexion', { corps: { utilisateur, motDePasse } })).statut, 401);
  const connexion = await publicHttps('/admin/api/connexion', {
    corps: { utilisateur, motDePasse, code2fa: JSON.parse(confirmation.texte).secours[0] },
  });
  assert.equal(connexion.statut, 200);
  const session = connexion.headers['set-cookie'].find(c => c.startsWith('__Host-nexus_session='));
  for (const attribut of [/; Secure/, /; HttpOnly/, /; SameSite=Strict/, /; Path=\//]) assert.match(session, attribut);
  const cookie = session.split(';')[0];
  assert.equal((await publicHttps('/admin/', { cookie })).statut, 200);
  assert.equal((await publicHttps('/admin/api/prive/modules', { cookie })).statut, 200);
  assert.equal((await publicHttps('/admin/app/installation.js', { cookie })).statut, 403);

  await app.fermer({ ecoutes: [app.admin] });
  await cp(premier.dossierDonnees, join(tmp, 'restaure'), { recursive: true });
  await demarrer('premier', premier.port);
  assert.equal(JSON.parse((await publicHttps('/admin/api/etat')).texte).configure, true);
  await assert.rejects(readFile(join(premier.dossierDonnees, 'code-installation')), { code: 'ENOENT' });

  await app.fermer({ ecoutes: [app.admin] });
  const restaure = await demarrer('restaure', premier.port);
  assert.equal(JSON.parse((await publicHttps('/admin/api/etat')).texte).configure, true);
  await assert.rejects(readFile(join(restaure.dossierDonnees, 'code-installation')), { code: 'ENOENT' });
  assert.equal((await publicHttps('/admin/api/connexion', { corps: { utilisateur, motDePasse } })).statut, 401);
  // Utiliser le pas suivant accepté pour éviter de rejouer le code de confirmation.
  const code2fa = totpCode(totp.secret, Math.floor(Date.now() / 30_000) + 1);
  assert.equal((await publicHttps('/admin/api/connexion', { corps: { utilisateur, motDePasse, code2fa } })).statut, 200);

  await app.fermer({ ecoutes: [app.admin] });
  await demarrer('volume-neuf', premier.port);
  await verifierVolumeVierge();
  assert.equal((await publicHttps('/admin/', { cookie })).statut, 401);

  await app.fermer({ ecoutes: [app.admin] });
  await demarrer('mauvais-pair', premier.port, '192.0.2.3');
  assert.equal((await publicHttps('/admin/api/etat')).statut, 403);
});
