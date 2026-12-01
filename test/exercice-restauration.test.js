import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sauvegarderVolume } from '../server/stockage/sauvegarde-volume.js';
import { totpCode } from '../server/auth.js';
import { creerApplication } from './serveur-fixture.mjs';

const image = 'sha256:' + 'a'.repeat(64);
const commande = fileURLToPath(new URL('../outils/repeter-restauration.mjs', import.meta.url));

async function installation(t) {
  const parent = await mkdtemp(join(await realpath(tmpdir()), 'iportail-test-repetition-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  for (const nom of ['volume', 'archives', 'cles', 'fichiers', 'essai']) await mkdir(join(parent, nom), { mode: 0o700 });
  const volume = join(parent, 'volume');
  const archive = join(parent, 'archives', 'archive.ipbk');
  const cle = join(parent, 'cles', 'cle');
  const dossierTemporaire = join(parent, 'essai');
  const racineFichiers = join(parent, 'fichiers');
  await writeFile(cle, randomBytes(32), { mode: 0o600 });
  await writeFile(join(volume, 'notice.txt'), 'Notice fictive', { mode: 0o600 });
  return { volume, archive, cle, image, dossierTemporaire, racineFichiers };
}

test('la commande vérifie la copie et efface sa destination isolée', async t => {
  const options = await installation(t);
  await sauvegarderVolume(options);
  const resultat = spawnSync(process.execPath, [commande, options.archive, options.cle, image], {
    env: { TMPDIR: options.dossierTemporaire, DATA_DIR: options.volume, FICHIERS_RACINE: options.racineFichiers },
    encoding: 'utf8', timeout: 15_000,
  });
  assert.equal(resultat.status, 0, 'la commande doit aboutir');
  assert.match(resultat.stdout, /Archive et image d’origine : vérifiées/);
  assert.match(resultat.stdout, /Montage Fichiers : accessible/);
  assert.match(resultat.stdout, /Copie d’exercice : supprimée/);
  assert.doesNotMatch(resultat.stdout + resultat.stderr, /Notice fictive|iportail-test-repetition-|sha256:/);
  assert.deepEqual(await readdir(options.dossierTemporaire), []);
  assert.equal(await readFile(join(options.volume, 'notice.txt'), 'utf8'), 'Notice fictive');
  const temporaireDansVolume = join(options.volume, 'essai');
  await mkdir(temporaireDansVolume, { mode: 0o700 });
  const dansVolume = spawnSync(process.execPath, [commande, options.archive, options.cle, image], {
    env: { TMPDIR: temporaireDansVolume, DATA_DIR: options.volume }, encoding: 'utf8', timeout: 15_000,
  });
  assert.equal(dansVolume.status, 1, 'l’exercice refuse un temporaire dans le volume configuré');
  assert.match(dansVolume.stderr, /hors du volume d’origine/);
  assert.deepEqual(await readdir(temporaireDansVolume), []);
});

test('la commande protège aussi le volume par défaut d’un lancement Node', async t => {
  const options = await installation(t);
  await sauvegarderVolume(options);
  const copie = join(dirname(options.volume), 'installation-node');
  const volumeParDefaut = join(copie, 'data', 'runtime');
  const outils = join(copie, 'outils');
  await mkdir(volumeParDefaut, { recursive: true, mode: 0o700 });
  await mkdir(outils, { mode: 0o700 });
  await cp(new URL('../server', import.meta.url), join(copie, 'server'), { recursive: true });
  await cp(new URL('../web/public', import.meta.url), join(copie, 'web', 'public'), { recursive: true });
  const outil = join(outils, 'repeter-restauration.mjs');
  await cp(commande, outil);
  await writeFile(join(copie, 'package.json'), '{"type":"module"}');
  const resultat = spawnSync(process.execPath, [outil, options.archive, options.cle, image], {
    env: { TMPDIR: volumeParDefaut }, encoding: 'utf8', timeout: 15_000,
  });
  assert.equal(resultat.status, 1, 'l’exercice refuse un temporaire dans le volume par défaut');
  assert.match(resultat.stderr, /hors du volume d’origine/);
  assert.deepEqual(await readdir(volumeParDefaut), []);
});

test('la destination disparaît aussi en cas de clé, image, espace ou montage incorrects', async t => {
  const { avecRestaurationExercice } = await import('../server/stockage/exercice-restauration.js');
  const options = await installation(t);
  await sauvegarderVolume(options);
  async function refuser(surcharge, code) {
    await assert.rejects(avecRestaurationExercice({ ...options, ...surcharge }), { code });
    assert.deepEqual(await readdir(options.dossierTemporaire), []);
  }
  await refuser({ cle: options.cle + '-absente' }, 'ENOENT');
  const cleInvalide = options.cle + '-invalide';
  await writeFile(cleInvalide, randomBytes(32), { mode: 0o600 });
  await refuser({ cle: cleInvalide }, 'ARCHIVE');
  await refuser({ image: 'sha256:' + 'b'.repeat(64) }, 'IMAGE');
  await refuser({ statfs: async () => ({ bavail: 0, bsize: 4096 }) }, 'ENOSPC');
  await refuser({ racineFichiers: options.racineFichiers + '-absente' }, 'MONTAGE');
});

test('le compte fictif du coffre restauré exige son second facteur sur boucle locale', async t => {
  const { avecRestaurationExercice } = await import('../server/stockage/exercice-restauration.js');
  const options = await installation(t);
  const cleCoffre = join(dirname(options.cle), 'coffre');
  await writeFile(cleCoffre, randomBytes(32).toString('hex'), { mode: 0o600 });
  const env = { COFFRE_CLE_FICHIER: cleCoffre };
  const utilisateur = 'exercice-fictif';
  const motDePasse = randomBytes(24).toString('hex');
  const pas = () => Math.floor(Date.now() / 30_000);
  let code;
  const source = creerApplication({ role: 'prive', dossierDonnees: options.volume, env,
    journal(m) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(m)?.[1]; } });
  let secret;
  try {
    const installation = await source.auth.installer(code, motDePasse, utilisateur);
    secret = installation.totp.secret;
    assert.ok((await source.auth.confirmerInstallation(code, totpCode(secret, pas()))).ok);
  } finally { await source.arreterModules(); }
  await sauvegarderVolume({ ...options, cleCoffre });
  await assert.rejects(avecRestaurationExercice(options), { code: 'COFFRE' });
  assert.deepEqual(await readdir(options.dossierTemporaire), []);
  await avecRestaurationExercice({ ...options, cleCoffre }, async volume => {
    assert.notEqual(volume, options.volume);
    assert.equal(dirname(dirname(volume)), options.dossierTemporaire);
    assert.equal((await stat(dirname(volume))).mode & 0o777, 0o700);
    const cible = creerApplication({ role: 'prive', dossierDonnees: volume, env, journal() {} });
    try {
      cible.admin.listen(0, '127.0.0.1');
      await once(cible.admin, 'listening');
      const adresse = 'http://127.0.0.1:' + cible.admin.address().port;
      const connexion = code2fa => fetch(adresse + '/admin/api/connexion', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ utilisateur, motDePasse, code2fa }) });
      assert.equal((await connexion()).status, 401);
      const resultat = await connexion(totpCode(secret, pas() + 1));
      assert.equal(resultat.status, 200);
      const cookie = resultat.headers.get('set-cookie').split(';', 1)[0];
      const etat = await (await fetch(adresse + '/admin/api/etat', { headers: { cookie } })).json();
      assert.equal(etat.connecte, true);
    } finally {
      cible.admin.closeAllConnections();
      if (cible.admin.listening) await new Promise(ok => cible.admin.close(ok));
      await cible.arreterModules();
    }
  });
  assert.deepEqual(await readdir(options.dossierTemporaire), []);
});
