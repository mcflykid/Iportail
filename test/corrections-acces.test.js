// Corrections de la revue de sécurité du 26/11/2026 : changer l'adresse d'un service ne doit jamais envoyer
// une clé déjà enregistrée (coffre ou .env) à la nouvelle adresse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAcces } from '../server/prive/acces.js';
import { creerBoutique } from '../server/prive/boutique.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { cleCoffreBoutique } from '../server/catalogue/services-retires.js';
import { creerApplication } from './serveur-fixture.mjs';

const CLE = 'cle-enregistree-0123456789abcdef';

async function dossierTemporaire(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-corrections-acces-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

test('Réglages : configure le tunnel Cloudflare avec un jeton masqué et une destination fixe', async t => {
  const coffre = creerCoffre({ dossier: await dossierTemporaire(t), env: {} });
  const acces = creerAcces({ coffre, env: {} });
  const compte = '1'.repeat(32);
  const tunnel = '22222222-2222-2222-2222-222222222222';
  for (const champs of [{ compte: 'invalide' }, { tunnel: 'invalide' }, { cle: 'ligne\nsuivante' }, { url: 'https://ailleurs.example.test' }]) {
    assert.throws(() => acces.ecrire('cloudflared', champs), { statut: 400 });
  }
  const champs = acces.ecrire('cloudflared', { compte, tunnel, cle: CLE });
  assert.deepEqual(champs.map(({ id, etat }) => [id, etat]), [['compte', 'coffre'], ['tunnel', 'coffre'], ['cle', 'coffre']]);
  assert.equal(coffre.lire('CLOUDFLARED_TOKEN'), CLE);
  assert.ok(!JSON.stringify(champs).includes(CLE));
  assert.equal(acces.reveler('cloudflared', 'cle'), null);
});

test('Réglages Synology : accepte un nom DNS TLS et refuse IP ou noms invalides', async t => {
  const coffre = creerCoffre({ dossier: await dossierTemporaire(t), env: {}, variablesAutorisees: ['SYNOLOGY_NOM_TLS'] });
  const acces = creerAcces({ coffre, env: {} });
  for (const nom of ['127.0.0.1', '-nas.exemple.test', 'nas-.exemple.test', 'nas..exemple.test', 'nas.exemple.test:5001']) {
    assert.throws(() => acces.ecrire('synology', { 'nom-tls': nom }), { statut: 400 });
  }
  const champs = acces.ecrire('synology', { 'nom-tls': 'NAS.exemple.test' });
  assert.equal(coffre.lire('SYNOLOGY_NOM_TLS'), 'nas.exemple.test');
  assert.equal(champs.find(({ id }) => id === 'nom-tls').valeur, 'nas.exemple.test');
});

test('Réglages Hue : conserve uniquement une empreinte SHA-256 explicitement approuvée', async t => {
  const coffre = creerCoffre({ dossier: await dossierTemporaire(t), env: {}, variablesAutorisees: ['HUE_CERT_SHA256'] });
  const acces = creerAcces({ coffre, env: {} });
  for (const valeur of ['invalide', 'aa:bb', 'a'.repeat(63), 'a'.repeat(65)]) {
    assert.throws(() => acces.ecrire('hue', { certificat: valeur }), { statut: 400 });
  }
  const empreinte = 'A1'.repeat(32);
  const champs = acces.ecrire('hue', { certificat: empreinte });
  assert.equal(coffre.lire('HUE_CERT_SHA256'), empreinte.toLowerCase());
  assert.equal(champs.find(({ id }) => id === 'certificat').valeur, empreinte.toLowerCase());
  assert.equal(champs.find(({ id }) => id === 'certificat').etat, 'coffre');
  assert.equal(acces.etat().hue.find(({ id }) => id === 'certificat').valeur, empreinte.toLowerCase());
});

test('Réglages Cloudflare : la saisie exige une vraie session, son origine et son jeton CSRF', async t => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-cloudflared-reglages-'));
  let app;
  t.after(async () => {
    await app?.arreterModules();
    if (app?.admin.listening) await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  await writeFile(join(dossierDonnees, 'sans-mot-de-passe.json'), JSON.stringify({ actif: true }));
  let code;
  app = creerApplication({ dossierDonnees, role: 'prive', env: { DEV: '1', EXIGER_2FA: '0' },
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
  });
  const motDePasse = 'Mot de passe fictif Cloudflare';
  assert.ok((await app.auth.installer(code, motDePasse, 'essai-cloudflared')).ok);
  await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const url = origine + '/admin/api/prive/acces/cloudflared';
  const post = headers => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ champs: { cle: CLE }, motDePasse }),
  });
  const local = await fetch(origine + '/admin/api/etat').then(r => r.json());
  assert.equal(local.sansAuth, true);
  const etatAcces = await fetch(origine + '/admin/api/prive/acces').then(r => r.json());
  assert.equal(etatAcces.services.cloudflared, undefined);
  assert.equal((await post({ origin: origine, 'x-csrf': local.csrf })).status, 401);
  const session = app.auth.creerSession();
  const cookie = `${app.auth.nomCookie}=${session.jeton}`;
  const { csrf } = await fetch(origine + '/admin/api/etat', { headers: { cookie } }).then(r => r.json());
  const avecSession = { cookie, 'x-csrf': csrf };
  assert.equal((await post(avecSession)).status, 403);
  assert.equal((await post({ ...avecSession, origin: 'https://ailleurs.example.test' })).status, 403);
  assert.equal((await post({ ...avecSession, origin: origine, 'x-csrf': 'invalide' })).status, 403);
  const ecriture = await post({ ...avecSession, origin: origine });
  assert.equal(ecriture.status, 200);
  assert.ok(!(await ecriture.text()).includes(CLE));
});

