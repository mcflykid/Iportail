import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { creerApplication } from './serveur-fixture.mjs';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { ouvrirStockage } from '../server/supervision/stockage.js';
import { creerFichiers } from '../modules/fichiers/serveur/fichiers.js';
import { creerPartages } from '../modules/fichiers/serveur/partages.js';
import { sauvegarderVolume, restaurerVolume } from '../server/stockage/sauvegarde-volume.js';

const IMAGE = 'sha256:' + 'a'.repeat(64);
const CLI = fileURLToPath(new URL('../outils/sauvegarde-volume.mjs', import.meta.url));

function installation(t) {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'iportail-copie-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const volume = join(parent, 'donnees');
  const destination = join(parent, 'archives');
  const depotCles = join(parent, 'cles');
  for (const dossier of [volume, destination, depotCles]) mkdirSync(dossier, { mode: 0o700 });
  const archive = join(destination, 'copie.ipbk');
  const cle = join(depotCles, 'archive');
  writeFileSync(cle, randomBytes(32), { mode: 0o600 });
  const options = { volume, archive, cle, image: IMAGE };
  return { parent, volume, destination, depotCles, archive, cle, options };
}

function lancer(action, options, coffre) {
  const { volume, archive, cle, image } = options;
  return spawnSync(process.execPath, [CLI, action, archive, cle, image], {
    env: { DATA_DIR: volume, ...(coffre && { COFFRE_CLE_FICHIER: coffre }) },
    encoding: 'utf8', timeout: 15_000,
  });
}

