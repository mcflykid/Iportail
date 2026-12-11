import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerEnvironnementPrive } from '../../../server/prive/acces.js';
import { creerCoffre } from '../../../server/prive/coffre.js';
import { origineAutorisee } from '../../../server/socle.js';
import { creerSourcesAirvpn } from '../sources.mjs';

const origineAirvpn = 'https://airvpn.org';
const origineGluetun = 'http://gluetun.test:8000';
const cleFictive = 'cle-fictive-airvpn';
const session = {
  device_name: 'Routeur Exemple', server_location: 'Ville de test', server_bw: 2000,
  speed_read: 20000, speed_write: 15000, exit_ipv6: '2001:db8::10', vpn_ipv4: '198.51.100.2', vpn_ipv6: 'fd00::2',
  server_name: 'Serveur Démo', server_country_code: 'fr', exit_ip: '203.0.113.42',
  connected_since_unix: 1_800_000_000, bytes_read: '42', bytes_write: 0,
};

function sources(options = {}) {
  const env = options.env ?? { GLUETUN_URL: origineGluetun, GLUETUN_API_KEY: 'cle-fictive-gluetun' };
  let cle = cleFictive, revision = 0, maintenant = 1_800_001_000_000;
  const appels = [];
  const reponses = {
    '/v1/vpn/status': { status: 'running' },
    '/v1/publicip/ip': { public_ip: '203.0.113.42' },
    '/v1/portforward': { port: 42424 },
    '/api/userinfo/': { result: 'ok', user: { premium: true, expiration_days: 100, expiration_unix: 1_810_000_000, login: cle }, sessions: [session] },
    '/api/status/': { result: 'ok', servers: [{ public_name: 'Serveur Démo', currentload: 38, health: 'ok' }] },
  };
  const appeler = async (cible, options) => {
    const url = new URL(cible);
    appels.push([url, options]);
    return Response.json(reponses[url.pathname] ?? {}, { status: reponses[url.pathname] ? 200 : 503 });
  };
  return {
    appels, reponses, changerCle: valeur => { cle = valeur; revision++; }, avancer: ms => { maintenant += ms; },
    lire: creerSourcesAirvpn({
      lireAdresseGluetun: () => env.GLUETUN_URL, lireCleGluetun: () => env.GLUETUN_API_KEY,
      autoriserOrigineGluetun: origine => origineAutorisee(env, 'GLUETUN_URL', origine, undefined, options.lireOrigineGluetun?.()),
      lireCle: () => cle, etatCle: () => ({ presente: Boolean(cle), revision }),
      appelerAirvpn: appeler, appelerGluetun: appeler, horloge: () => maintenant,
      ...options,
      ...(options.lireCle && !options.etatCle && { etatCle: () => ({ presente: false, revision: 0 }) }),
    }),
  };
}

test('Gluetun attend la clé du fournisseur limité avant la lecture', async () => {
  const { lire, appels } = sources({ lireCleGluetun: async () => 'cle-de-test' });
  assert.equal((await lire()).gluetun.etat, 'actif');
  const consultation = appels.find(([url]) => url.pathname === '/v1/vpn/status');
  assert.equal(new Headers(consultation[1].headers).get('X-API-Key'), 'cle-de-test');
});

