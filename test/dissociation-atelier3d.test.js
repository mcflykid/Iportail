import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as attendre } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { creerApplication } from './serveur-fixture.mjs';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { CLE_COMPTE_ATELIER3D, migrerCompteAtelier3d } from '../server/prive/coffre-compte-atelier3d.js';
import { CLE_CATALOGUE } from '../server/prive/catalogue-coffre.js';
import { lireManifestesModules } from '../server/prive/modules.js';
import { dissocierCompte, etatDissociation } from '../server/stockage/dissociation-atelier3d.js';

async function activerAtelierPourTest(dossier, coffre = null) {
  const chemins = cheminsDonnees(dossier);
  const lireCatalogueExistant = async () => {
    try { await readFile(chemins.catalogueModules); return true; }
    catch (erreur) { if (erreur.code !== 'ENOENT') throw erreur; return false; }
  };
  const catalogueFichier = await lireCatalogueExistant();
  const catalogueCoffre = coffre?.lire(CLE_CATALOGUE) !== undefined;
  if (!catalogueFichier && !catalogueCoffre) {
    const manifestes = lireManifestesModules(fileURLToPath(new URL('../modules/', import.meta.url)));
    const desactives = [...manifestes].filter(([id, meta]) => id !== 'atelier3d' && !meta.fiche.indispensable).map(([id]) => id);
    await mkdir(dirname(chemins.catalogueModules), { recursive: true, mode: 0o700 });
    await writeFile(chemins.catalogueModules, JSON.stringify({ version: 1, rev: 0, installes: [], desactives, migrations: [] }),
      { flag: 'wx', mode: 0o600 });
  }
  // La disposition marque une installation existante : l’initialisation #645 ne remplace
  // jamais le choix explicite ci-dessus, et un état déjà importé reste intact.
  try { await readFile(chemins.disposition); }
  catch (erreur) {
    if (erreur.code !== 'ENOENT') throw erreur;
    await mkdir(dirname(chemins.disposition), { recursive: true, mode: 0o700 });
    await writeFile(chemins.disposition, await readFile(new URL('./exemples/catalogue.json', import.meta.url)), { flag: 'wx', mode: 0o600 });
  }
}

test('la dissociation attend l’arrêt, reprend la purge et préserve le reste du coffre et du volume', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'atelier-dissociation-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const { atelierCompte } = cheminsDonnees(dossier);
  const prive = dirname(atelierCompte);
  const jetons = ['account-session.json', 'anycubic-token', 'slicer-token/anycubic-token'];
  const preference = ['imprimante-suivie', '.imprimante-suivie.tmp'];
  await mkdir(join(prive, 'slicer-token'), { recursive: true, mode: 0o700 });
  const identifiants = JSON.stringify({ email: 'a@example.invalid', password: 'fictif' });
  await writeFile(atelierCompte, identifiants, { mode: 0o600 });
  for (const nom of jetons) await writeFile(join(prive, nom), 'jeton-fictif');
  for (const nom of preference) await writeFile(join(prive, nom), 'empreinte-fictive', { mode: 0o600 });
  const donneesLocales = ['fiches-filament.json', 'test-archive-thermique.sqlite', 'vendor/mqtt/certificat-fictif'];
  await mkdir(join(prive, 'vendor', 'mqtt'), { recursive: true, mode: 0o700 });
  for (const nom of donneesLocales) await writeFile(join(prive, nom), 'local : ' + nom);
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true, variablesAutorisees: ['CLE_FICTIVE'] });
  const coffre = ouvrir();
  coffre.compteAtelier3d.ecrire(Buffer.from(identifiants).toString('base64'));
  coffre.ecrire('CLE_FICTIVE', 'valeur à préserver');

  await assert.rejects(dissocierCompte(dossier, {
    async arreter() {
      assert.equal(etatDissociation(dossier), 'purge');
      assert.equal(await readFile(atelierCompte, 'utf8'), identifiants);
      assert.equal(await readFile(join(prive, preference[0]), 'utf8'), 'empreinte-fictive');
    },
    effacerCoffre() { throw new Error('panne fictive'); },
  }), /panne fictive/);
  assert.equal(etatDissociation(dossier), 'purge');
  await writeFile(atelierCompte, identifiants, { mode: 0o600 });
  assert.equal(migrerCompteAtelier3d(dossier, ouvrir), false);
  assert.equal(coffre.lire(CLE_COMPTE_ATELIER3D) !== undefined, true);

  const reprise = ouvrir();
  for (let i = 0; i < 2; i++) {
    await dissocierCompte(dossier, { arreter: async () => {}, effacerCoffre: reprise.compteAtelier3d.effacer });
    assert.equal(etatDissociation(dossier), 'dissocie');
    assert.equal(ouvrir().relireValeur(CLE_COMPTE_ATELIER3D), undefined);
    for (const fichier of [atelierCompte, ...[...jetons, ...preference].map(nom => join(prive, nom))]) {
      await assert.rejects(readFile(fichier), { code: 'ENOENT' });
    }
  }
  assert.equal(ouvrir().lire('CLE_FICTIVE'), 'valeur à préserver');
  for (const nom of donneesLocales) assert.equal(await readFile(join(prive, nom), 'utf8'), 'local : ' + nom);
});

