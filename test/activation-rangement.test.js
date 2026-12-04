import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { reserverVolume } from '../server/stockage/verrou-volume.js';
import { restaurerVolume } from '../server/stockage/sauvegarde-volume.js';
import { creerApplication } from './serveur-fixture.mjs';

const outil = fileURLToPath(new URL('../outils/preparer-rangement.mjs', import.meta.url));
const serveur = fileURLToPath(new URL('../server/index.js', import.meta.url));
const mode = fichier => statSync(fichier).mode & 0o777;

function installation(t) {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'portail-activation-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const volume = join(parent, 'donnees');
  const archives = join(parent, 'archives');
  const cle = join(parent, 'cle-archive');
  mkdirSync(volume, { mode: 0o700 });
  mkdirSync(archives, { mode: 0o700 });
  writeFileSync(cle, randomBytes(32), { mode: 0o600 });
  const image = 'sha256:' + 'a'.repeat(64);
  const env = {
    DATA_DIR: volume, ROLE: 'unique', IPORTAIL_RANGEMENT: 'v1', IPORTAIL_IMAGE_ORIGINE: image,
    IPORTAIL_ARCHIVES_DIR: archives, IPORTAIL_ARCHIVES_CLE_FICHIER: cle,
  };
  return { parent, volume, archives, cle, image, env, marqueur: join(volume, 'stockage.json') };
}

function lancer(fichier, env) {
  return spawnSync(process.execPath, [fichier], { env, encoding: 'utf8', timeout: 12_000 });
}

test('la préparation est inactive par défaut et le rôle public reste en lecture seule', t => {
  const { volume } = installation(t);
  for (const env of [{ DATA_DIR: volume }, { DATA_DIR: volume, IPORTAIL_RANGEMENT: 'v1', ROLE: 'public' }]) {
    const resultat = lancer(outil, env);
    assert.equal(resultat.status, 0, resultat.stderr);
    assert.deepEqual(readdirSync(volume), []);
  }
  const historique = creerApplication({ env: { ROLE: 'public', IPORTAIL_RANGEMENT: 'v1' }, dossierDonnees: volume });
  assert.ok(historique.publique);
  assert.deepEqual(readdirSync(volume), []);
});

test('un écrivain en v1 attend la préparation même en démarrage direct', t => {
  const { env, volume, archives } = installation(t);
  const resultat = lancer(serveur, { ...env, HOTE_ADMIN: '127.0.0.1', PORT_ADMIN: '0' });
  assert.equal(resultat.status, 1, resultat.stderr);
  assert.match(resultat.stderr, /préparation du rangement v1/);
  assert.doesNotMatch(resultat.stdout, /Portail \+/);
  assert.deepEqual(readdirSync(volume), []);
  assert.deepEqual(readdirSync(archives), []);
  assert.throws(() => creerApplication({ env }), /préparation du rangement v1/);
});

test('l’activation crée l’archive liée au marqueur et permet de redémarrer puis de restaurer', { timeout: 15_000 }, async t => {
  const { env, volume, archives, marqueur, parent, cle, image } = installation(t);
  const historique = creerApplication({ dossierDonnees: volume, role: 'prive', env: {}, journal() {} });
  await historique.arreterModules();
  const disposition = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
  disposition.rev = 35;
  const ancienFichier = join(volume, 'disposition.json');
  writeFileSync(ancienFichier, JSON.stringify(disposition), { mode: 0o600 });
  // La migration déplace la disposition historique : garder ses octets pour vérifier l'archive d'avant v1.
  const contenuAncien = readFileSync(ancienFichier);

  const premiere = lancer(outil, env);
  assert.equal(premiere.status, 0, premiere.stderr);
  const archivesCreees = readdirSync(archives);
  assert.equal(archivesCreees.length, 1);
  const ancienneArchive = join(archives, archivesCreees[0]);
  assert.equal(mode(ancienneArchive), 0o600);
  const selection = JSON.parse(readFileSync(marqueur, 'utf8'));
  assert.equal(selection.archive, archivesCreees[0]);
  assert.equal(JSON.parse(readFileSync(cheminsDonnees(volume).disposition)).rev, 35);

  const relance = lancer(outil, { ROLE: 'unique', IPORTAIL_RANGEMENT: 'v1', DATA_DIR: volume });
  assert.equal(relance.status, 0, relance.stderr);
  assert.deepEqual(readdirSync(archives), archivesCreees);
  assert.deepEqual(JSON.parse(readFileSync(marqueur)), selection);
  for (const rangement of ['v1', '']) {
    const app = creerApplication({ env: { ROLE: 'unique', DATA_DIR: volume, IPORTAIL_RANGEMENT: rangement }, journal() {} });
    try { assert.equal(app.stockage.lire().rev, 35); }
    finally { await app.arreterModules(); }
  }

  const processus = spawn(process.execPath, [serveur], {
    env: {
      ROLE: 'unique', DATA_DIR: volume, IPORTAIL_RANGEMENT: 'v1',
      NODE_ENV: 'production', HOTE_ADMIN: '127.0.0.1', PORT_ADMIN: '0',
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  t.after(() => processus.kill());
  const arret = once(processus, 'exit');
  let sortie = '';
  try {
    await Promise.race([
      new Promise(resolve => {
        processus.stdout.setEncoding('utf8');
        processus.stdout.on('data', texte => {
          sortie += texte;
          if (sortie.includes('Portail + administration')) resolve();
        });
      }),
      arret,
    ]);
    assert.match(sortie, /Portail \+ administration/);
  } finally { processus.kill(); }
  assert.deepEqual(await arret, [0, null]);

  const retour = join(parent, 'retour');
  await restaurerVolume({ volume: retour, archive: ancienneArchive, cle, image });
  assert.equal(existsSync(join(retour, 'stockage.json')), false);
  assert.deepEqual(readFileSync(join(retour, 'disposition.json')), contenuAncien);
});

test('les modes inconnus, les paramètres manquants et un écrivain bloquent la préparation', t => {
  const { env, volume, archives, marqueur } = installation(t);
  assert.equal(lancer(outil, { ...env, IPORTAIL_RANGEMENT: 'v9' }).status, 1);
  assert.equal(lancer(outil, { ...env, IPORTAIL_ARCHIVES_CLE_FICHIER: '' }).status, 1);
  assert.deepEqual(readdirSync(volume), []);
  const verrou = reserverVolume(volume);
  try {
    const resultat = lancer(outil, env);
    assert.equal(resultat.status, 1);
    assert.match(resultat.stderr, /Volume utilisé/);
  } finally { verrou.close(); }
  assert.equal(existsSync(marqueur), false);
  assert.deepEqual(readdirSync(archives), []);
});

test('une sauvegarde impossible laisse la disposition historique et empêche le démarrage opt-in', t => {
  const { env, volume, marqueur, parent } = installation(t);
  const original = JSON.parse(readFileSync(new URL('./exemples/catalogue.json', import.meta.url)));
  const contenu = JSON.stringify(original);
  writeFileSync(join(volume, 'disposition.json'), contenu, { mode: 0o600 });
  const cheminInaccessible = join(parent, 'archives-indisponibles');
  const resultat = lancer(outil, { ...env, IPORTAIL_ARCHIVES_DIR: cheminInaccessible });
  assert.equal(resultat.status, 1);
  assert.doesNotMatch(resultat.stderr, /archives-indisponibles/);
  assert.equal(existsSync(marqueur), false);
  assert.equal(readFileSync(join(volume, 'disposition.json'), 'utf8'), contenu);
  assert.throws(() => creerApplication({ env }), /préparation du rangement v1/);
});
