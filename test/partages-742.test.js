// Liens de partage (issue #742) : contrôles qui restaient sans test, sur une arborescence fictive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerFichiers } from '../modules/fichiers/serveur/fichiers.js';
import { creerPartages } from '../modules/fichiers/serveur/partages.js';
import { creerApplication } from './serveur-fixture.mjs';

const MDP = 'un-mot-de-passe-de-test-solide';
const MDP_LIEN = 'Mot-de-passe-du-lien-1';
const ecouter = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
const json = (corps, extra = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(corps) });

async function demarrer(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'iportail-partages-')));
  const racine = join(base, 'shared'), donnees = join(base, 'donnees');
  await mkdir(racine, { recursive: true }); await mkdir(donnees);
  await writeFile(join(racine, 'note.txt'), 'bonjour');
  const journaux = [];
  const app = creerApplication({ modulesActifs: ['fichiers'], dossierDonnees: donnees, env: { EXIGER_2FA: '0', FICHIERS_RACINE: racine }, journal: (m) => journaux.push(String(m)) });
  t.after(async () => {
    await Promise.all([app.admin, app.publique].map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); })));
    await app.supervision.arreter();
    await rm(base, { recursive: true, force: true });
  });
  const [admin, pub] = [await ecouter(app.admin), await ecouter(app.publique)];
  const code = /: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(journaux.join('\n'))?.[1];
  assert.equal((await fetch(admin + '/admin/api/installer', json({ code, utilisateur: 'proprietaire', motDePasse: MDP, confirmationMotDePasse: MDP }))).status, 200);
  const connexion = await fetch(admin + '/admin/api/connexion', json({ utilisateur: 'proprietaire', motDePasse: MDP }));
  assert.equal(connexion.status, 200);
  const cookie = connexion.headers.get('set-cookie').split(';')[0];
  return { admin, pub, cookie, csrf: (await connexion.json()).csrf, journaux };
}