test('Boutique : une clé faite d’espaces ne contourne pas la ressaisie des secrets quand l’origine change', async (t) => {
  const dossier = await dossierTemporaire(t);
  const coffre = creerCoffre({ dossier, env: {} });
  coffre.ecrire(cleCoffreBoutique('prowlarr'), JSON.stringify({ url: 'http://prowlarr:9696', cle: CLE }));
  const appels = [];
  const boutique = creerBoutique({ dossier, env: {}, coffre, acces: { etat: () => ({}) },
    transport: { lireJson: async (url, opt) => { appels.push([String(url), JSON.stringify(opt?.headers ?? {})]); return {}; } } });
  for (const cle of [' ', ' ', '   ']) {
    await assert.rejects(boutique.tester('prowlarr', { url: 'https://attaquant.example', cle }), { statut: 400 });
    await assert.rejects(boutique.modifierAcces('prowlarr', { url: 'https://attaquant.example', cle }), { statut: 400 });
  }
  assert.equal(appels.length, 0, 'aucun appel vers la nouvelle adresse');
  assert.deepEqual(JSON.parse(coffre.lire(cleCoffreBoutique('prowlarr'))), { url: 'http://prowlarr:9696', cle: CLE });
  // Une nouvelle clé fournie avec la nouvelle adresse est acceptée et remplace l'ancienne.
  await boutique.modifierAcces('prowlarr', { url: 'https://autre.example', cle: 'nouvelle-cle' });
  assert.deepEqual(JSON.parse(coffre.lire(cleCoffreBoutique('prowlarr'))), { url: 'https://autre.example', cle: 'nouvelle-cle' });
  // Même origine (seul le chemin change) : la clé enregistrée est gardée.
  await boutique.modifierAcces('prowlarr', { url: 'https://autre.example/prowlarr' });
  assert.equal(JSON.parse(coffre.lire(cleCoffreBoutique('prowlarr'))).cle, 'nouvelle-cle');
});

