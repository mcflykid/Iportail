// Corrections de la revue de sécurité du 26/11/2026 : changer l'adresse d'un service ne doit jamais envoyer
// une clé déjà enregistrée (coffre ou .env) à la nouvelle adresse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAcces } from '../server/prive/acces.js';
import { creerBoutique } from '../server/prive/boutique.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { cleCoffreBoutique } from '../server/catalogue/services-retires.js';

const CLE = 'cle-enregistree-0123456789abcdef';

async function dossierTemporaire(t) {
  const dossier = await mkdtemp(join(tmpdir(), 'nexus-corrections-acces-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  return dossier;
}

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