test('partages : création et révocation exigent session, origine exacte et X-CSRF', async (t) => {
  const { admin, cookie, csrf } = await demarrer(t);
  const appeler = (action, corps, entetes) => fetch(`${admin}/admin/api/prive/fichiers/${action}`, json(corps, entetes));
  const creation = { chemin: 'note.txt' };
  assert.equal((await appeler('partager', creation, { 'x-csrf': csrf })).status, 401, 'sans session');
  assert.equal((await fetch(admin + '/admin/api/prive/fichiers/partages')).status, 401, 'liste sans session');
  assert.equal((await appeler('partager', creation, { cookie })).status, 403, 'sans jeton CSRF');
  assert.equal((await appeler('partager', creation, { cookie, 'x-csrf': 'faux' })).status, 403, 'mauvais jeton');
  assert.equal((await appeler('partager', creation, { cookie, 'x-csrf': csrf, origin: 'https://evil.example' })).status, 403, 'origine étrangère');
  const ok = await appeler('partager', creation, { cookie, 'x-csrf': csrf, origin: admin });
  assert.equal(ok.status, 200);
  const lien = await ok.json();
  assert.equal(Buffer.from(lien.id, 'base64url').length, 16, 'identifiant de 128 bits');
  assert.equal(lien.expire - lien.cree, 7 * 86400e3, 'durée par défaut : 7 jours');
  const liste = await (await fetch(admin + '/admin/api/prive/fichiers/partages', { headers: { cookie } })).json();
  assert.deepEqual(liste.partages.map((p) => p.id), [lien.id]);
  const revocation = { id: lien.id };
  assert.equal((await appeler('revoquer', revocation, { 'x-csrf': csrf })).status, 401);
  assert.equal((await appeler('revoquer', revocation, { cookie })).status, 403);
  assert.equal((await appeler('revoquer', revocation, { cookie, 'x-csrf': csrf, origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${admin}/admin/api/prive/fichiers/partages`, { headers: { cookie } }).then((r) => r.json())).partages.length, 1, 'rien n’est révoqué par un refus');
  assert.equal((await appeler('revoquer', revocation, { cookie, 'x-csrf': csrf, origin: admin })).status, 200);
});

test('partage public : page et API privées, hors cache, sans indexation ni référent', async (t) => {
  const { admin, pub, cookie, csrf } = await demarrer(t);
  const lien = await (await fetch(admin + '/admin/api/prive/fichiers/partager', json({ chemin: 'note.txt' }, { cookie, 'x-csrf': csrf, origin: admin }))).json();
  const page = await fetch(`${pub}/partage/${lien.id}`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  const api = await fetch(`${pub}/api/partage/${lien.id}/fichier?telecharger=1`);
  assert.equal(api.status, 200);
  assert.equal(api.headers.get('cache-control'), 'no-store');
  for (const r of [page, api, await fetch(`${pub}/api/partage/${lien.id}/info`), await fetch(`${pub}/api/partage/AAAAAAAAAAAAAAAAAAAAAA/info`)]) {
    assert.match(r.headers.get('x-robots-tag'), /noindex/);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
    await r.arrayBuffer();
  }
});

test('partages : le journal ne contient ni identifiant, ni mot de passe, ni jeton', async (t) => {
  const { admin, pub, cookie, csrf, journaux } = await demarrer(t);
  const lien = await (await fetch(admin + '/admin/api/prive/fichiers/partager', json({ chemin: 'note.txt', motDePasse: MDP_LIEN }, { cookie, 'x-csrf': csrf, origin: admin }))).json();
  const acces = (mdp) => fetch(`${pub}/api/partage/${lien.id}/acces`, { headers: { 'X-Partage-Mot-De-Passe': encodeURIComponent(mdp) } });
  assert.equal((await acces('mauvais-mot-de-passe')).status, 401);
  const bon = await acces(MDP_LIEN);
  assert.equal(bon.status, 200);
  const jeton = /partage_[^=]+=([^;]+)/.exec(bon.headers.get('set-cookie'))[1];
  assert.equal((await fetch(`${admin}/admin/api/prive/fichiers/revoquer`, json({ id: lien.id }, { cookie, 'x-csrf': csrf, origin: admin }))).status, 200);
  const texte = journaux.join('\n');
  assert.match(texte, /\[partages\] mot de passe refusé/);
  for (const secret of [lien.id, MDP_LIEN, 'mauvais-mot-de-passe', jeton, jeton.split('.')[2]]) assert.ok(!texte.includes(secret));
});

test('partages : révocation, expiration par défaut et sortie du dossier', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'iportail-partages-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const racine = join(base, 'shared'), donnees = join(base, 'donnees');
  await mkdir(join(racine, 'Dossier'), { recursive: true }); await mkdir(donnees);
  await writeFile(join(racine, 'secret.txt'), 'hors partage');
  let horloge = 1_800_000_000_000;
  const p = creerPartages({ dossierDonnees: donnees, fichiers: creerFichiers({ racine, dossierDonnees: donnees }), maintenant: () => horloge });
  for (const chemin of ['../secret.txt', 'Dossier/../../secret.txt', '/etc/passwd', '']) await assert.rejects(p.creer({ chemin }), (e) => e.statut === 400 || e.statut === 404);
  const a = await p.creer({ chemin: 'Dossier', duree: '1h' });
  const b = await p.creer({ chemin: 'Dossier' });
  await p.revoquer(a.id);
  assert.equal(await p.trouver(a.id), null);
  assert.deepEqual((await p.lister()).map((x) => x.id), [b.id]);
  horloge += 86400e3 + 1;                                  // après 1 jour, le lien par défaut reste valable
  assert.ok(await p.trouver(b.id));
  horloge += 6 * 86400e3;                                  // la durée par défaut (7 jours) est écoulée
  assert.equal(await p.trouver(b.id), null);
  assert.equal((await p.lister())[0].actif, false);
  await p.attendre();
});

test('partages : chaque ouverture d’un lien est notée dans le journal des connexions, avec un code et sans l’identifiant', async (t) => {
  const { admin, pub, cookie, csrf } = await demarrer(t);
  const lien = await (await fetch(admin + '/admin/api/prive/fichiers/partager', json({ chemin: 'note.txt' }, { cookie, 'x-csrf': csrf, origin: admin }))).json();
  assert.match(lien.code, /^[0-9a-f]{8}$/, 'code court affiché dans Fichiers');
  const listes = await (await fetch(admin + '/admin/api/prive/fichiers/partages', { headers: { cookie } })).json();
  assert.equal(listes.partages[0].code, lien.code);
  assert.equal((await fetch(`${pub}/api/partage/${lien.id}/info`, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } })).status, 200);
  assert.equal((await fetch(`${pub}/api/partage/AAAAAAAAAAAAAAAAAAAAAA/info`)).status, 404);
  const reponse = await fetch(admin + '/admin/api/prive/journal-connexions?type=visite', { headers: { cookie } });
  const texte = await reponse.text();
  const visites = JSON.parse(texte).lignes.filter((l) => l.entree.startsWith('Lien de partage'));
  assert.deepEqual(visites.map((l) => [l.entree, l.compte, l.appareil]), [['Lien de partage ' + lien.code, '', 'iPhone']], 'une seule visite, celle du lien valide');
  assert.ok(!texte.includes(lien.id), 'l’identifiant du lien n’entre jamais dans le journal');
});
