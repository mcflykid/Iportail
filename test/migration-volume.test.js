import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { migrerVolume } from '../server/stockage/migration-volume.js';
import { restaurerVolume, sauvegarderVolume } from '../server/stockage/sauvegarde-volume.js';
import { ouvrirStockage } from '../server/supervision/stockage.js';
import { creerApplication } from './serveur-fixture.mjs';

const image = 'sha256:' + 'a'.repeat(64);
const jeu = JSON.parse(readFileSync(new URL('./exemples/migration-donnees/ancien-volume.json', import.meta.url)));
const catalogue = () => JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));

function installation(t) {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'iportail-migration-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const volume = join(parent, 'donnees');
  const archives = join(parent, 'archives');
  const cle = join(parent, 'cle-archive');
  mkdirSync(volume, { mode: 0o700 });
  mkdirSync(archives, { mode: 0o700 });
  writeFileSync(cle, randomBytes(32), { mode: 0o600 });
  const archive = join(archives, 'original.ipbk');
  return { parent, archive, cle, volume, image };
}

function ecrire(volume, nom, contenu) {
  const fichier = join(volume, nom);
  mkdirSync(dirname(fichier), { recursive: true, mode: 0o700 });
  writeFileSync(fichier, JSON.stringify(contenu), { mode: 0o600 });
}

test('la publication bascule les lecteurs et une restauration retrouve le rangement d’origine', async t => {
  const options = installation(t);
  const { volume, parent } = options;
  for (const [nom, contenu] of Object.entries(jeu)) ecrire(volume, nom, contenu);
  const d = catalogue();
  d.rev = 12;
  ecrire(volume, 'disposition.json', d);
  const ancienneBase = cheminsDonnees(volume).supervision;
  ouvrirStockage(ancienneBase).fermer();
  const base = new DatabaseSync(ancienneBase);
  base.exec(readFileSync(new URL('./exemples/migration-donnees/historique.sql', import.meta.url), 'utf8'));
  const journaux = [];
  const avant = creerApplication({ role: 'public', dossierDonnees: volume, env: {}, journal: ligne => journaux.push(ligne) });
  avant.publique.listen(0, '127.0.0.1');
  await once(avant.publique, 'listening');
  t.after(() => { avant.publique.close(); avant.publique.closeAllConnections(); });
  const adresse = 'http://127.0.0.1:' + avant.publique.address().port;
  const lirePublique = chemin => fetch(adresse + chemin).then(r => r.json());
  assert.equal((await lirePublique('/api/disposition')).rev, 12);
  assert.equal((await lirePublique('/api/mentions-legales')).conditions.title, jeu['mentions-legales.json'].conditions.title);
  try { await migrerVolume(options); } finally { base.close(); }
  const chemins = cheminsDonnees(volume);
  assert.match(chemins.disposition, /\/v1\/[^/]+\/reglages\/disposition\.json$/);
  assert.equal(statSync(chemins.disposition).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(chemins.disposition)).mode & 0o777, 0o700);
  writeFileSync(chemins.disposition, 'DONNEE_FICTIVE', { mode: 0o600 });
  const invalide = await fetch(adresse + '/api/disposition');
  assert.equal(invalide.status, 500);
  await invalide.body.cancel();
  assert.ok(journaux.every(ligne => !ligne.includes('DONNEE_FICTIVE')));
  d.rev = 13;
  ecrire(dirname(chemins.disposition), 'disposition.json', d);
  assert.equal((await lirePublique('/api/disposition')).rev, 13);
  assert.equal(JSON.parse(readFileSync(chemins.catalogueModules)).rev, 12);
  const historique = ouvrirStockage(chemins.supervision);
  try { assert.deepEqual(historique.historique(0), [{ date: 1735689600000, cpu: 42 }]); }
  finally { historique.fermer(); }
  const apresBascule = { ...options, archive: join(parent, 'archives', 'apres.ipbk') };
  await sauvegarderVolume(apresBascule);
  const autre = join(parent, 'apres');
  await restaurerVolume({ ...apresBascule, volume: autre });
  assert.equal(JSON.parse(readFileSync(cheminsDonnees(autre).disposition)).rev, 13);
  assert.equal(JSON.parse(readFileSync(join(volume, 'disposition.json'))).rev, 12);
  const retour = join(parent, 'retour');
  await restaurerVolume({ ...options, volume: retour });
  assert.equal(cheminsDonnees(retour).disposition, join(retour, 'disposition.json'));
  assert.equal(JSON.parse(readFileSync(join(retour, 'disposition.json'))).rev, 12);
  assert.equal(existsSync(join(retour, 'stockage.json')), false);
});

test('une interruption avant le marqueur garde la lecture historique et permet de refaire la copie', async t => {
  const options = installation(t);
  const { parent, volume } = options;
  ecrire(volume, 'disposition.json', catalogue());
  await assert.rejects(migrerVolume({ ...options, avantPublication() { throw new Error('interruption fictive'); } }), /interruption fictive/);
  assert.equal(cheminsDonnees(volume).disposition, join(volume, 'disposition.json'));
  await migrerVolume({ ...options, archive: join(parent, 'archives', 'nouvelle.ipbk') });
  assert.notEqual(cheminsDonnees(volume).disposition, join(volume, 'disposition.json'));
});

test('un volume neuf migré démarre en unique et une relance ne publie pas une seconde version', async t => {
  const options = installation(t);
  assert.equal(await migrerVolume(options), true);
  assert.equal(await migrerVolume(options), false);
  const app = creerApplication({ role: 'unique', dossierDonnees: options.volume, env: {}, journal() {} });
  try {
    assert.ok(app.admin);
    assert.ok(app.auth);
    assert.ok(existsSync(cheminsDonnees(options.volume).coffreCle));
  } finally { await app.arreterModules(); }
});

test('la migration refuse les écrivains compatibles et les versions illisibles', async t => {
  const { reserverVolume } = await import('../server/stockage/verrou-volume.js');
  const options = installation(t);
  const verrou = reserverVolume(options.volume);
  try {
    await assert.rejects(migrerVolume(options), /Volume utilisé/);
    assert.equal(existsSync(options.archive), false);
  } finally { verrou.close(); }
  ecrire(options.volume, 'stockage.json', { version: 99 });
  assert.throws(() => creerApplication({ role: 'public', dossierDonnees: options.volume, env: {} }), /Version de stockage/);
  await assert.rejects(migrerVolume(options), /Version de stockage/);
});

test('une disposition corrompue reste dans le volume historique sans publier de marqueur', async t => {
  const options = installation(t);
  const fichier = join(options.volume, 'disposition.json');
  writeFileSync(fichier, '{', { mode: 0o600 });
  await assert.rejects(migrerVolume(options), /Disposition source invalide/);
  assert.equal(existsSync(join(options.volume, 'stockage.json')), false);
  assert.equal(readFileSync(fichier, 'utf8'), '{');
});