test('la collecte projette les données de lecture et applique un cache commun', async () => {
  const { lire, appels } = sources();
  const [donnees, concurrent] = await Promise.all([lire(), lire()]);
  assert.deepEqual(donnees, concurrent);
  assert.equal(appels.length, 5);
  assert.deepEqual(donnees.gluetun, {
    etat: 'actif', ipDisponible: true, port: 42424, serveur: 'Serveur Démo', pays: 'FR', depuis: 1_800_000_000,
  });
  assert.deepEqual(donnees.compte, { etat: 'disponible', actif: true, expiration: 1_810_000_000, joursRestants: 100 });
  assert.deepEqual(donnees.sessions, []);
  assert.equal(donnees.sessionSuivie.appareil, 'Routeur Exemple');
  assert.equal(donnees.appareilSuivi, 'Routeur Exemple');
  assert.equal(donnees.choixAppareil, 'sortie');
  assert.equal(donnees.sessionSuivie.ville, 'Ville de test');
  assert.equal(donnees.sessionSuivie.debitEnvoi, 20000);
  assert.equal(donnees.sessionSuivie.debitReception, 15000);
  assert.equal(donnees.sessionSuivie.releve, donnees.releve);
  assert.ok(donnees.sessionSuivie.releve > 0);
  assert.equal(donnees.sessionSuivie.capacite, 2000);
  assert.equal(donnees.sessionSuivie.adressesDisponibles, true);
  assert.doesNotMatch(JSON.stringify(donnees), /203\.0\.113|2001:db8|198\.51\.100/);
  const detail = await lire({ adresses: true });
  assert.equal(detail.sessionSuivie.adresses.sortie, '203.0.113.42');
  assert.equal(detail.sessionSuivie.adresses.sortie6, '2001:db8::10');
  assert.equal(detail.sessionSuivie.adresses.vpn4, '198.51.100.2');
  assert.equal(appels.length, 5);
  assert.deepEqual(donnees.serveurs, [{ nom: 'Serveur Démo', charge: 38, etat: 'ok' }]);
  assert.doesNotMatch(JSON.stringify(donnees), /cle-fictive/);
  const airvpn = appels.filter(([url]) => url.origin === origineAirvpn);
  assert.deepEqual(airvpn.map(([url, options]) => options.method + ' ' + url.pathname), [
    'GET /api/userinfo/', 'GET /api/status/',
  ]);
  assert.equal(new Headers(airvpn[0][1].headers).get('API-KEY'), cleFictive);
  assert.equal(new Headers(airvpn[1][1].headers).get('API-KEY'), null);
  for (const [url, options] of appels) {
    assert.equal(url.search, '');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
    assert.equal(options.method, 'GET');
    if (url.pathname.startsWith('/v1/')) {
      assert.equal(url.origin, origineGluetun);
      assert.equal(options.headers['X-API-Key'], 'cle-fictive-gluetun');
    }
  }
});

test('plusieurs sessions sur une même IP ne désignent pas la session Gluetun', async () => {
  const { lire, reponses } = sources();
  reponses['/api/userinfo/'].sessions.push({ ...session, server_name: 'Autre Démo' });
  delete reponses['/v1/portforward'];
  const { gluetun, sessions } = await lire();
  assert.equal(gluetun.etat, 'actif');
  assert.equal(gluetun.port, null);
  assert.equal(gluetun.serveur, null);
  assert.equal(gluetun.depuis, null);
  assert.equal(sessions.length, 2);
});

test('sans appareil épinglé, la session de la connexion Gluetun est suivie, sinon la première si l’IP Gluetun est inconnue', async () => {
  const tablette = { ...session, device_name: 'Tablette Exemple', exit_ip: '198.51.100.9', server_name: 'Autre Démo' };
  const connecte = sources();
  connecte.reponses['/api/userinfo/'].sessions = [tablette, session];
  const suivie = await connecte.lire();
  assert.equal(suivie.appareilSuivi, 'Routeur Exemple');
  assert.equal(suivie.sessionSuivie.appareil, 'Routeur Exemple');
  assert.deepEqual(suivie.sessions.map(s => s.appareil), ['Tablette Exemple']);

  // Une IP Gluetun connue qu'aucune session ne porte prouve qu'aucune n'est celle de Gluetun.
  const sansCorrespondance = sources();
  sansCorrespondance.reponses['/api/userinfo/'].sessions = [tablette, session];
  sansCorrespondance.reponses['/v1/publicip/ip'] = { public_ip: '192.0.2.77' };
  const autreSortie = await sansCorrespondance.lire();
  assert.equal(autreSortie.appareilSuivi, null);
  assert.equal(autreSortie.sessionSuivie, null);
  assert.equal(autreSortie.gluetun.serveur, null);
  assert.equal(autreSortie.gluetun.depuis, null);
  assert.equal(autreSortie.sessions.length, 2);

  // IP Gluetun inconnue : la première session du compte est suivie.
  const ipInconnue = sources();
  ipInconnue.reponses['/api/userinfo/'].sessions = [tablette, session];
  delete ipInconnue.reponses['/v1/publicip/ip'];
  const premiere = await ipInconnue.lire();
  assert.equal(premiere.gluetun.ipDisponible, false);
  assert.equal(premiere.appareilSuivi, 'Tablette Exemple');
  assert.equal(premiere.sessionSuivie.appareil, 'Tablette Exemple');

  const vide = sources();
  vide.reponses['/api/userinfo/'].sessions = [];
  const aucune = await vide.lire();
  assert.equal(aucune.appareilSuivi, null);
  assert.equal(aucune.sessionSuivie, null);
});

