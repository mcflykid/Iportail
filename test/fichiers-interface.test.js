import assert from 'node:assert/strict';
import test from 'node:test';
import { trierFichiers, creerHistorique, nomDossierDisponible } from '../modules/fichiers/portail/fichiers-modele.js';

test('Fichiers trie les quatre colonnes par valeur avec un ordre stable', () => {
  const entree = [
    { nom: 'Photo 10.png', type: 'fichier', taille: 12, modifie: 30 },
    { nom: 'Dossier', type: 'dossier', taille: null, modifie: 15 },
    { nom: 'Photo 2.png', type: 'fichier', taille: 2, modifie: 80 },
    { nom: 'Notes.txt', type: 'fichier', taille: 7, modifie: 20 },
  ];
  const noms = (cle, sens = 1) => trierFichiers(entree, cle, sens).map(e => e.nom);
  assert.deepEqual(noms('nom'), ['Dossier', 'Notes.txt', 'Photo 2.png', 'Photo 10.png']);
  assert.deepEqual(noms('taille', -1), ['Photo 10.png', 'Notes.txt', 'Photo 2.png', 'Dossier']);
  assert.deepEqual(noms('date'), ['Dossier', 'Notes.txt', 'Photo 10.png', 'Photo 2.png']);
  assert.deepEqual(noms('type'), ['Dossier', 'Photo 2.png', 'Photo 10.png', 'Notes.txt']);
  assert.equal(entree[0].nom, 'Photo 10.png');
});

test('l’historique permet l’aller-retour et coupe la branche après une nouvelle navigation', () => {
  const h = creerHistorique();
  h.ajouter('A'); h.ajouter('A'); h.ajouter('A/B');
  assert.equal(h.cible(-1), 'A');
  h.avancer(-1);
  assert.equal(h.cible(1), 'A/B');
  h.ajouter('C');
  assert.equal(h.cible(1), undefined);
  assert.equal(h.cible(-1), 'A');
});

test('le nom provisoire préserve les dossiers et fichiers existants', () => {
  assert.equal(nomDossierDisponible([]), 'dossier sans titre');
  assert.equal(nomDossierDisponible([{ nom: 'Dossier sans titre' }, { nom: 'dossier sans titre 2' }]), 'dossier sans titre 3');
});

test('les routes de Fichiers travaillent sur FICHIERS_RACINE avec une session et le CSRF', async (t) => {
  const [{ creerApplication }, { mkdir, mkdtemp, readFile, rm, writeFile }, { fileURLToPath }, { Readable }] = await Promise.all([
    import('./serveur-fixture.mjs'), import('node:fs/promises'), import('node:url'), import('node:stream'),
  ]);
  const essais = new URL('../data/runtime/', import.meta.url);
  await mkdir(essais, { recursive: true });
  const base = await mkdtemp(fileURLToPath(new URL('fichiers-99-', essais)));
  t.after(() => rm(base, { recursive: true, force: true }));
  const racine = base + '/fictif';
  await mkdir(racine);
  await writeFile(racine + '/Notes.txt', 'Données fictives');
  const app = creerApplication({ modulesActifs: ['fichiers'], dossierDonnees: base + '/etat', env: { DEV: '1', AUTH_DESACTIVEE: '1', FICHIERS_RACINE: racine, DATA_DIR: base + '/etat' }, journal() {} });
  t.after(async () => { await app.supervision?.arreter(); });

  // Routage réel en mémoire, sans port réseau ni serveur en arrière-plan.
  const requete = (chemin, { corps, csrf, serveur = app.admin } = {}) => new Promise((resolve, reject) => {
    const tampon = corps === undefined ? [] : [Buffer.from(JSON.stringify(corps))];
    const req = Object.assign(Readable.from(tampon), {
      method: corps === undefined ? 'GET' : 'POST', url: '/admin/api/' + chemin,
      headers: { host: '127.0.0.1', ...(tampon.length ? { 'content-type': 'application/json', 'x-csrf': csrf ?? '' } : {}) },
      socket: { remoteAddress: '127.0.0.1' },
    });
    let statut;
    const res = { setHeader() {}, writeHead(code) { statut = code; }, end(corps) {
      resolve({ statut, donnees: JSON.parse(corps) });
    } };
    Promise.resolve(serveur.listeners('request')[0](req, res)).catch(reject);
  });
  const { donnees: session } = await requete('etat');
  assert.equal(session.connecte, true);
  const api = (action, corps) => requete('prive/fichiers/' + action, { corps, csrf: session.csrf });
  assert.equal((await api('etat')).donnees.actif, true);
  assert.equal((await requete('prive/fichiers/liste', { serveur: app.publique })).statut, 404);
  assert.equal((await requete('prive/fichiers/dossier', { corps: { chemin: 'Refusé' } })).statut, 403);
  const provisoire = nomDossierDisponible((await api('liste')).donnees.elements);
  assert.equal((await api('dossier', { chemin: provisoire })).statut, 200);
  assert.equal((await api('renommer', { chemin: provisoire, nom: 'Archives' })).statut, 200);
  assert.equal((await api('supprimer', { chemin: 'Notes.txt' })).statut, 200);
  const [supprime] = (await api('corbeille')).donnees.elements;
  assert.equal(supprime.nom, 'Notes.txt');
  assert.equal((await api('restaurer', { nom: supprime.entree })).statut, 200);
  assert.equal(await readFile(racine + '/Notes.txt', 'utf8'), 'Données fictives');
  const rep = await api('partager', { chemin: 'Notes.txt', duree: '1h', motDePasse: 'fictif-long', limite: 2 });
  assert.equal(rep.statut, 200);
  const [lien] = (await api('partages')).donnees.partages;
  assert.equal(lien.protege, true);
  assert.equal(lien.limite, 2);
  assert.equal((await api('supprimer', { chemin: 'Archives' })).statut, 200);
  const [archives] = (await api('corbeille')).donnees.elements;
  assert.equal((await api('purger', { nom: archives.entree })).statut, 200);
  assert.deepEqual((await api('corbeille')).donnees.elements, []);
  assert.deepEqual((await api('liste')).donnees.elements.map((e) => e.nom), ['Notes.txt']);
});