for (const mode of ['coffre', 'fichier']) {
  test('dissociation privée et confirmée sans commandes machine, mode ' + mode, async t => {
    const dossier = await mkdtemp(join(tmpdir(), 'atelier-dissociation-route-'));
    t.after(() => rm(dossier, { recursive: true, force: true }));
    const { atelierCompte } = cheminsDonnees(dossier);
    await mkdir(dirname(atelierCompte), { recursive: true, mode: 0o700 });
    const contenu = JSON.stringify({ email: 'a@example.invalid', password: 'fictif' });
    if (mode === 'fichier') await writeFile(atelierCompte, contenu, { mode: 0o600 });
    const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
    ouvrir().compteAtelier3d.ecrire(Buffer.from(contenu).toString('base64'));
    await activerAtelierPourTest(dossier, ouvrir());
    const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['atelier3d'], role: 'tout', journal() {},
      env: { DEV: '1', AUTH_DESACTIVEE: '1', ATELIER3D_COMMANDES: '0', ATELIER3D_PYTHON: '/lecteur-fictif' } });
    const serveurs = [app.admin, app.publique];
    await Promise.all(serveurs.map(s => new Promise(ok => s.listen(0, '127.0.0.1', ok))));
    t.after(async () => {
      await app.arreterModules();
      await Promise.all(serveurs.map(s => new Promise(ok => { s.close(ok); s.closeAllConnections(); })));
    });
    const origine = serveur => 'http://127.0.0.1:' + serveur.address().port;
    const admin = origine(app.admin), publicUrl = origine(app.publique);
    const chemin = '/admin/api/prive/atelier3d/dissociation';
    const session = app.auth.creerSession();
    const cookie = app.auth.nomCookie + '=' + session.jeton;
    const csrf = app.auth.session({ headers: { cookie } }).csrf;
    const autorise = { cookie, Origin: admin, 'X-CSRF': csrf };
    const post = (base, headers, saisie = 'DISSOCIER') => fetch(base + chemin, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ saisie }),
    });
    assert.equal((await post(admin, { Origin: admin, 'X-CSRF': 'essai' })).status, 401);
    assert.equal((await post(admin, { ...autorise, Origin: 'https://ailleurs.invalid' })).status, 403);
    assert.equal((await post(admin, { cookie, 'X-CSRF': csrf })).status, 403);
    assert.equal((await post(admin, { ...autorise, 'X-CSRF': 'fictif' })).status, 403);
    assert.equal((await post(admin, autorise, 'dissocier')).status, 400);
    assert.ok([403, 404, 405].includes((await post(publicUrl, autorise)).status));
    assert.equal(ouvrir().relireValeur(CLE_COMPTE_ATELIER3D), Buffer.from(contenu).toString('base64'));
    if (mode === 'fichier') assert.equal(await readFile(atelierCompte, 'utf8'), contenu);
    for (let i = 0; i < 2; i++) {
      const reponse = await post(admin, autorise);
      assert.equal(reponse.status, 200);
      assert.equal(reponse.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(await reponse.json(), { ok: true });
    }
    assert.equal(ouvrir().relireValeur(CLE_COMPTE_ATELIER3D), undefined);
    assert.equal(etatDissociation(dossier), 'dissocie');
    await assert.rejects(readFile(atelierCompte), { code: 'ENOENT' });
  });
}

