// Coffre de clés et « Accès API » saisis dans l'interface : chiffrement, jamais de relecture d'une clé, effet immédiat sur les sources.
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerAcces, adresseValide } from '../server/prive/acces.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { creerApplication } from './serveur-fixture.mjs';

const SECRET = 'fictif-13';

test('le coffre chiffre sur disque, relit après redémarrage et refuse les noms hors liste', () => {
  const d = mkdtempSync(join(tmpdir(), 'coffre-'));
  try {
    const c = creerCoffre({ dossier: d, env: {} });
    c.ecrire('SONARR_API_KEY', SECRET);
    assert.equal(c.lire('SONARR_API_KEY'), SECRET);
    const brut = readFileSync(join(d, 'coffre.json'), 'utf8');
    assert.ok(!brut.includes(SECRET), 'jamais en clair sur le disque');
    assert.equal(statSync(join(d, 'coffre.json')).mode & 0o077, 0, 'droits 600');
    assert.equal(statSync(join(d, 'coffre.cle')).mode & 0o077, 0, 'clé du coffre en droits 600');
    assert.throws(() => c.ecrire('PATH', 'x'), /invalide/);
    assert.throws(() => c.ecrire('SONARR_API_KEY', 'a\nb'), /invalide/);
    const relu = creerCoffre({ dossier: d, env: {} });
    assert.equal(relu.lire('SONARR_API_KEY'), SECRET, 'persiste après redémarrage');
    relu.ecrire('SONARR_API_KEY', '');
    assert.equal(relu.existe('SONARR_API_KEY'), false, 'valeur vide = suppression');
    // un coffre altéré est ignoré (le .env reste utilisé), sans planter
    c.ecrire('SONARR_API_KEY', SECRET);
    writeFileSync(join(d, 'coffre.json'), brut.replace(/"data":"/, '"data":"AAAA'));
    assert.equal(creerCoffre({ dossier: d, env: {}, journal() {} }).existe('SONARR_API_KEY'), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('adresses de service : http(s) sans identifiant ni paramètres ; jamais l’adresse « métadonnées »', () => {
  assert.equal(adresseValide('http://sonarr:8989'), true);
  assert.equal(adresseValide('https://exemple.local/'), true);
  for (const mauvaise of ['ftp://x', 'http://u:p@x', 'http://x/?k=1', 'http://x/#a', 'javascript:alert(1)', 'http://169.254.169.254/', '', 'x'.repeat(300)])
    assert.equal(adresseValide(mauvaise), false, mauvaise);
});

test('l’accès API n’expose jamais une clé : seulement son état', () => {
  const d = mkdtempSync(join(tmpdir(), 'acces-'));
  try {
    const coffre = creerCoffre({ dossier: d, env: {} });
    const acces = creerAcces({ coffre, env: { RADARR_API_KEY: 'depuis-le-env', RADARR_URL: 'http://radarr:7878', SONARR_URL_ORIGINES: 'http://sonarr:8989' } });
    assert.equal(acces.etat().radarr.find((c) => c.id === 'cle').etat, 'serveur');
    acces.ecrire('sonarr', { url: 'http://sonarr:8989', cle: SECRET });
    const etat = acces.etat().sonarr;
    assert.equal(etat.find((c) => c.id === 'cle').etat, 'coffre');
    assert.equal(etat.find((c) => c.id === 'url').valeur, 'http://sonarr:8989');
    assert.ok(!JSON.stringify(acces.etat()).includes(SECRET) && !JSON.stringify(acces.etat()).includes('depuis-le-env'));
    assert.throws(() => acces.ecrire('inconnu', {}), /inconnu/);
    assert.throws(() => acces.ecrire('sonarr', { variable: 'x' }), /inconnu/);
    assert.throws(() => acces.ecrire('sonarr', { url: 'ftp://x' }), /invalide/);
    acces.ecrire('sonarr', {}, ['cle']);
    assert.equal(acces.etat().sonarr.find((c) => c.id === 'cle').etat, 'absent');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('une adresse et une clé saisies passent tout de suite du mode démonstration au mode réel', async () => {
  const d = mkdtempSync(join(tmpdir(), 'src-'));
  try {
    const coffre = creerCoffre({ dossier: d, env: {} });
    const appels = [];
    const env = { SONARR_URL_ORIGINES: 'http://sonarr.invalid:8989' };
    const sources = creerSourcesPrivees({ env, journal() {}, coffre, appelerHttp: async (url) => { appels.push(String(url)); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); } });
    assert.equal((await sources.lire('service', 'sonarr')).demo, true);
    creerAcces({ coffre, env }).ecrire('sonarr', { url: 'http://sonarr.invalid:8989', cle: SECRET });
    await assert.rejects(sources.lire('service', 'sonarr'), (e) => e.statut === 503 || appels.length > 0, 'la source tente maintenant le vrai service');
    assert.ok(appels.every((u) => !u.includes(SECRET)), 'la clé ne passe jamais dans une adresse');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('route privée : écrire un accès demande une session, ne renvoie jamais la clé et la range chiffrée', async () => {
  const d = mkdtempSync(join(tmpdir(), 'route-'));
  const journaux = [];
  const app = creerApplication({ dossierDonnees: d, env: { EXIGER_2FA: '0', SONARR_URL_ORIGINES: 'http://sonarr:8989' }, role: 'prive', journal: (m) => journaux.push(m) });
  const base = await new Promise((ok) => app.admin.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${app.admin.address().port}`)));
  const MDP = 'un-mot-de-passe-de-test-solide';
  try {
    const post = (u, corps, h = {}) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...h }, body: JSON.stringify(corps) });
    assert.equal((await post('/admin/api/prive/acces/sonarr', { champs: { cle: SECRET } })).status, 401, 'sans session');
    const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
    assert.equal((await post('/admin/api/installer', { code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP })).status, 200);
    const c = await post('/admin/api/connexion', { utilisateur: 'proprietaire', motDePasse: MDP });
    assert.equal(c.status, 200);
    const session = { cookie: c.headers.get('set-cookie').split(';')[0], 'x-csrf': (await c.json()).csrf };
    // Modifier une clé redemande le mot de passe administrateur (26/11/2026), hors des 15 minutes qui suivent une saisie
    // dans la même session (#869) : une session ouverte sans saisie le demande.
    const { jeton } = app.auth.creerSession();
    const sansSaisie = { cookie: app.auth.nomCookie + '=' + jeton, 'x-csrf': app.auth.session({ headers: { cookie: app.auth.nomCookie + '=' + jeton } }).csrf };
    assert.equal((await post('/admin/api/prive/acces/sonarr', { champs: { cle: SECRET } }, sansSaisie)).status, 400, 'clé sans mot de passe');
    const ok = await post('/admin/api/prive/acces/sonarr', { champs: { url: 'http://sonarr:8989', cle: SECRET }, motDePasse: MDP }, session);
    assert.equal(ok.status, 200);
    assert.ok(!(await ok.text()).includes(SECRET), 'la réponse ne contient jamais la clé');
    const etat = await (await fetch(base + '/admin/api/prive/acces', { headers: { cookie: session.cookie } })).text();
    assert.ok(!etat.includes(SECRET));
    assert.match(etat, /"etat":"coffre"/);
    assert.ok(!readFileSync(join(d, 'coffre.json'), 'utf8').includes(SECRET), 'chiffrée sur disque');
    assert.ok(!journaux.join('\n').includes(SECRET), 'jamais dans le journal');
    assert.equal((await post('/admin/api/prive/acces/sonarr', { champs: { url: 'ftp://x' } }, session)).status, 400);
    assert.equal((await post('/admin/api/prive/acces/inconnu', { champs: {} }, session)).status, 404);
    // la route publique n'existe pas
  } finally { app.admin.close(); app.admin.closeAllConnections(); rmSync(d, { recursive: true, force: true }); }
});

test('révéler et exporter le coffre exigent une session authentifiée', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'coffre-session-'));
  const journal = [];
  writeFileSync(join(dossier, 'sans-mot-de-passe.json'), JSON.stringify({ actif: true }));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive',
    env: { DEV: '1', EXIGER_2FA: '0', SONARR_API_KEY: SECRET }, journal: message => journal.push(message) });
  const base = await new Promise(resolve => app.admin.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + app.admin.address().port)));
  t.after(async () => {
    await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
    rmSync(dossier, { recursive: true, force: true });
  });
  const post = (chemin, corps, headers = {}) => fetch(base + '/admin/api/' + chemin, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...headers }, body: JSON.stringify(corps),
  });
  const motDePasse = 'le-mot-de-passe-est-fictif';
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journal.join('\n'))?.[1];
  assert.equal((await post('installer', { code, utilisateur: 'test-coffre', motDePasse, confirmationMotDePasse: motDePasse })).status, 200);
  const etat = await fetch(base + '/admin/api/etat').then(r => r.json());
  assert.equal(etat.sansAuth, true);
  const chemin = 'prive/acces/sonarr/reveler';
  for (const action of [chemin, 'prive/coffre/exporter']) {
    const refus = await post(action, {}, { 'x-csrf': etat.csrf });
    assert.equal(refus.status, 401);
    assert.ok(!(await refus.text()).includes(SECRET));
  }
  const connexion = await post('connexion', { utilisateur: 'test-coffre', motDePasse });
  assert.equal(connexion.status, 200);
  const cookie = connexion.headers.get('set-cookie').split(';')[0];
  const { csrf } = await connexion.json();
  assert.equal((await post(chemin, {}, { cookie })).status, 403);
  const resultat = await post(chemin, {}, { cookie, 'x-csrf': csrf });
  assert.equal(resultat.status, 200);
  assert.equal(resultat.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await resultat.json(), { valeurs: { cle: SECRET } });
  assert.ok(journal.every(message => !message.includes(SECRET)));
});

test('le coffre ignore les anciennes variables des services retirés et conserve les autres', (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'coffre-migration-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const cle = randomBytes(32), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cle, iv);
  const services = ['transmission', 'beszelagent', 'scrutiny', 'lidarr', 'immich', 'jellyfin', 'komga', 'grafana', 'freshrss'];
  const retires = services.flatMap((service) => [
    service.toUpperCase() + '_URL',
    'BOUTIQUE_' + service.toUpperCase() + '_URL',
    'BOUTIQUE_' + createHash('sha256').update(service).digest('hex').slice(0, 20).toUpperCase() + '_TOKEN',
  ]);
  retires.push('BESZEL_AGENT_ID', 'FRESHRSS_TOKEN_FILE');
  const entrees = Object.fromEntries(retires.map((nom) => [nom, SECRET]));
  const conserves = { SONARR_API_KEY: SECRET, BESZEL_TOKEN: SECRET, BESZEL_URL: 'http://beszel.example.test' };
  const data = Buffer.concat([c.update(JSON.stringify({ ...entrees, ...conserves })), c.final()]);
  const brut = JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
  const fichier = join(dossier, 'coffre.json');
  writeFileSync(fichier, brut, { mode: 0o600 });
  const coffre = creerCoffre({ dossier, env: { COFFRE_CLE: cle.toString('hex') }, lectureStricte: true });
  assert.deepEqual(coffre.noms(), Object.keys(conserves));
  for (const [nom, valeur] of Object.entries(conserves)) assert.equal(coffre.lire(nom), valeur);
  for (const nom of retires) {
    assert.equal(coffre.lire(nom), undefined);
    assert.throws(() => coffre.ecrire(nom, SECRET), /invalide/);
  }
  assert.equal(readFileSync(fichier, 'utf8'), brut);
});

test('clé du coffre disparue : l’ancien coffre est mis de côté, jamais écrasé (26/11/2026)', async () => {
  const { mkdtemp, rm, readdir, readFile, unlink } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join: joindre } = await import('node:path');
  const { creerCoffre: creer } = await import('../server/prive/coffre.js');
  const dossier = await mkdtemp(joindre(tmpdir(), 'nexus-coffre-perdu-'));
  try {
    const premier = creer({ dossier, env: {} });
    premier.ecrireLot([['SONARR_API_KEY', 'cle-tres-importante']]);
    const avant = await readFile(joindre(dossier, 'coffre.json'), 'utf8');
    await unlink(joindre(dossier, 'coffre.cle'));
    const messages = [];
    const second = creer({ dossier, env: {}, journal: (m) => messages.push(m) });
    assert.equal(second.lire('SONARR_API_KEY'), undefined);
    second.ecrireLot([['RADARR_API_KEY', 'autre']]);
    const misDeCote = (await readdir(dossier)).filter((f) => f.startsWith('coffre.illisible-'));
    assert.equal(misDeCote.length, 1);
    assert.equal(await readFile(joindre(dossier, misDeCote[0]), 'utf8'), avant);
    assert.ok(messages.some((m) => m.includes('mis de côté')));
  } finally { await rm(dossier, { recursive: true, force: true }); }
});

test('révéler une clé : clé du coffre ou de la configuration du serveur, jamais un champ non secret', () => {
  const d = mkdtempSync(join(tmpdir(), 'acces-'));
  try {
    const coffre = creerCoffre({ dossier: d, env: {} });
    const acces = creerAcces({ coffre, env: { RADARR_API_KEY: 'depuis-le-env', RADARR_URL: 'http://radarr:7878', SONARR_URL_ORIGINES: 'http://sonarr:8989' } });
    acces.ecrire('sonarr', { url: 'http://sonarr:8989', cle: SECRET });
    assert.equal(acces.reveler('sonarr', 'cle'), SECRET);
    assert.equal(acces.reveler('sonarr', 'url'), null);       // pas un secret : il s'affiche déjà, masqué, dans Réglages
    assert.equal(acces.reveler('radarr', 'cle'), 'depuis-le-env');   // configuration du conteneur : montrée aussi (26/11/2026)
    assert.equal(acces.reveler('inconnu', 'cle'), null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('au démarrage, les accès fournis par le serveur sont repris dans le coffre (26/11/2026)', async () => {
  const d = mkdtempSync(join(tmpdir(), 'reprise-'));
  try {
    const { creerApplication } = await import('../server/index.js');
    const journal = [];
    creerApplication({ dossierDonnees: d, env: { DEV: '1', RADARR_URL: 'http://radarr:7878', RADARR_API_KEY: 'fictif-175' }, journal: (m) => journal.push(m) });
    const coffre = creerCoffre({ dossier: d, env: {} });
    assert.equal(coffre.lire('RADARR_API_KEY'), 'fictif-175');
    assert.equal(coffre.lire('RADARR_URL'), 'http://radarr:7878');
    assert.ok(journal.some((m) => /accès repris depuis la configuration du conteneur/.test(m)));
    assert.ok(!journal.join('\n').includes('cle-du-serveur'), 'aucune valeur au journal');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
