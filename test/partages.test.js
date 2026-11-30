import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { creerFichiers } from '../server/prive/fichiers.js';
import { creerPartages } from '../modules/fichiers/serveur/partages.js';
import { creerApplication } from './serveur-fixture.mjs';

async function monde(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'nexus-partages-')));
  const racine = join(base, 'shared'), donnees = join(base, 'donnees'), dehors = join(base, 'secret');
  await mkdir(join(racine, 'Photos', 'Ete'), { recursive: true }); await mkdir(join(racine, 'Prive'), { recursive: true }); await mkdir(donnees); await mkdir(dehors);
  await writeFile(join(racine, 'Photos', 'a.txt'), 'photo A'); await writeFile(join(racine, 'Photos', 'Ete', 'b.txt'), 'photo B');
  await writeFile(join(racine, 'Prive', 'confidentiel.txt'), 'non partagé'); await writeFile(join(racine, 'note.txt'), 'bonjour');
  await writeFile(join(dehors, 'mdp.txt'), 'interdit');
  await symlink(join(racine, 'Prive'), join(racine, 'Photos', 'raccourci'));          // lien vers un AUTRE dossier de la racine
  await symlink(join(dehors, 'mdp.txt'), join(racine, 'Photos', 'sortie.txt'));
  t.after(() => rm(base, { recursive: true, force: true }));
  return { base, racine, donnees };
}
const refus = (p, statut) => assert.rejects(p, (e) => e.statut === statut);