test('arrête le lecteur avant la purge, coupe la réponse A et associe B après la transition', async t => {
  const dossier = await mkdtemp('/tmp/at3d-dissociation-');
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const { atelierCompte } = cheminsDonnees(dossier);
  const prive = dirname(atelierCompte);
  await mkdir(prive, { recursive: true, mode: 0o700 });
  await writeFile(atelierCompte, 'a@example.invalid');
  const moteur = join(dossier, 'faux.cjs');
  const lanceur = join(dossier, 'lanceur');
  await writeFile(lanceur, '#!/bin/sh\nexec "' + process.execPath + '" "' + moteur + '" "$3"\n');
  await chmod(lanceur, 0o700);
  await writeFile(moteur, `
    const { readFileSync, writeFileSync, renameSync, existsSync } = require('node:fs');
    const { join } = require('node:path');
    const prive = join(process.env.ATELIER3D_DONNEES, 'private');
    const fichier = join(prive, 'anycubic-account');
    // Écriture atomique : le test lit le témoin dès qu'il existe, il ne doit jamais le voir créé mais encore vide.
    const marquer = (nom, valeur = '') => {
      const provisoire = join(prive, '.' + nom + '.tmp');
      writeFileSync(provisoire, valeur);
      renameSync(provisoire, join(prive, nom));
    };
    process.on('SIGTERM', () => {
      marquer('arret-fictif', JSON.stringify({
        phase: readFileSync(join(prive, 'compte-dissociation'), 'utf8'),
        fichierPresent: existsSync(fichier),
      }));
      setTimeout(() => process.exit(0), 350);
    });
    require('node:http').createServer(async (req, res) => {
      if (req.url.startsWith('/historique')) {
        marquer('lecture-fictive');
        setTimeout(() => res.end(JSON.stringify({ ancien_compte: true })), 225);
      } else if (req.url === '/compte') {
        const blocs = [];
        for await (const bloc of req) blocs.push(bloc);
        const compte = JSON.parse(Buffer.concat(blocs));
        if (compte.email !== 'b@example.invalid') return res.writeHead(422).end('{}');
        writeFileSync(fichier, compte.email);
        res.end('{"ok":true}');
      } else if (req.url === '/pilotage/etat') {
        req.resume();
        res.end(JSON.stringify({ imprimante: 'a'.repeat(32), tache: 7, phase: 'en_cours', luA: Date.now() }));
      } else if (req.url === '/pilotage/commande') {
        marquer('transmission-fictive');
        res.end('{"resultat":"acceptee"}');
      } else if (req.url === '/etat') {
        res.end(JSON.stringify({ etat: 'compte_absent', compte_associe: existsSync(fichier), imprimantes: [] }));
      } else res.writeHead(404).end('{}');
    }).listen(process.argv[2]);
  `);
  await activerAtelierPourTest(dossier);
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['atelier3d'], role: 'prive', journal() {},
    env: { DEV: '1', ATELIER3D_COMMANDES: '1', ATELIER3D_PYTHON: lanceur } });
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await app.arreterModules();
    await new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const route = origine + '/admin/api/prive/atelier3d/';
  const session = app.auth.creerSession();
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const headers = { cookie, Origin: origine, 'X-CSRF': app.auth.session({ headers: { cookie } }).csrf,
    'Content-Type': 'application/json' };
  const post = (action, corps) => fetch(route + action, { method: 'POST', headers, body: JSON.stringify(corps) });
  async function lireTemoin(nom) {
    for (let i = 0; i < 80; i++) {
      try { return await readFile(join(prive, nom), 'utf8'); }
      catch (err) { if (err.code !== 'ENOENT') throw err; }
      await attendre(25);
    }
    assert.fail('Le faux lecteur n’a pas écrit ' + nom);
  }

  const preparationA = await post('commandes/pause/preparer');
  assert.equal(preparationA.status, 200);
  const { jeton } = await preparationA.json();
  const lecture = fetch(route + 'historique?page=1&imprimante=' + 'a'.repeat(32), { headers }).catch(err => err);
  await lireTemoin('lecture-fictive');
  const dissociation = post('dissociation', { saisie: 'DISSOCIER' });
  assert.deepEqual(JSON.parse(await lireTemoin('arret-fictif')), { phase: 'purge', fichierPresent: true });
  assert.equal((await post('compte', { email: 'b@example.invalid', password: 'fictif' })).status, 409);
  assert.equal((await dissociation).status, 200);
  assert.ok(await lecture instanceof Error);
  await assert.rejects(readFile(atelierCompte), { code: 'ENOENT' });
  assert.equal((await post('reconnexion', {})).status, 422);
  assert.equal((await post('compte', { email: 'b@example.invalid', password: 'fictif' })).status, 200);
  assert.equal(etatDissociation(dossier), 'associe-fichier');
  const preparationB = await post('commandes/pause/preparer');
  assert.equal(preparationB.status, 200);
  assert.notEqual((await preparationB.json()).jeton, jeton);
  const ancienTicket = await post('commandes/confirmer', { jeton });
  assert.equal(ancienTicket.status, 409);
  await assert.rejects(readFile(join(prive, 'transmission-fictive')), { code: 'ENOENT' });
  assert.equal(await readFile(atelierCompte, 'utf8'), 'b@example.invalid');
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
  assert.equal(migrerCompteAtelier3d(dossier, ouvrir), false);
  assert.equal(await readFile(atelierCompte, 'utf8'), 'b@example.invalid');
});

