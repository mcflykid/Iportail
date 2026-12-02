import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { creerAuth, totpCode } from '../server/auth.js';
import { creerCoffre } from '../server/prive/coffre.js';

const entree = fileURLToPath(new URL('../server/index.js', import.meta.url));
const environnement = data => ({
  ROLE: 'unique', NODE_ENV: 'production', DEV: '1', DATA_DIR: data,
  HOTE_ADMIN: '127.0.0.1', PORT_ADMIN: '0',
  PLEX_TOKEN: 'fixture-jeton-prive',
});

async function demarrer(env, lire) {
  const enfant = spawn(process.execPath, [entree], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const arret = once(enfant, 'close');
  let sortie = '';
  let erreur = '';
  enfant.stderr.setEncoding('utf8').on('data', bloc => { erreur += bloc; });
  enfant.stdout.setEncoding('utf8');
  try {
    const ecoute = new Promise((resolve, reject) => {
      const delai = setTimeout(() => reject(new Error('Délai de démarrage dépassé.')), 10_000);
      const terminer = () => { clearTimeout(delai); resolve(); };
      enfant.once('close', terminer);
      enfant.stdout.on('data', bloc => {
        sortie += bloc;
        if (sortie.includes('Portail + administration')) terminer();
      });
    });
    await ecoute;
    assert.match(sortie, /Portail \+ administration/);
    await lire?.(sortie + erreur);
  } finally {
    enfant.kill();
    assert.deepEqual(await arret, [0, null], erreur);
  }
  return sortie;
}

test('le lancement direct annonce le volume et le coffre, du premier démarrage au redémarrage', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const env = environnement(dossier);
  const verifier = sortie => {
    assert.match(sortie, /^\d{4}-\d{2}-\d{2}T[^ ]+Z \[INFO\] \[demarrage\] Iportail \d+\.\d+\.\d+ .*unique/m);
    assert.match(sortie, /\[INFO\] \[volume\] Volume accessible/);
    assert.match(sortie, /\[INFO\] \[coffre\] Coffre disponible/);
    assert.ok(!sortie.includes(dossier));
    assert.doesNotMatch(sortie, /fixture-/);
  };
  const fichierCode = join(dossier, 'code-installation');
  const neuf = await demarrer({ ...env, IPORTAIL_LOG_DETAIL: 'true' }, async traces => {
    const code = (await readFile(fichierCode, 'utf8')).trim();
    assert.ok(code && !traces.includes(code), 'le code doit rester dans son fichier');
    verifier(traces);
  });
  assert.doesNotMatch(neuf, /\[DETAIL\]/);

  const coffre = creerCoffre({ dossier, env, lectureStricte: true });
  const auth = creerAuth({ dossierDonnees: dossier, coffre, journal() {}, codeDansFichier: true });
  const code = (await readFile(fichierCode, 'utf8')).trim();
  const installation = await auth.installer(code, 'fixture-mot-de-passe', 'fixture-compte');
  assert.equal(installation.ok, true);
  assert.equal((await auth.confirmerInstallation(code,
    totpCode(installation.totp.secret, Math.floor(Date.now() / 30_000)))).ok, true);

  const reprise = await demarrer({ ...env, IPORTAIL_LOG_DETAIL: '1' }, traces => {
    verifier(traces);
    assert.ok(!traces.includes(installation.totp.secret), 'la clé TOTP doit rester dans le coffre');
    return assert.rejects(readFile(fichierCode), { code: 'ENOENT' });
  });
  assert.match(reprise, /\[DETAIL\] \[demarrage\] Configuration administrateur présente/);
});

test('un volume ou un coffre en panne produit une cause exploitable sur stdout', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cheminPrive = join(dossier, 'fixture-chemin-prive');
  await writeFile(cheminPrive, 'fixture-secret-fichier');
  await writeFile(join(dossier, 'coffre.json'), 'fixture-coffre-confidentiel', { mode: 0o600 });
  for (const [data, cause] of [[cheminPrive, /\[ERREUR\] \[volume\] Volume inaccessible/],
    [dossier, /\[ERREUR\] \[coffre\] Coffre indisponible/]]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [entree], {
      env: environnement(data), encoding: 'utf8', timeout: 10_000,
    });
    assert.equal(status, 1);
    assert.match(stdout, cause);
    assert.doesNotMatch(stdout + stderr, /fixture-|Portail \+ administration|Error: /);
  }
});
