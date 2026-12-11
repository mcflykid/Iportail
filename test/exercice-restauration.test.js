import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sauvegarderVolume } from '../server/stockage/sauvegarde-volume.js';
import { totpCode } from '../server/auth.js';
import { cheminsDonnees } from '../server/chemins-donnees.js';
import { avecRestaurationExercice } from '../server/stockage/exercice-restauration.js';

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

// Le canal IPC transmet le port choisi par le système et règle l’horloge de l’essai.
const demarrage = `
  import { mock } from 'node:test';
  import { demarrerDirectement } from './server/application/demarrage-direct.js';
  import { creerJournalDemarrage } from './server/journal-technique.js';
  import { creerApplication } from './server/index.js';
  mock.timers.enable({ apis: ['Date'], now: Number(process.env.HORLOGE_EXERCICE) });
  process.on('message', maintenant => {
    mock.timers.setTime(maintenant);
    process.send(maintenant);
  });
  await demarrerDirectement(process.env, creerJournalDemarrage(process.env), options => {
    const app = creerApplication(options);
    app.admin.once('listening', () => process.send(app.admin.address().port));
    return app;
  });
`;

async function avecPortail(volume, env, maintenant, action) {
  const enfant = spawn(process.execPath, ['--input-type=module', '--eval', demarrage], {
    cwd: new URL('../', import.meta.url),
    env: { ROLE: 'unique', NODE_ENV: 'production', DEV: '1', DATA_DIR: volume,
      HOTE_ADMIN: '127.0.0.1', PORT_ADMIN: '0', HORLOGE_EXERCICE: String(maintenant), ...env },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const arret = new Promise(resolve => enfant.once('close', (code, signal) => resolve({ code, signal })));
  const attente = AbortSignal.timeout(10_000);
  let sortie;
  try {
    const port = await Promise.race([
      once(enfant, 'message', { signal: attente }).then(([port]) => port),
      arret.then(({ code }) => { throw new Error('Démarrage interrompu, code ' + code); }),
    ]);
    const origine = 'http://127.0.0.1:' + port;
    let session = {};
    async function requete(route, { method = 'GET', corps, statut = 200 } = {}) {
      const reponse = await fetch(origine + '/admin/api/' + route, {
        method, headers: { origin: origine, ...session, 'content-type': 'application/json' },
        body: JSON.stringify(corps), signal: AbortSignal.timeout(5_000),
      });
      const donnees = await reponse.json();
      assert.equal(reponse.status, statut, method + ' ' + route);
      if (route === 'connexion' && statut === 200) {
        const cookie = reponse.headers.get('set-cookie').split(';', 1)[0];
        assert.ok(donnees.csrf);
        session = { cookie, 'x-csrf': donnees.csrf };
      }
      return donnees;
    }
    async function reglerHorloge(date) {
      const retour = once(enfant, 'message', { signal: AbortSignal.timeout(5_000) });
      enfant.send(date);
      const [dateAppliquee] = await retour;
      assert.equal(dateAppliquee, date, 'horloge du portail');
    }
    await action(requete, reglerHorloge);
  } finally {
    enfant.kill('SIGTERM');
    const delai = setTimeout(() => enfant.kill('SIGKILL'), 10_000);
    try { sortie = await arret; }
    finally { clearTimeout(delai); }
  }
  assert.deepEqual(sortie, { code: 0, signal: null });
}

async function lirePortail(requete) {
  const apps = (await requete('prive/modules')).modules.sort();
  const { reglages, version, rev, apps: raccourcis, dossiers, widgets, piles, pages, dock, profils } = await requete('disposition');
  const coffre = (await requete('prive/acces/radarr/reveler', { method: 'POST' })).valeurs;
  return { apps, reglages, coffre, disposition: { version, rev, raccourcis, dossiers, widgets, piles, pages, dock, profils } };
}

test('la restauration complète conserve apps, réglages, coffre et disposition et exige le second facteur', { timeout: 45_000 }, async t => {
  const options = await installation(t);
  const cleCoffre = join(dirname(options.cle), 'coffre');
  await writeFile(cleCoffre, randomBytes(32).toString('hex'), { mode: 0o600 });
  const env = { COFFRE_CLE_FICHIER: cleCoffre };
  const utilisateur = 'exercice-fictif';
  const motDePasse = randomBytes(24).toString('hex');
  const cleService = randomBytes(24).toString('hex');
  const periodeTotp = 30_000;
  const avantBascule = Date.UTC(2026, 0, 1) - 2_001;
  const apresBascule = avantBascule + 2_002;
  const connexionSource = apresBascule + periodeTotp;
  const connexionRestauree = connexionSource + periodeTotp;
  const codeTotpA = (secret, date) => totpCode(secret, Math.floor(date / periodeTotp));
  let secret, attendu;

  await avecPortail(options.volume, env, avantBascule, async (requete, reglerHorloge) => {
    assert.equal((await requete('etat')).configure, false);
    const code = (await readFile(cheminsDonnees(options.volume).codeInstallation, 'utf8')).trim();
    const post = (route, corps) => requete(route, { method: 'POST', corps });
    const { totp } = await post('installer', { code, utilisateur, motDePasse, confirmationMotDePasse: motDePasse });
    secret = totp.secret;
    const codeTotp = codeTotpA(secret, avantBascule);
    // La requête est traitée 2 002 ms après la génération du code, juste après la bascule.
    await reglerHorloge(apresBascule);
    await post('installer/confirmer', { code, codeTotp });
    await reglerHorloge(connexionSource);
    await post('connexion', { utilisateur, motDePasse, code2fa: codeTotpA(secret, connexionSource) });

    assert.ok(!(await requete('prive/modules')).modules.includes('assistant'));
    await post('prive/catalogue-apps/assistant/activer');
    await post('prive/acces/radarr', { champs: { cle: cleService }, motDePasse });
    const disposition = await requete('disposition');
    disposition.reglages.apparence = 'sombre';
    disposition.pages[0].elements.find(e => e.id === 'horloge').col = 2;
    await requete('disposition', { method: 'PUT', corps: disposition });

    attendu = await lirePortail(requete);
    assert.ok(attendu.apps.includes('assistant'));
    assert.equal(attendu.reglages.apparence, 'sombre');
    assert.equal(attendu.disposition.pages[0].elements.find(e => e.id === 'horloge').col, 2);
    assert.equal(attendu.coffre.cle, cleService);
  });

  await sauvegarderVolume({ ...options, cleCoffre });
  await assert.rejects(avecRestaurationExercice(options), { code: 'COFFRE' });
  assert.deepEqual(await readdir(options.dossierTemporaire), []);
  await rm(options.volume, { recursive: true });

  await avecRestaurationExercice({ ...options, cleCoffre }, async volume => {
    assert.notEqual(volume, options.volume);
    assert.equal(dirname(dirname(volume)), options.dossierTemporaire);
    assert.equal((await stat(dirname(volume))).mode & 0o777, 0o700);
    await avecPortail(volume, env, connexionRestauree, async requete => {
      assert.equal((await requete('etat')).connecte, false);
      const connexion = (code2fa, statut) => requete('connexion', {
        method: 'POST', corps: { utilisateur, motDePasse, code2fa }, statut,
      });
      await connexion(undefined, 401);
      await connexion(codeTotpA(secret, connexionRestauree), 200);
      assert.equal((await requete('etat')).connecte, true);
      const restaure = await lirePortail(requete);
      assert.deepEqual(restaure.apps, attendu.apps, 'apps actives');
      assert.deepEqual(restaure.reglages, attendu.reglages, 'réglages');
      assert.deepEqual(restaure.coffre, attendu.coffre, 'coffre');
      assert.deepEqual(restaure.disposition, attendu.disposition, 'disposition');
    });
  });
  assert.deepEqual(await readdir(options.dossierTemporaire), []);
});