test('le démarrage reprend une purge interrompue sans lancer le lecteur', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'atelier-dissociation-reprise-'));
  const { atelierCompte } = cheminsDonnees(dossier);
  await mkdir(dirname(atelierCompte), { recursive: true, mode: 0o700 });
  const contenu = JSON.stringify({ email: 'a@example.invalid', password: 'fictif' });
  await writeFile(atelierCompte, contenu);
  const ouvrir = () => creerCoffre({ dossier, env: {}, lectureStricte: true });
  ouvrir().compteAtelier3d.ecrire(Buffer.from(contenu).toString('base64'));
  await activerAtelierPourTest(dossier, ouvrir());
  await assert.rejects(dissocierCompte(dossier, {
    async arreter() { throw new Error('interruption fictive'); },
    effacerCoffre() { assert.fail('L’arrêt doit précéder la purge.'); },
  }), /interruption fictive/);
  const journaux = [];
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['atelier3d'], role: 'prive',
    env: { DEV: '1', ATELIER3D_PYTHON: '/lecteur-fictif-absent' }, journal: ligne => journaux.push(ligne) });
  t.after(async () => {
    await app.arreterModules();
    await new Promise(ok => app.admin.close(ok));
    await rm(dossier, { recursive: true, force: true });
  });
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  for (let i = 0; i < 80 && etatDissociation(dossier) === 'purge'; i++) await attendre(25);
  assert.equal(etatDissociation(dossier), 'dissocie');
  assert.equal(ouvrir().relireValeur(CLE_COMPTE_ATELIER3D), undefined);
  await assert.rejects(readFile(atelierCompte), { code: 'ENOENT' });
  assert.equal(journaux.some(ligne => ligne.includes('Lecteur Cloud indisponible')), false);
});