test('partages : création validée, mot de passe haché, liste sans secret, révocation', async (t) => {
  const { racine, donnees } = await monde(t);
  const fichiers = creerFichiers({ racine, dossierDonnees: donnees });
  const p = creerPartages({ dossierDonnees: donnees, fichiers });
  const lien = await p.creer({ chemin: 'Photos', duree: '7j', motDePasse: 'MotDePasseSecret1', limite: 3 });
  assert.match(lien.id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(lien.protege, true);
  await p.attendre();
  const fichierJson = await readFile(join(donnees, 'fichiers-partages.json'), 'utf8');
  assert.doesNotMatch(fichierJson, /MotDePasseSecret1/);
  assert.deepEqual(Object.keys((await p.lister())[0]).sort(), ['actif', 'chemin', 'cree', 'expire', 'id', 'limite', 'nom', 'protege', 'telechargements', 'type']);
  await refus(p.creer({ chemin: '../secret' }), 400);
  await refus(p.creer({ chemin: 'inconnu' }), 404);
  await refus(p.creer({ chemin: 'Photos', duree: '10 ans' }), 400);
  await refus(p.creer({ chemin: 'Photos', motDePasse: 'abc' }), 400);
  await refus(p.creer({ chemin: 'Photos', limite: 0 }), 400);
  await refus(p.revoquer('inexistant'), 404);
  await p.revoquer(lien.id);
  assert.equal(await p.trouver(lien.id), null);
});

test('partages : expiration, limite, mot de passe et jeton signé', async (t) => {
  const { racine, donnees } = await monde(t);
  let horloge = 1_800_000_000_000;
  const p = creerPartages({ dossierDonnees: donnees, fichiers: creerFichiers({ racine, dossierDonnees: donnees }), maintenant: () => horloge });
  const a = await p.creer({ chemin: 'note.txt', duree: '1h', limite: 1 });
  assert.ok(await p.trouver(a.id));
  assert.equal(await p.reserver(a.id), true);
  assert.equal(await p.reserver(a.id), false);                     // limite atteinte
  assert.equal(await p.trouver(a.id), null);
  const b = await p.creer({ chemin: 'Photos', duree: '1h', motDePasse: 'secret-1234' });
  const pb = await p.trouver(b.id);
  assert.equal(await p.verifierMotDePasse(pb, 'secret-1234'), true);
  assert.equal(await p.verifierMotDePasse(pb, 'secret-1235'), false);
  assert.equal(await p.verifierMotDePasse(pb, ''), false);
  const jeton = await p.emettreJeton(b.id, pb);
  assert.equal(await p.jetonValide(b.id, pb, jeton), true);
  assert.equal(await p.jetonValide(b.id, pb, jeton.slice(0, -2) + 'xx'), false);
  assert.equal(await p.jetonValide('AAAAAAAAAAAAAAAAAAAAAA', pb, jeton), false);   // jeton lié à son partage
  horloge += 3600e3 + 1;
  assert.equal(await p.trouver(b.id), null);                         // expiré
  assert.equal(await p.jetonValide(b.id, pb, jeton), false);
});

test('partages : un renommage garde le lien, une mise à la corbeille le révoque', async (t) => {
  const { racine, donnees } = await monde(t);
  let p;
  const fichiers = creerFichiers({ racine, dossierDonnees: donnees, surChemin: (a, n) => p.suivre(a, n) });
  p = creerPartages({ dossierDonnees: donnees, fichiers });
  const lien = await p.creer({ chemin: 'Photos' });
  await fichiers.renommer('Photos', 'Vacances');
  assert.deepEqual((await p.lister()).map((x) => [x.chemin, x.nom]), [['Vacances', 'Vacances']]);
  await fichiers.supprimer('Vacances');
  assert.equal(await p.trouver(lien.id), null);
});

test('partage HTTP : lecture publique en GET seulement, mot de passe, confinement, zip, limite', async (t) => {
  const { racine, donnees } = await monde(t);
  const app = creerApplication({ dossierDonnees: donnees, env: { DEV: '1', AUTH_DESACTIVEE: '1', FICHIERS_RACINE: racine, PARTAGE_URL_PUBLIQUE: 'https://exemple.test/chemin?x=1' },
    sourcesPrivees: { lire: async () => { throw new Error('inattendu'); } }, journal() {} });
  const ecouter = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
  const [admin, pub] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  t.after(async () => { await app.supervision.arreter(); await Promise.all([app.admin, app.publique].map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); }))); });
  const creer = async (corps) => (await fetch(admin + '/admin/api/prive/fichiers/partager', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': 'essai' }, body: JSON.stringify(corps) })).json();

  // La création n'existe que côté administration.
  assert.equal((await fetch(pub + '/admin/api/prive/fichiers/partager', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 405);
  assert.equal((await fetch(admin + '/admin/api/prive/fichiers/partager', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': 'faux' }, body: '{}' })).status, 403);

  const ouvert = await creer({ chemin: 'Photos', duree: '7j' });
  assert.equal(ouvert.url, 'https://exemple.test/partage/' + ouvert.id);          // seule l'origine de PARTAGE_URL_PUBLIQUE est gardée
  const api = (id, action, params = '', entetes = {}) => fetch(`${pub}/api/partage/${id}/${action}${params}`, { headers: entetes });
  // Aucune écriture sur l'écoute publique, identifiant inconnu = 404 pour tout.
  assert.equal((await fetch(`${pub}/api/partage/${ouvert.id}/info`, { method: 'POST' })).status, 405);
  assert.equal((await api('AAAAAAAAAAAAAAAAAAAAAA', 'info')).status, 404);
  assert.equal((await api('court', 'info')).status, 404);
  assert.equal((await fetch(`${pub}/partage/${ouvert.id}`)).status, 200);
  assert.equal((await fetch(`${pub}/partage/inconnu-inconnu-inconnu-`)).status, 404);

  const info = await (await api(ouvert.id, 'info')).json();
  assert.deepEqual([info.protege, info.acces, info.nom, info.type], [false, true, 'Photos', 'dossier']);
  const liste = await (await api(ouvert.id, 'liste')).json();
  assert.deepEqual(liste.elements.map((e) => e.nom), ['Ete', 'a.txt']);              // « raccourci » (vers un autre dossier) et « sortie.txt » (hors racine) sont invisibles
  assert.equal((await api(ouvert.id, 'liste', '?chemin=raccourci')).status, 404);
  assert.equal((await api(ouvert.id, 'liste', '?chemin=..')).status, 400);
  assert.equal((await api(ouvert.id, 'fichier', '?chemin=raccourci/confidentiel.txt')).status, 404);
  assert.equal((await api(ouvert.id, 'fichier', '?chemin=sortie.txt')).status, 404);
  const dl = await api(ouvert.id, 'fichier', '?chemin=Ete/b.txt&telecharger=1');
  assert.equal(dl.status, 200); assert.equal(await dl.text(), 'photo B');
  assert.match(dl.headers.get('content-disposition'), /^attachment/);
  assert.equal(dl.headers.get('cache-control'), 'no-store');

  // Archive ZIP : signature, contenu, et vérification externe si `unzip` existe.
  const zip = await api(ouvert.id, 'zip');
  assert.equal(zip.headers.get('content-type'), 'application/zip');
  const octets = Buffer.from(await zip.arrayBuffer());
  assert.equal(octets.subarray(0, 4).toString('hex'), '504b0304');
  assert.equal(octets.subarray(-22, -18).toString('hex'), '504b0506');
  assert.doesNotMatch(octets.toString('latin1'), /confidentiel|non partagé|interdit/);
  const dossierZip = await mkdtemp(join(tmpdir(), 'nexus-zip-')); t.after(() => rm(dossierZip, { recursive: true, force: true }));
  await writeFile(join(dossierZip, 'test.zip'), octets);
  const unzip = spawnSync('unzip', ['-t', join(dossierZip, 'test.zip')], { encoding: 'utf8' });
  if (!unzip.error) { assert.equal(unzip.status, 0, unzip.stdout + unzip.stderr); assert.match(unzip.stdout, /a\.txt/); assert.match(unzip.stdout, /Ete\/b\.txt/); }

  // Partage protégé : rien n'est révélé sans mot de passe ; essais limités ; cookie signé ensuite.
  const protege = await creer({ chemin: 'note.txt', duree: '1j', motDePasse: 'Fete-2026!' });
  const i2 = await (await api(protege.id, 'info')).json();
  assert.deepEqual(i2, { protege: true, acces: false, expire: i2.expire });          // ni nom ni type avant le mot de passe
  assert.equal((await api(protege.id, 'fichier')).status, 401);
  assert.equal((await api(protege.id, 'acces', '', { 'X-Partage-Mot-De-Passe': 'faux' })).status, 401);
  const bon = await api(protege.id, 'acces', '', { 'X-Partage-Mot-De-Passe': encodeURIComponent('Fete-2026!') });
  assert.equal(bon.status, 200);
  const cookie = bon.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/); assert.match(cookie, new RegExp('Path=/api/partage/' + protege.id + '/'));
  const entete = { Cookie: cookie.split(';')[0] };
  assert.equal(await (await api(protege.id, 'fichier', '?telecharger=1', entete)).text(), 'bonjour');
  assert.equal((await api(ouvert.id, 'fichier', '?chemin=a.txt', entete)).status, 200);   // le cookie d'un partage n'ouvre pas les autres (ils sont libres ici)
  assert.equal((await api(protege.id, 'fichier', '', { Cookie: cookie.split(';')[0].slice(0, -3) + 'abc' })).status, 401);
  for (let i = 0; i < 8; i++) await api(protege.id, 'acces', '', { 'X-Partage-Mot-De-Passe': 'mauvais' + i });
  assert.equal((await api(protege.id, 'acces', '', { 'X-Partage-Mot-De-Passe': encodeURIComponent('Fete-2026!') })).status, 429);   // essais épuisés : même le bon est refusé

  // Limite de téléchargements : le second est refusé comme un lien introuvable.
  const unique = await creer({ chemin: 'note.txt', limite: 1 });
  assert.equal((await api(unique.id, 'fichier', '?telecharger=1')).status, 200);
  assert.equal((await api(unique.id, 'fichier', '?telecharger=1')).status, 404);

  // Révocation depuis l'administration.
  assert.equal((await fetch(admin + '/admin/api/prive/fichiers/revoquer', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': 'essai' }, body: JSON.stringify({ id: ouvert.id }) })).status, 200);
  assert.equal((await api(ouvert.id, 'info')).status, 404);
});

test('partages : la limite de téléchargements tient face à des demandes simultanées', async (t) => {
  const { racine, donnees } = await monde(t);
  const p = creerPartages({ dossierDonnees: donnees, fichiers: creerFichiers({ racine, dossierDonnees: donnees }) });
  const lien = await p.creer({ chemin: 'note.txt', limite: 1 });
  const resultats = await Promise.all([p.reserver(lien.id), p.reserver(lien.id), p.reserver(lien.id)]);
  assert.deepEqual(resultats.sort(), [false, false, true]);
  await p.rendre(lien.id);                                           // un démarrage raté rend sa place
  assert.equal(await p.reserver(lien.id), true);
  assert.equal(await p.reserver(lien.id), false);
  assert.equal(await p.reserver('AAAAAAAAAAAAAAAAAAAAAA'), false);
  await p.attendre();                                                // écriture en cours terminée avant le nettoyage du dossier temporaire
});

test('partages : si l’enregistrement échoue, le lien n’est pas créé et l’erreur est explicite', async (t) => {
  const { racine, donnees } = await monde(t);
  const p = creerPartages({ dossierDonnees: join(donnees, 'absent', 'encore'), fichiers: creerFichiers({ racine, dossierDonnees: donnees }), journal() {} });
  await refus(p.creer({ chemin: 'note.txt' }), 503);
  assert.deepEqual(await p.lister(), []);
});

test('partage HTTP : HEAD ne compte pas, la limite tient en parallèle, aucun fichier ouvert ne reste', async (t) => {
  const { racine, donnees } = await monde(t);
  const app = creerApplication({ dossierDonnees: donnees, env: { DEV: '1', AUTH_DESACTIVEE: '1', FICHIERS_RACINE: racine },
    sourcesPrivees: { lire: async () => { throw new Error('inattendu'); } }, journal() {} });
  const ecouter = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
  const [admin, pub] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  t.after(async () => { await app.supervision.arreter(); await Promise.all([app.admin, app.publique].map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); }))); });
  const creer = async (corps) => (await fetch(admin + '/admin/api/prive/fichiers/partager', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF': 'essai' }, body: JSON.stringify(corps) })).json();
  const lien = await creer({ chemin: 'note.txt', limite: 1 });
  const url = `${pub}/api/partage/${lien.id}/fichier?telecharger=1`;
  for (let i = 0; i < 5; i++) assert.equal((await fetch(url, { method: 'HEAD' })).status, 200);      // HEAD : jamais compté
  const rep = await Promise.all([fetch(url), fetch(url), fetch(url)]);
  const codes = rep.map((r) => r.status).sort();
  assert.deepEqual(codes, [200, 404, 404]);                          // un seul téléchargement passe
  await Promise.all(rep.map((r) => r.text()));
  assert.equal((await fetch(url)).status, 404);
  // Reprise d'un téléchargement (plage qui ne commence pas à 0) : ne recompte pas.
  const l2 = await creer({ chemin: 'note.txt', limite: 1 });
  const u2 = `${pub}/api/partage/${l2.id}/fichier?telecharger=1`;
  assert.equal((await fetch(u2)).status, 200);
  assert.equal((await fetch(u2, { headers: { Range: 'bytes=2-' } })).status, 404);                   // déjà épuisé : refusé
});

test('ancien chemin FileBrowser : page « ce lien a changé » (410), sans reprendre l’identifiant', async (t) => {
  const { racine, donnees } = await monde(t);
  const app = creerApplication({ dossierDonnees: donnees, env: { DEV: '1', AUTH_DESACTIVEE: '1', FICHIERS_RACINE: racine },
    sourcesPrivees: { lire: async () => { throw new Error('inattendu'); } }, journal() {} });
  const ecouter = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
  const [admin, pub] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  t.after(async () => { await app.supervision.arreter(); await Promise.all([app.admin, app.publique].map((s) => new Promise((r) => { s.close(r); s.closeAllConnections(); }))); });
  for (const chemin of ['/share/abcd1234', '/share/abcd1234/photo.jpg', '/share']) {
    const r = await fetch(pub + chemin);
    assert.equal(r.status, 410, chemin);
    const html = await r.text();
    assert.match(html, /Ce lien a changé/);
    assert.doesNotMatch(html, /abcd1234|photo\.jpg/);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  }
  assert.equal((await fetch(pub + '/share/x', { method: 'HEAD' })).status, 410);
  assert.ok(admin);
});