test('un appareil épinglé est comparé sans distinction de casse et n’a pas de repli', async () => {
  let appareil = 'rOuTeUr eXeMpLe';
  const { lire, reponses } = sources({ lireAppareil: () => appareil });
  reponses['/api/userinfo/'].sessions.push({ ...session, device_name: 'Tablette Exemple', server_name: 'Autre Démo' });
  assert.equal((await lire()).sessionSuivie.appareil, 'Routeur Exemple');
  appareil = 'tablette exemple';
  const autre = await lire();
  assert.equal(autre.sessionSuivie.appareil, 'Tablette Exemple');
  assert.equal(autre.choixAppareil, 'epingle');
  assert.equal(autre.sessions[0].appareil, 'Routeur Exemple');
  appareil = 'inconnu';
  const absent = await lire();
  assert.equal(absent.sessionSuivie, null);
  assert.equal(absent.appareilSuivi, 'inconnu');
  assert.equal(absent.choixAppareil, null);
});

test('Gluetun peut remplacer son champ port historique par une liste', async () => {
  const { lire, reponses } = sources();
  reponses['/v1/portforward'] = { ports: [42425, 42426] };
  assert.equal((await lire()).gluetun.port, 42425);
});

test('Gluetun suit la seule origine serveur sélectionnée dans le coffre et garde des chemins fixes', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-gluetun-airvpn-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const autre = 'http://gluetun-b.test:8000';
  const env = { GLUETUN_URL_ORIGINES: origineGluetun + ',' + autre, GLUETUN_API_KEY: 'cle-fictive-gluetun' };
  const coffre = creerCoffre({ dossier, env: {} });
  const selection = creerEnvironnementPrive(env, coffre);
  const { lire, appels } = sources({ env, lireAdresseGluetun: () => selection.GLUETUN_URL, lireCle: () => undefined });
  assert.equal((await lire()).gluetun.etat, 'non-configure');
  coffre.ecrire('GLUETUN_URL', origineGluetun + '/chemin-fictif');
  assert.equal((await lire()).gluetun.etat, 'actif');
  coffre.ecrire('GLUETUN_URL', autre);
  assert.equal((await lire()).gluetun.etat, 'actif');
  coffre.ecrire('GLUETUN_URL', 'http://autre-origine.test:8000');
  assert.equal((await lire()).gluetun.etat, 'non-configure');
  assert.deepEqual(appels.map(([url]) => url.href), [origineGluetun, autre].flatMap(origine =>
    ['/v1/vpn/status', '/v1/publicip/ip', '/v1/portforward'].map(chemin => origine + chemin)));
});

test('une adresse Gluetun importée avec le coffre est suivie, comme pour le reste du portail', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-gluetun-importe-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  // Aucune origine dans l'environnement : seule l'approbation enregistrée par l'import du coffre l'autorise.
  const env = { GLUETUN_API_KEY: 'cle-fictive-gluetun' };
  const coffre = creerCoffre({ dossier, env: {} });
  coffre.importerLot([['GLUETUN_URL', origineGluetun]], [{ variable: 'GLUETUN_URL', origine: origineGluetun }]);
  const selection = creerEnvironnementPrive(env, coffre);
  assert.equal(selection.GLUETUN_URL, origineGluetun, 'le portail accepte déjà cette adresse');
  const { lire } = sources({ env, lireAdresseGluetun: () => selection.GLUETUN_URL,
    lireOrigineGluetun: () => coffre.origineImportee('GLUETUN_URL') });
  const donnees = await lire();
  assert.equal(donnees.gluetun.etat, 'actif');
  assert.equal(donnees.sessionSuivie?.serveur, 'Serveur Démo');
  // Une autre origine que celle approuvée reste refusée.
  const refus = sources({ env, lireAdresseGluetun: () => 'http://autre-origine.test:8000',
    lireOrigineGluetun: () => coffre.origineImportee('GLUETUN_URL') });
  assert.equal((await refus.lire()).gluetun.etat, 'non-configure');
});