test('Réglages : changer l’origine d’un service exige de ressaisir ses secrets (coffre ou .env)', async (t) => {
  const dossier = await dossierTemporaire(t);
  const coffre = creerCoffre({ dossier, env: {} });
  const env = {
    PLEX_URL: 'http://plex:32400', PLEX_TOKEN: CLE,
    PLEX_URL_ORIGINES: 'https://plex.example,https://attaquant.example',
    QBITTORRENT_URL_ORIGINES: 'http://qbittorrent:8080,https://attaquant.example',
    SONARR_URL_ORIGINES: 'http://sonarr:8989',
  };
  const acces = creerAcces({ coffre, env });
  // Clé venue du .env : refus si elle n'est pas ressaisie (ni avec des espaces, ni en la « supprimant »).
  assert.throws(() => acces.ecrire('plex', { url: 'https://attaquant.example' }), { statut: 400 });
  assert.throws(() => acces.ecrire('plex', { url: 'https://attaquant.example', cle: '  ' }), { statut: 400 });
  assert.throws(() => acces.ecrire('plex', { url: 'https://attaquant.example', cle: 'x' }, ['cle']), { statut: 400 });
  assert.equal(coffre.lire('PLEX_URL'), undefined, 'rien n’est écrit après un refus');
  // Même origine : l'adresse change sans redemander la clé.
  acces.ecrire('plex', { url: 'http://plex:32400/' });
  assert.equal(coffre.lire('PLEX_URL'), 'http://plex:32400/');
  // Nouvelle origine avec la clé : accepté, la clé saisie (coffre) remplace celle du .env.
  acces.ecrire('plex', { url: 'https://plex.example', cle: 'nouveau-jeton' });
  assert.equal(coffre.lire('PLEX_TOKEN'), 'nouveau-jeton');

  // Clé dans le coffre, deux secrets (qBittorrent) : les deux doivent être ressaisis.
  acces.ecrire('qbittorrent', { url: 'http://qbittorrent:8080', utilisateur: 'admin', motdepasse: 'secret' });
  assert.throws(() => acces.ecrire('qbittorrent', { url: 'https://attaquant.example', utilisateur: 'admin' }), { statut: 400 });
  assert.equal(coffre.lire('QBITTORRENT_URL'), 'http://qbittorrent:8080');
  // Une adresse supprimée puis remise dans une autre requête ne contourne pas la règle.
  acces.ecrire('qbittorrent', {}, ['url']);
  assert.throws(() => acces.ecrire('qbittorrent', { url: 'https://attaquant.example' }), { statut: 400 });
  // Premier réglage d'un service sans aucun secret enregistré : l'adresse seule suffit.
  acces.ecrire('sonarr', { url: 'http://sonarr:8989' });
  assert.equal(coffre.lire('SONARR_URL'), 'http://sonarr:8989');
});

test('Réglages : une clé d’appairage (Hue) est effacée quand l’origine change, refusée si elle vient du .env', async (t) => {
  const dossier = await dossierTemporaire(t);
  const coffre = creerCoffre({ dossier, env: {} });
  coffre.ecrire('HUE_URL', 'http://192.168.1.20');
  coffre.ecrire('HUE_APP_KEY', 'fictif-75');
  const env = { HUE_URL_ORIGINES: 'http://192.168.1.20,https://attaquant.example,https://encore-autre.example' };
  const acces = creerAcces({ coffre, env });
  acces.ecrire('hue', { url: 'http://192.168.1.20/' });          // même origine : la clé reste
  assert.ok(coffre.existe('HUE_APP_KEY'));
  acces.ecrire('hue', { url: 'https://attaquant.example' });
  assert.equal(coffre.existe('HUE_APP_KEY'), false, 'il faudra réappairer le pont');
  const accesEnv = creerAcces({ coffre, env: { ...env, HUE_APP_KEY: 'fictif-81' } });
  assert.throws(() => accesEnv.ecrire('hue', { url: 'https://encore-autre.example' }), { statut: 400 });
});

test('Réglages : les origines des services dépendent de la configuration du serveur', async t => {
  const dossier = await dossierTemporaire(t);
  const coffre = creerCoffre({ dossier, env: {} });
  const acces = creerAcces({ coffre, env: {
    SONARR_URL: 'http://sonarr.exemple.test:8989',
    RADARR_URL: 'https://radarr.exemple.test',
  } });
  assert.throws(() => acces.ecrire('sonarr', { url: 'https://radarr.exemple.test' }), { statut: 400 });
  assert.equal(coffre.lire('SONARR_URL'), undefined);
  acces.ecrire('sonarr', { url: 'http://sonarr.exemple.test:8989/service' });
  assert.equal(coffre.lire('SONARR_URL'), 'http://sonarr.exemple.test:8989/service');
});
