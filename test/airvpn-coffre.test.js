import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerAcces } from '../server/prive/acces.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre, VARIABLES_COFFRE } from '../server/prive/coffre-portable.js';
import { reprendreAccesServeur } from '../server/prive/reprendre-acces.js';
import { creerApplication } from './serveur-fixture.mjs';

test('la clé API AirVPN se remplace et s’efface dans le coffre sans pouvoir être révélée', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-airvpn-coffre-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const env = { AIRVPN_API_KEY: 'cle-fictive-hors-coffre' };
  const options = { dossier, variablesAutorisees: VARIABLES_COFFRE, lectureStricte: true, env };
  const coffre = creerCoffre(options);
  const acces = creerAcces({ coffre, env });
  assert.equal(acces.etat().airvpn[0].etat, 'absent');
  assert.equal(acces.reveler('airvpn', 'cle'), null);
  const premiere = 'premiere-cle-fictive-airvpn';
  const seconde = 'seconde-cle-fictive-airvpn';
  const resultat = acces.ecrire('airvpn', { cle: premiere });
  assert.equal(resultat[0].etat, 'coffre');
  assert.equal(resultat[0].revelable, false);
  assert.doesNotMatch(JSON.stringify(resultat), /premiere-cle-fictive/);
  assert.doesNotMatch(await readFile(join(dossier, 'coffre.json'), 'utf8'), /premiere-cle-fictive/);
  assert.ok(creerCoffre(options).lire('AIRVPN_API_KEY') === premiere);
  assert.throws(() => acces.ecrire('airvpn', { url: 'https://exemple.test' }), /Champ inconnu/);
  assert.throws(() => acces.ecrire('airvpn', { cle: 'a'.repeat(257) }), /Clé AirVPN invalide/);
  assert.throws(() => acces.ecrire('airvpn', { cle: 'cle fictive' }), /Clé AirVPN invalide/);
  acces.ecrire('airvpn', { cle: seconde });
  assert.ok(creerCoffre(options).lire('AIRVPN_API_KEY') === seconde);
  assert.equal(acces.reveler('airvpn', 'cle'), null);
  assert.equal(acces.ecrire('airvpn', {}, ['cle'])[0].etat, 'absent');
  assert.equal(creerCoffre(options).lire('AIRVPN_API_KEY'), undefined);
  assert.equal(reprendreAccesServeur(coffre, env), 0);
  assert.equal(coffre.lire('AIRVPN_API_KEY'), undefined);
});

test('AirVPN restaure la clé et l’appareil depuis une archive chiffrée', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-airvpn-portable-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const destination = join(dossier, 'destination');
  await mkdir(destination);
  const ouvrir = dossier => creerCoffre({ dossier, env: {}, variablesAutorisees: VARIABLES_COFFRE });
  const coffre = ouvrir(dossier);
  const acces = creerAcces({ coffre, env: {} });
  const appareil = () => acces.etat().airvpn.find(c => c.id === 'appareil');
  assert.equal(appareil()?.valeur, '', 'aucun appareil épinglé par défaut');
  assert.throws(() => acces.ecrire('airvpn', { appareil: 'https://exemple.test' }), /Nom d’appareil invalide/);
  const cle = 'cle-fictive-airvpn-archive';
  acces.ecrire('airvpn', { cle, appareil: 'Appareil de test' });
  assert.equal(appareil().valeur, 'Appareil de test');
  assert.equal(appareil().etat, 'coffre');
  const phrase = 'Phrase fictive pour AirVPN';
  const { archive } = await creerPortabiliteCoffre(coffre, {}).exporter(phrase);
  assert.ok(!archive.includes(cle));
  const restaure = ouvrir(destination);
  const portabilite = creerPortabiliteCoffre(restaure, {});
  const plan = await portabilite.apercu(archive, phrase);
  assert.deepEqual(plan.ajouts, ['AIRVPN_API_KEY', 'AIRVPN_APPAREIL']);
  await portabilite.importer(archive, phrase, plan.empreinte);
  assert.ok(restaure.lire('AIRVPN_API_KEY') === cle);
  assert.equal(restaure.lire('AIRVPN_APPAREIL'), 'Appareil de test');
  assert.equal(creerAcces({ coffre: restaure, env: {} }).reveler('airvpn', 'cle'), null);
  acces.ecrire('airvpn', {}, ['appareil']);
  assert.equal(appareil().valeur, '');
});

test('Réglages AirVPN exige une vraie session, son origine et son jeton CSRF', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-airvpn-reglages-'));
  const racineModules = join(dossier, 'modules');
  const module = join(racineModules, 'airvpn');
  const dossierDonnees = join(dossier, 'donnees');
  await mkdir(module, { recursive: true });
  await mkdir(dossierDonnees);
  await writeFile(join(module, 'manifest.json'), JSON.stringify({ id: 'airvpn', contrat: 1, portee: 'privee', sessionReelle: true, routes: ['/admin/api/prive/airvpn/'] }));
  await writeFile(join(dossierDonnees, 'sans-mot-de-passe.json'), JSON.stringify({ actif: true }));
  const journal = [];
  const app = creerApplication({
    dossierDonnees, racineModules, role: 'prive',
    env: { DEV: '1', EXIGER_2FA: '0' }, journal: message => journal.push(message),
  });
  t.after(async () => {
    await app.arreterModules();
    await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true });
  });
  await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const post = (chemin, corps, headers = {}) => fetch(origine + '/admin/api/' + chemin, {
    method: 'POST', headers: { origin: origine, 'content-type': 'application/json', ...headers }, body: JSON.stringify(corps),
  });
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journal.join('\n'))?.[1];
  const motDePasse = 'Mot de passe fictif AirVPN';
  const utilisateur = 'essai-airvpn';
  const identifiants = { utilisateur, motDePasse };
  assert.equal((await post('installer', { code, ...identifiants, confirmationMotDePasse: identifiants.motDePasse })).status, 200);
  const route = 'prive/acces/airvpn';
  const cle = 'cle-fictive-requete-airvpn';
  const corps = { champs: { cle }, motDePasse };
  const local = await fetch(origine + '/admin/api/etat').then(r => r.json());
  assert.equal((await post(route, corps, { 'x-csrf': local.csrf })).status, 401);
  const connexion = await post('connexion', identifiants);
  assert.equal(connexion.status, 200);
  const cookie = connexion.headers.get('set-cookie').split(';')[0];
  const { csrf } = await connexion.json();
  const session = { cookie, 'x-csrf': csrf };
  assert.equal((await post(route, corps, { cookie })).status, 403);
  assert.equal((await post(route, corps, { ...session, origin: 'https://exemple.test' })).status, 403);
  const ecriture = await post(route, corps, session);
  assert.equal(ecriture.status, 200);
  assert.doesNotMatch(await ecriture.text(), /cle-fictive-requete/);
  const revelation = await post(route + '/reveler', {}, session);
  assert.deepEqual(await revelation.json(), { valeurs: {} });
  assert.ok(journal.every(message => !message.includes(cle)));
});