test('la restauration garde les chemins historiques, le WAL validé et les accès de l’image d’origine', async t => {
  const { parent, volume, archive, depotCles, options } = installation(t);
  const cleCoffre = join(depotCles, 'coffre');
  const accesFictif = randomBytes(20).toString('hex');
  writeFileSync(cleCoffre, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
  const chemins = cheminsDonnees(volume);
  const contenu = join(parent, 'fichiers');
  const env = { DEV: '1', EXIGER_2FA: '0', COFFRE_CLE_FICHIER: cleCoffre, FICHIERS_RACINE: contenu };
  mkdirSync(contenu, { mode: 0o700 });
  writeFileSync(join(contenu, 'notice.txt'), 'Notice fictive', { mode: 0o600 });

  const demarrer = () => creerApplication({ modulesActifs: ['fichiers'], dossierDonnees: volume, role: 'prive', env, journal() {} });
  const source = demarrer();
  const cookie = source.auth.nomCookie + '=' + source.auth.creerSession().jeton;
  await source.arreterModules();

  creerCoffre({ dossier: volume, env }).ecrire('DEMO_TOKEN', accesFictif);
  const mauvaiseCleCoffre = join(depotCles, 'autre-coffre');
  writeFileSync(mauvaiseCleCoffre, randomBytes(32).toString('hex'), { mode: 0o600 });
  const coffreInitial = readFileSync(chemins.coffre);
  assert.equal(lancer('creer', options, mauvaiseCleCoffre).status, 1);
  assert.deepEqual(readFileSync(chemins.coffre).equals(coffreInitial), true, 'le coffre source reste intact');
  assert.equal(existsSync(archive), false);
  const fichiers = () => creerFichiers({ racine: contenu, dossierDonnees: volume });
  const partages = () => creerPartages({ dossierDonnees: volume, fichiers: fichiers() });
  const gestion = partages();
  const lien = await gestion.creer({ chemin: 'notice.txt', motDePasse: randomBytes(16).toString('hex') });
  const jetonPartage = await gestion.emettreJeton(lien.id, await gestion.trouver(lien.id));
  writeFileSync(join(volume, 'copie-fictive.txt'), 'Donnée non répertoriée', { mode: 0o600 });
  ouvrirStockage(chemins.supervision).fermer();
  const db = new DatabaseSync(chemins.supervision);
  try {
    db.exec(readFileSync(new URL('./exemples/migration-donnees/historique.sql', import.meta.url), 'utf8'));
    assert.ok(statSync(chemins.supervision + '-wal').size > 0);
    const resultat = lancer('creer', options, cleCoffre);
    assert.equal(resultat.status, 0, resultat.stderr);
  } finally { db.close(); }
  assert.equal(statSync(archive).mode & 0o777, 0o600);
  assert.equal(readFileSync(archive).includes(Buffer.from('copie-fictive.txt')), false);
  assert.equal(lancer('restaurer', options, cleCoffre).status, 1, 'le volume existant est protégé');

  rmSync(volume, { recursive: true });
  assert.equal(lancer('restaurer', options, mauvaiseCleCoffre).status, 1);
  assert.equal(lancer('restaurer', { ...options, image: 'sha256:' + 'b'.repeat(64) }, cleCoffre).status, 1);
  assert.equal(existsSync(volume), false);
  const restauration = lancer('restaurer', options, cleCoffre);
  assert.equal(restauration.status, 0, restauration.stderr);

  assert.equal(statSync(volume).mode & 0o777, 0o700);
  for (const fichier of [chemins.coffre, chemins.sessions, chemins.supervision, chemins.fichiersPartages]) {
    assert.equal(statSync(fichier).mode & 0o777, 0o600);
  }
  assert.equal(existsSync(chemins.coffreCle), false);
  assert.equal(existsSync(chemins.supervision + '-wal'), false);
  const restauree = new DatabaseSync(chemins.supervision, { readOnly: true });
  try {
    assert.equal(restauree.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { restauree.close(); }
  const supervision = ouvrirStockage(chemins.supervision);
  try { assert.deepEqual(supervision.historique(0), [{ date: 1735689600000, cpu: 42 }]); }
  finally { supervision.fermer(); }
  const relance = demarrer();
  try {
    relance.admin.listen(0, '127.0.0.1');
    await once(relance.admin, 'listening');
    const adresse = 'http://127.0.0.1:' + relance.admin.address().port;
    const privee = await fetch(adresse + '/admin/api/disposition', { headers: { cookie } });
    assert.equal(privee.status, 200);
    await privee.body.cancel();
    const ressource = adresse + '/api/partage/' + lien.id + '/fichier';
    const refusee = await fetch(ressource);
    assert.equal(refusee.status, 401);
    await refusee.body.cancel();
    const partage = await fetch(ressource, { headers: { cookie: 'partage_' + lien.id + '=' + jetonPartage } });
    assert.equal(partage.status, 200);
    assert.equal(await partage.text(), 'Notice fictive');
  } finally {
    if (relance.admin.listening) {
      const fin = once(relance.admin, 'close');
      relance.admin.close();
      relance.admin.closeAllConnections();
      await fin;
    }
    await relance.supervision.arreter();
    await relance.arreterModules();
  }
  assert.equal(creerCoffre({ dossier: volume, env, lectureStricte: true }).lire('DEMO_TOKEN') === accesFictif, true);
  assert.equal((await partages().trouver(lien.id)).chemin, 'notice.txt');
  assert.equal(readFileSync(join(volume, 'copie-fictive.txt'), 'utf8'), 'Donnée non répertoriée');
});

test('stockage absent, espace insuffisant, mauvaise clé et archive altérée laissent intactes les destinations', async t => {
  const { parent, volume, destination, depotCles, archive, options } = installation(t);
  const fichier = join(volume, 'historique.json');
  writeFileSync(fichier, '{"fictif":true}');
  await assert.rejects(sauvegarderVolume({ ...options, archive: join(parent, 'absent', 'archive') }), /ENOENT/);
  const espaceNul = async () => ({ bsize: 4096, bavail: 0 });
  await assert.rejects(sauvegarderVolume({ ...options, statfs: espaceNul }), { code: 'ENOSPC' });
  assert.deepEqual(readdirSync(destination), []);
  await sauvegarderVolume(options);
  const octets = readFileSync(archive);
  await assert.rejects(sauvegarderVolume(options), { code: 'EEXIST' });
  assert.deepEqual(readFileSync(archive), octets);

  const cible = join(parent, 'restaure');
  const reprise = { ...options, volume: cible };
  await assert.rejects(restaurerVolume({ ...reprise, statfs: espaceNul }), { code: 'ENOSPC' });
  const autreCle = join(depotCles, 'autre');
  writeFileSync(autreCle, randomBytes(32), { mode: 0o600 });
  assert.equal(lancer('restaurer', { ...reprise, cle: autreCle }).status, 1);
  const autreArchive = join(destination, 'alteree');
  octets[octets.length - 1] ^= 1;
  writeFileSync(autreArchive, octets, { mode: 0o600 });
  assert.equal(lancer('restaurer', { ...reprise, archive: autreArchive }).status, 1);
  assert.equal(existsSync(cible), false);
  assert.equal(readdirSync(parent).some(nom => nom.startsWith('.iportail-')), false);
  assert.equal(readFileSync(fichier, 'utf8'), '{"fictif":true}');
});

test('le volume et l’archive restent séparés et les liens ne sont pas suivis', async t => {
  const { parent, volume, archive, options } = installation(t);
  await assert.rejects(sauvegarderVolume({ ...options, archive: join(volume, 'interdite') }));
  symlinkSync(parent, join(volume, 'lien'));
  await assert.rejects(sauvegarderVolume(options));
  assert.equal(existsSync(archive), false);
});

test('une base corrompue et une clé exposée font échouer la sauvegarde sans modifier la source', async t => {
  const { volume, destination, archive, cle, options } = installation(t);
  const base = cheminsDonnees(volume).supervision;
  const corrompue = Buffer.from('SQLite format 3\0exemple corrompu');
  writeFileSync(base, corrompue, { mode: 0o600 });
  await assert.rejects(sauvegarderVolume(options), { code: 'SQLITE' });
  assert.deepEqual(readFileSync(base), corrompue);
  assert.deepEqual(readdirSync(destination), []);
  rmSync(base);

  const cleExposee = cle + '-exposee';
  writeFileSync(cleExposee, randomBytes(32), { mode: 0o600 });
  chmodSync(cleExposee, 0o644);
  const retour = lancer('creer', { ...options, cle: cleExposee });
  assert.equal(retour.status, 1);
  assert.equal(retour.stderr.includes(cleExposee), false);
  assert.equal(existsSync(archive), false);
});