test('seule une modification de la clé renouvelle le compte, dont le retrait masque les données', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-airvpn-revision-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const variable = 'AIRVPN_API_KEY';
  const coffre = creerCoffre({ dossier, env: {}, variablesVersionnees: [variable] });
  coffre.ecrire(variable, cleFictive);
  const { lire, appels, reponses } = sources({
    lireCle: () => coffre.lire(variable),
    etatCle: () => ({ presente: coffre.existe(variable), revision: coffre.version(variable) }),
  });
  const lecturesCompte = () => appels.filter(([url]) => url.pathname === '/api/userinfo/').length;
  assert.equal((await lire()).compte.etat, 'disponible');
  coffre.ecrire('PLEX_TOKEN', 'autre-acces-fictif');
  assert.equal((await lire()).compte.etat, 'disponible');
  assert.equal(lecturesCompte(), 1);
  coffre.ecrire(variable, 'autre-cle-fictive');
  reponses['/api/userinfo/'] = { error: 'Réponse de test avec autre-cle-fictive' };
  const refuse = await lire();
  assert.equal(refuse.compte.etat, 'indisponible');
  assert.deepEqual(refuse.sessions, []);
  assert.doesNotMatch(JSON.stringify(refuse), /cle-fictive/);
  assert.equal(lecturesCompte(), 2);
  coffre.ecrire(variable, '');
  assert.equal((await lire()).compte.etat, 'non-configure');
  assert.equal(lecturesCompte(), 2);
});

test('la rotation de la clé reste soumise au plafond partagé des deux lectures AirVPN', async () => {
  const { lire, changerCle, appels, avancer } = sources();
  for (let i = 0; i < 13; i++) {
    changerCle('cle-fictive-' + i);
    await lire();
  }
  const lecturesAirvpn = () => appels.filter(([url]) => url.origin === origineAirvpn).length;
  assert.equal(lecturesAirvpn(), 12);
  avancer(600_000);
  // La valeur expirée est servie tout de suite ; le renouvellement part en fond et compte dans le plafond.
  assert.equal((await lire()).compte.etat, 'disponible');
  await lire.attendre();
  assert.equal(lecturesAirvpn(), 14);
});

test('une lecture de fond reste soumise au plafond partagé', async () => {
  const { lire, changerCle, appels, avancer } = sources();
  for (let i = 0; i < 13; i++) {
    changerCle('cle-fictive-' + i);
    await lire();
  }
  const lecturesAirvpn = () => appels.filter(([url]) => url.origin === origineAirvpn).length;
  assert.equal(lecturesAirvpn(), 12);
  avancer(61_000);                    // le cache du compte expire, la fenêtre de 10 min reste pleine
  await lire();                       // sert le cache et lance le renouvellement de fond
  await lire.attendre();
  assert.equal(lecturesAirvpn(), 12); // le plafond refuse aussi la lecture de fond
});

test('une adresse IPv6 avec zone ne rend pas les autres données indisponibles', async () => {
  const { lire, reponses } = sources();
  reponses['/api/userinfo/'].sessions = [{ ...session, vpn_ipv6: 'fe80::1%test' }];
  const donnees = await lire({ adresses: true });
  assert.equal(donnees.compte.etat, 'disponible');
  assert.equal(donnees.sessionSuivie.adresses.vpn6, null);
});

test('une heure de relevés chiffrés suit la session, sans adresse, et repart à vide avec une autre clé', async () => {
  const { lire, avancer, reponses, changerCle } = sources();
  const premier = await lire();
  assert.deepEqual(Object.keys(premier.releves), ['reception', 'envoi', 'charge']);
  assert.deepEqual([premier.releves.reception.at(-1), premier.releves.envoi.at(-1), premier.releves.charge.at(-1)], [15000, 20000, 38]);
  assert.equal(premier.releves.charge.length, 60);
  reponses['/api/userinfo/'].sessions = [{ ...session, speed_write: 45000 }];
  avancer(61_000);
  await lire();
  await lire.attendre();
  const deuxieme = await lire();
  assert.deepEqual(deuxieme.releves.reception.slice(-2), [15000, 45000]);
  assert.doesNotMatch(JSON.stringify(deuxieme.releves), /203\.0\.113|2001:db8|198\.51\.100|Routeur/);
  changerCle('autre-cle-fictive');
  const autre = await lire();
  assert.deepEqual(autre.releves.reception.filter(v => v !== null), [45000]);
  changerCle('');
  assert.equal((await lire()).releves, null);
});

test('la collecte de fond lit une fois par minute seulement avec une clé, et s’arrête', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let presente = false;
  const { lire, appels } = sources({ etatCle: () => ({ presente, revision: 0 }) });
  const arreter = lire.demarrer();
  t.mock.timers.tick(60_000);
  await lire.attendre();
  assert.equal(appels.length, 0);
  presente = true;
  t.mock.timers.tick(60_000);
  await new Promise(setImmediate);
  await lire.attendre();
  assert.ok(appels.some(([url]) => url.pathname === '/api/userinfo/'));
  const avant = appels.length;
  arreter();
  t.mock.timers.tick(600_000);
  await new Promise(setImmediate);
  assert.equal(appels.length, avant);
});
