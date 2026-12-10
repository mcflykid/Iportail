// Corrections de la revue de sécurité (server/index.js, server/securite.js) : limite d'essais des liens de partage
// face aux rafales, comptage de tous les téléchargements, et connexion du propriétaire qu'Internet ne peut plus bloquer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerFichiers } from '../modules/fichiers/serveur/fichiers.js';
import { creerPartages } from '../modules/fichiers/serveur/partages.js';
import { cleAdresse } from '../server/securite.js';

const ecouter = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
const fermer = (app) => Promise.all([app.admin, app.publique].filter(Boolean).map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); })));

async function dossiers(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'nexus-corrections-')));
  const racine = join(base, 'shared'), donnees = join(base, 'donnees');
  let application;
  t.after(async () => {
    if (application) {
      await fermer(application);
      await Promise.all([
        application.supervision?.arreter(),
        application.arreterCamera?.(),
        application.arreterModules(),
      ]);
    }
    await rm(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  await mkdir(racine, { recursive: true }); await mkdir(donnees);
  await writeFile(join(racine, 'note.txt'), 'bonjour');
  return { racine, donnees, suivre: (app) => { application = app; return app; } };
}

// Portail derrière un « tunnel » de test : l'adresse du visiteur est lue dans CF-Connecting-IP.
// Le lien est créé directement dans le fichier des partages (TRUST_PROXY interdit le mode d'essai sans mot de passe).
async function portailAvecLien(t, lien) {
  const { racine, donnees, suivre } = await dossiers(t);
  const p = creerPartages({ dossierDonnees: donnees, fichiers: creerFichiers({ racine, dossierDonnees: donnees }) });
  const cree = await p.creer(lien);
  await p.attendre();
  const app = suivre(creerApplication({ modulesActifs: ['fichiers'], dossierDonnees: donnees, role: 'tout', journal() {},
    env: { FICHIERS_RACINE: racine, EXIGER_2FA: '0', TRUST_PROXY: '1', PROXY_AUTORISES: '127.0.0.1,::1' },
    sourcesPrivees: { lire: async () => { throw new Error('inattendu'); } } }));
  const pub = await ecouter(app.publique); await ecouter(app.admin);
  return { pub, id: cree.id };
}

test('IPv6 regroupée par /64 dans la clé des limiteurs, IPv4 inchangée', () => {
  assert.equal(cleAdresse('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2::/64');
  assert.equal(cleAdresse('2001:DB8:1:2::9'), '2001:db8:1:2::/64');
  assert.notEqual(cleAdresse('2001:db8:1:3::1'), cleAdresse('2001:db8:1:2::1'));
  assert.equal(cleAdresse('::ffff:192.0.2.4'), '192.0.2.4');
  assert.equal(cleAdresse('192.0.2.4'), '192.0.2.4');
  assert.equal(cleAdresse(undefined), '?');
});

test('partage : 50 essais simultanés de mot de passe, au plus 8 sont calculés', async (t) => {
  const { pub, id } = await portailAvecLien(t, { chemin: 'note.txt', duree: '1j', motDePasse: 'secret-1234' });
  const essai = (mdp, ip = '203.0.113.7') => fetch(`${pub}/api/partage/${id}/acces`, { headers: { 'X-Partage-Mot-De-Passe': mdp, 'CF-Connecting-IP': ip } });
  const reponses = await Promise.all(Array.from({ length: 50 }, (_, i) => essai('mauvais' + i)));
  const codes = reponses.map((r) => r.status);
  await Promise.all(reponses.map((r) => r.text()));
  assert.ok(codes.filter((c) => c === 401).length <= 8, 'au plus 8 mots de passe réellement vérifiés : ' + codes.join(','));
  assert.ok(codes.every((c) => c === 401 || c === 429));
  assert.equal((await essai('secret-1234')).status, 429, 'limite de cette adresse atteinte : même le bon mot de passe attend');
  // Même /64 IPv6 : même compteur, changer la fin de l'adresse ne remet pas à zéro.
  for (let i = 0; i < 8; i++) await essai('mauvais', `2001:db8:5:6::${i + 1}`);
  assert.equal((await essai('secret-1234', '2001:db8:5:6::ff')).status, 429);
  assert.equal((await essai('secret-1234', '198.51.100.1')).status, 200, 'une autre adresse garde ses essais');
});

test('partage : plafond par lien, tous visiteurs confondus', async (t) => {
  const { pub, id } = await portailAvecLien(t, { chemin: 'note.txt', duree: '1j', motDePasse: 'secret-1234' });
  const essai = (mdp, ip) => fetch(`${pub}/api/partage/${id}/acces`, { headers: { 'X-Partage-Mot-De-Passe': mdp, 'CF-Connecting-IP': ip } });
  // 30 essais, chacun d'une adresse différente (un à la fois : le plafond de calculs n'intervient pas).
  for (let i = 0; i < 30; i++) assert.equal((await essai('mauvais', `198.51.100.${i + 1}`)).status, 401);
  assert.equal((await essai('secret-1234', '192.0.2.200')).status, 429, 'adresse neuve, mais le lien a épuisé ses essais');
});

test('partage limité : un GET sans « telecharger » compte, une plage aussi ; HEAD reste gratuit', async (t) => {
  const { racine, donnees, suivre } = await dossiers(t);
  const app = suivre(creerApplication({ modulesActifs: ['fichiers'], dossierDonnees: donnees, env: { DEV: '1', AUTH_DESACTIVEE: '1', FICHIERS_RACINE: racine },
    sourcesPrivees: { lire: async () => { throw new Error('inattendu'); } }, journal() {} }));
  const [admin, pub] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  const creer = async (corps) => (await fetch(admin + '/admin/api/prive/fichiers/partager', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': 'essai' }, body: JSON.stringify(corps) })).json();
  const statut = async (adresse, options) => {
    const reponse = await fetch(adresse, options);
    await reponse.arrayBuffer();
    return reponse.status;
  };

  const a = await creer({ chemin: 'note.txt', limite: 1 });
  const url = `${pub}/api/partage/${a.id}/fichier`;
  assert.equal(await statut(url, { method: 'HEAD' }), 200);
  const premier = await fetch(url);
  assert.equal(premier.status, 200); assert.equal(await premier.text(), 'bonjour');
  assert.equal(await statut(url), 404, 'le second GET est refusé');
  assert.equal(await statut(url + '?telecharger=1'), 404);

  const b = await creer({ chemin: 'note.txt', limite: 1 });
  const u2 = `${pub}/api/partage/${b.id}/fichier`;
  const plage = await fetch(u2, { headers: { Range: 'bytes=1-' } });
  assert.equal(plage.status, 206); await plage.text();
  assert.equal(await statut(u2), 404, 'une plage qui ne commence pas à 0 a aussi consommé le téléchargement');
});

test('connexion : le plafond global et la limite de l’adresse ne bloquent pas un appareil de confiance', async (t) => {
  const { donnees, suivre } = await dossiers(t);
  const journaux = [];
  const app = suivre(creerApplication({ modulesActifs: ['fichiers'], dossierDonnees: donnees, role: 'tout', journal: (m) => journaux.push(m),
    env: { EXIGER_2FA: '0', TRUST_PROXY: '1', PROXY_AUTORISES: '127.0.0.1,::1' } }));
  const adm = await ecouter(app.admin); await ecouter(app.publique);
  const MDP = 'un-mot-de-passe-de-test-solide';
  const post = (corps, extra = {}) => fetch(adm + '/admin/api/connexion', { method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.50', ...extra }, body: JSON.stringify(corps) });
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  assert.equal((await fetch(adm + '/admin/api/installer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP }) })).status, 200);

  // Première connexion réussie : le navigateur reçoit le cookie d'appareil de confiance (signé, HttpOnly, limité à cette route).
  const ok = await post({ utilisateur: 'proprietaire', motDePasse: MDP });
  assert.equal(ok.status, 200);
  const appareil = ok.headers.getSetCookie().find((c) => c.startsWith('nexus_appareil='));
  assert.ok(appareil, 'cookie d’appareil posé');
  for (const m of [/HttpOnly/, /SameSite=Strict/, /Path=\/admin\/api\/connexion/]) assert.match(appareil, m);
  const cookie = appareil.split(';')[0];

  // Rafale venue d'Internet : 60 requêtes vides, chacune d'une adresse différente, épuisent le plafond global.
  const rafale = await Promise.all(Array.from({ length: 60 }, (_, i) => post({}, { 'CF-Connecting-IP': `198.51.100.${i + 1}` })));
  await Promise.all(rafale.map((r) => r.text()));
  assert.equal((await post({ utilisateur: 'proprietaire', motDePasse: MDP }, { 'CF-Connecting-IP': '192.0.2.77' })).status, 429, 'sans cookie : bloqué par le plafond global');
  // Et l'adresse du propriétaire elle-même est épuisée (5 mauvais essais).
  for (let i = 0; i < 5; i++) await post({ utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux' });
  assert.equal((await post({ utilisateur: 'proprietaire', motDePasse: MDP })).status, 429);

  // Avec le cookie : la connexion passe quand même.
  assert.equal((await post({ utilisateur: 'proprietaire', motDePasse: MDP }, { cookie })).status, 200);
  // Un cookie falsifié ne sert à rien.
  const faux = cookie.slice(0, -3) + (cookie.endsWith('AAA') ? 'BBB' : 'AAA');
  assert.equal((await post({ utilisateur: 'proprietaire', motDePasse: MDP }, { cookie: faux })).status, 429);
  // L'appareil garde sa propre limite : 5 mauvais essais, puis blocage, même avec le cookie.
  for (let i = 0; i < 5; i++) assert.equal((await post({ utilisateur: 'proprietaire', motDePasse: 'faux-faux-faux-faux' }, { cookie })).status, 401);
  assert.equal((await post({ utilisateur: 'proprietaire', motDePasse: MDP }, { cookie })).status, 429);
});
