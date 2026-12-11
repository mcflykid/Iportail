import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync,
  statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { creerAuth } from '../server/auth.js';
import { cheminsDonnees, emplacementVersionne } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { migrerVolume } from '../server/stockage/migration-volume.js';

const entree = fileURLToPath(new URL('../server/index.js', import.meta.url));
const demarrage = new URL('../server/application/demarrage-direct.js', import.meta.url).href;
const journal = new URL('../server/journal-technique.js', import.meta.url).href;
const migration = new URL('../server/stockage/migration-volume.js', import.meta.url).href;
const verrouillage = new URL('../server/stockage/verrou-volume.js', import.meta.url).href;
const droits = fichier => statSync(fichier).mode & 0o777;
const donnees = 'contenu fictif à préserver';

function installation(t) {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'portail-rangement-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const volume = join(parent, 'donnees');
  mkdirSync(volume, { mode: 0o700 });
  const mentions = join(volume, 'mentions-legales.json');
  copyFileSync(new URL('./exemples/volume-historique/mentions-legales.json', import.meta.url), mentions);
  const inconnu = join(volume, 'fichier-fictif.txt');
  writeFileSync(inconnu, donnees, { mode: 0o600 });
  return { parent, volume, mentions, inconnu, marqueur: join(volume, 'stockage.json'),
    env: { ROLE: 'unique', NODE_ENV: 'production', DATA_DIR: volume, IPORTAIL_LOG_FORMAT: 'json',
      HOTE_ADMIN: '127.0.0.1', PORT_ADMIN: '0', HOTE_PUBLIC: '127.0.0.1', PORT_PUBLIC: '0' } };
}

async function avecServeur(env, verifier) {
  // Le démarrage et le routeur sont réels. Seule l’écoute est simulée pour le bac à sable.
  const code = `
    import { creerApplication } from ${JSON.stringify(new URL('../server/index.js', import.meta.url).href)};
    import { demarrerDirectement } from ${JSON.stringify(demarrage)};
    import { creerJournalDemarrage } from ${JSON.stringify(journal)};
    process.stdin.resume();
    await demarrerDirectement(process.env, creerJournalDemarrage(process.env), options => {
      const app = creerApplication(options);
      for (const serveur of [app.publique, app.admin].filter(Boolean)) {
        serveur.listen = (_port, _hote, pret) => pret();
      }
      if (app.admin) process.on('message', () => {
        const session = app.auth.creerSession();
        const req = {
          method: 'GET', url: '/admin/api/prive/informations',
          headers: { host: 'localhost', cookie: app.auth.nomCookie + '=' + session.jeton },
          socket: { remoteAddress: '127.0.0.1' },
        };
        const res = {
          setHeader() {},
          writeHead(statut) { this.statut = statut; },
          end(corps) { process.send({ statut: this.statut, donnees: JSON.parse(corps) }); },
        };
        void app.admin.listeners('request')[0](req, res);
      });
      return app;
    });
  `;
  const processus = spawn(process.execPath, ['--input-type=module', '-e', code], { env, stdio: ['pipe', 'pipe', 'pipe', 'ipc'] });
  const arret = once(processus, 'close');
  let sortie = '';
  let erreur = '';
  processus.stderr.setEncoding('utf8').on('data', bloc => { erreur += bloc; });
  const disponibilite = new Promise(resolve => {
    processus.stdout.setEncoding('utf8').on('data', bloc => {
      sortie += bloc;
      if (/"id":"(?:admin|public)_disponible"/.test(sortie)) resolve();
    });
  });
  try {
    await Promise.race([disponibilite, arret]);
    assert.match(sortie, /"id":"(?:admin|public)_disponible"/, erreur);
    const informations = async () => {
      const reponse = once(processus, 'message');
      processus.send('informations');
      const [{ statut, donnees }] = await reponse;
      assert.equal(statut, 200);
      return donnees;
    };
    await verifier(sortie + erreur, informations);
  } finally {
    processus.kill();
    assert.deepEqual(await arret, [0, null], erreur);
  }
}

function executerMigration(volume, corps) {
  const code = `
    import { migrerVolumeAuDemarrage } from ${JSON.stringify(migration)};
    import { reserverVolume } from ${JSON.stringify(verrouillage)};
    const volume = process.argv[1];
    const verrou = reserverVolume(volume, true);
    try { ${corps} } finally { verrou.close(); }
  `;
  return ['--input-type=module', '-e', code, volume];
}

test('le démarrage publie une génération et conserve une sauvegarde privée restaurable, SQLite et coffre compris', { timeout: 15_000 }, async t => {
  const { parent, volume, mentions, inconnu, marqueur, env } = installation(t);
  const cle = join(parent, 'cle-fictive');
  writeFileSync(cle, randomBytes(32).toString('hex'), { mode: 0o600 });
  env.COFFRE_CLE_FICHIER = cle;
  const coffre = creerCoffre({ dossier: volume, env });
  coffre.ecrire('PLEX_TOKEN', 'jeton-fictif-pour-la-reprise');
  const ancienneBase = join(volume, 'supervision.sqlite');
  const base = new DatabaseSync(ancienneBase);
  base.exec("PRAGMA journal_mode=WAL; CREATE TABLE essai (valeur); INSERT INTO essai VALUES ('fictif')");
  // La disparition du processus laisse une base et son WAL. Le test garde le descripteur ouvert,
  // sans faire d’écriture ni prendre le verrou d’Iportail pendant la migration.
  t.after(() => base.close());
  const empreinteAvant = [mentions, inconnu, ancienneBase, ancienneBase + '-wal'].map(f => readFileSync(f));
  let selection;
  await avecServeur(env, async (traces, informations) => {
    assert.match(traces, /"id":"rangement_v1_actif"/);
    assert.ok(!traces.includes(cle) && !traces.includes(donnees));
    selection = readFileSync(marqueur, 'utf8');
    const { generation } = JSON.parse(selection);
    const sauvegarde = join(volume, '.migration', 'avant-v1-' + generation);
    const range = join(volume, 'v1', generation);
    assert.deepEqual([mentions, inconnu, ancienneBase, ancienneBase + '-wal'].map(f => readFileSync(f)), empreinteAvant);
    assert.deepEqual(readFileSync(join(sauvegarde, 'mentions-legales.json')), empreinteAvant[0]);
    assert.equal(readFileSync(join(range, '.inconnus', 'fichier-fictif.txt'), 'utf8'), donnees);
    for (const dossier of [volume, sauvegarde]) {
      assert.equal(creerCoffre({ dossier, env, lectureStricte: true }).lire('PLEX_TOKEN'), 'jeton-fictif-pour-la-reprise');
      const fichier = cheminsDonnees(dossier).supervision;
      const copie = new DatabaseSync(fichier, { readOnly: true });
      try { assert.equal(copie.prepare('SELECT valeur FROM essai').get().valeur, 'fictif'); }
      finally { copie.close(); }
      assert.equal(droits(fichier), 0o600);
    }
    assert.equal(droits(sauvegarde), 0o700);
    assert.equal(droits(marqueur), 0o600);
    assert.ok(!existsSync(join(range, 'secrets', 'coffre.cle')));
    assert.equal((await informations()).rangementVolume, 'v1');
  });
  await avecServeur(env, () => {
    assert.equal(readFileSync(marqueur, 'utf8'), selection);
    assert.equal(readdirSync(join(volume, 'v1')).length, 1);
    assert.equal(readdirSync(join(volume, '.migration')).filter(nom => nom.startsWith('avant-v1-')).length, 1);
  });
});

test('le rôle public ne migre pas et une migration refusée par un lien garde le volume historique', { timeout: 15_000 }, async t => {
  const { parent, volume, mentions, inconnu, env, marqueur } = installation(t);
  const conditions = JSON.parse(readFileSync(mentions, 'utf8')).conditions;
  const liste = readdirSync(volume);
  await avecServeur({ ...env, ROLE: 'public' }, traces => {
    assert.doesNotMatch(traces, /rangement_v1/);
    assert.deepEqual(readdirSync(volume), liste);
  });
  const cible = join(parent, 'cible-fictive');
  writeFileSync(cible, 'extérieur fictif');
  symlinkSync(cible, join(volume, 'lien-fictif'));
  await avecServeur(env, async (traces, informations) => {
    assert.match(traces, /"id":"rangement_v1_refuse"/);
    assert.ok(!traces.includes(cible) && !traces.includes('lien-fictif'));
    assert.equal(existsSync(marqueur), false);
    assert.equal(readFileSync(cible, 'utf8'), 'extérieur fictif');
    assert.equal(readFileSync(inconnu, 'utf8'), donnees);
    assert.deepEqual(JSON.parse(readFileSync(mentions, 'utf8')).conditions, conditions);
    assert.equal((await informations()).rangementVolume, 'repli');
  });
});

test('un arrêt brutal après copie libère le verrou et la relance publie le rangement', { timeout: 15_000 }, async t => {
  const { volume, env, marqueur, inconnu } = installation(t);
  const processus = spawn(process.execPath, executerMigration(volume, `
    await migrerVolumeAuDemarrage(volume, { avantPublication() {
      process.send('copie vérifiée');
      return new Promise(resolve => process.once('message', resolve));
    } });
  `), { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  t.after(() => processus.kill('SIGKILL'));
  const arret = once(processus, 'close');
  const [etat] = await Promise.race([once(processus, 'message'), arret]);
  assert.equal(etat, 'copie vérifiée');
  const concurrent = spawnSync(process.execPath, [entree], { env, encoding: 'utf8', timeout: 5_000 });
  assert.equal(concurrent.status, 1);
  assert.doesNotMatch(concurrent.stdout, /"id":"admin_disponible"/);
  assert.equal(existsSync(marqueur), false);
  assert.equal(readFileSync(inconnu, 'utf8'), donnees);
  const [generationInterrompue] = readdirSync(join(volume, 'v1'));
  const sauvegardeInterrompue = join(volume, '.migration', 'avant-v1-' + generationInterrompue);
  assert.equal(readFileSync(join(sauvegardeInterrompue, 'fichier-fictif.txt'), 'utf8'), donnees);
  processus.kill('SIGKILL');
  assert.deepEqual(await arret, [null, 'SIGKILL']);

  await avecServeur(env, () => {
    const { generation } = JSON.parse(readFileSync(marqueur, 'utf8'));
    assert.notEqual(generation, generationInterrompue);
    assert.equal(readFileSync(join(volume, 'v1', generation, '.inconnus', 'fichier-fictif.txt'), 'utf8'), donnees);
    assert.equal(readFileSync(inconnu, 'utf8'), donnees);
    assert.equal(readFileSync(join(sauvegardeInterrompue, 'fichier-fictif.txt'), 'utf8'), donnees);
  });
});

test('le manque de place est refusé avant la copie et laisse les fichiers historiques intacts', t => {
  const { volume, marqueur, mentions, inconnu } = installation(t);
  const avant = readFileSync(mentions);
  const resultat = spawnSync(process.execPath, executerMigration(volume, `
    try {
      await migrerVolumeAuDemarrage(volume, { statfs: async () => ({ bsize: 4096, bavail: 0 }) });
      process.exitCode = 2;
    } catch (e) { console.log(e.code); }
  `), { encoding: 'utf8', timeout: 5_000 });
  assert.equal(resultat.status, 0, resultat.stderr);
  assert.equal(resultat.stdout.trim(), 'ENOSPC');
  assert.equal(existsSync(marqueur), false);
  assert.deepEqual(readdirSync(join(volume, '.migration')).sort(), ['transition.sqlite', 'verrou.sqlite']);
  assert.deepEqual(readFileSync(mentions), avant);
  assert.equal(readFileSync(inconnu, 'utf8'), donnees);
});

test('les échecs de vérification et de publication ne changent aucun fichier historique', async t => {
  for (const [nom, contenu, erreur] of [
    ['supervision.sqlite', 'base fictive illisible', 'SQLITE'],
    ['coffre.json', 'coffre fictif illisible', 'COFFRE'],
    ['disposition.json', '{', 'Disposition source invalide.'],
    ['fichier-temoin.txt', 'témoin fictif', 'Publication fictive impossible.'],
  ]) {
    await t.test(nom, sousTest => {
      const { volume, marqueur, mentions, inconnu } = installation(sousTest);
      const fichier = join(volume, nom);
      writeFileSync(fichier, contenu, { mode: 0o600 });
      const fichiers = [mentions, inconnu, fichier];
      const avant = fichiers.map(f => readFileSync(f));
      const resultat = spawnSync(process.execPath, executerMigration(volume, `
        try {
          await migrerVolumeAuDemarrage(volume, { avantPublication() { throw new Error('Publication fictive impossible.'); } });
          process.exitCode = 2;
        } catch (e) { console.log(e.code ?? e.message); }
      `), { encoding: 'utf8', timeout: 5_000 });
      assert.equal(resultat.status, 0, resultat.stderr);
      assert.equal(resultat.stdout.trim(), erreur);
      assert.equal(existsSync(marqueur), false);
      assert.deepEqual(fichiers.map(f => readFileSync(f)), avant);
    });
  }
});

test('un lien dans la réservation du volume est refusé avant d’ouvrir SQLite', t => {
  const { parent, volume, marqueur } = installation(t);
  const autre = join(parent, 'hors-volume');
  mkdirSync(autre, { mode: 0o700 });
  symlinkSync(autre, join(volume, '.migration'));
  const resultat = spawnSync(process.execPath, executerMigration(volume, 'await migrerVolumeAuDemarrage(volume);'),
    { encoding: 'utf8', timeout: 5_000 });
  assert.equal(resultat.status, 1);
  assert.match(resultat.stderr, /Répertoire de verrouillage du volume invalide/);
  assert.deepEqual(readdirSync(autre), []);
  assert.equal(existsSync(marqueur), false);
});

test('le repli refuse un chemin de supervision non confiné avant d’ouvrir la base', t => {
  const { parent, volume, env, marqueur } = installation(t);
  const cible = join(parent, 'base-fictive.sqlite');
  const base = new DatabaseSync(cible);
  base.exec('CREATE TABLE temoin (valeur)');
  base.close();
  const avant = readFileSync(cible);
  symlinkSync(cible, join(volume, 'supervision.sqlite'));
  const code = `
    import { creerApplication } from ${JSON.stringify(new URL('../server/index.js', import.meta.url).href)};
    import { demarrerDirectement } from ${JSON.stringify(demarrage)};
    try {
      await demarrerDirectement(process.env, { phase() {}, evenement() {} }, options => {
        creerApplication({ ...options, journal() {} }).supervision.lireCentre();
        throw new Error('Démarrage inattendu.');
      });
    } catch (e) {
      console.log(e.code);
      process.exitCode = 1;
    }
  `;
  const resultat = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8', timeout: 5000 });
  assert.deepEqual(readFileSync(cible), avant);
  assert.equal(resultat.status, 1, resultat.stderr);
  assert.equal(resultat.stdout.trim(), 'CHEMIN');
  assert.equal(existsSync(marqueur), false);
});

test('la sauvegarde des sessions historiques préserve un fichier temporaire préexistant', t => {
  const { volume } = installation(t);
  const fichierSessions = join(volume, 'sessions.json');
  const ancienTemporaire = fichierSessions + '.tmp';
  writeFileSync(ancienTemporaire, donnees, { mode: 0o600 });
  const options = { dossierDonnees: volume, journal() {} };
  const auth = creerAuth(options);
  const { jeton, csrf } = auth.creerSession();

  assert.ok(existsSync(ancienTemporaire), 'le fichier préexistant doit rester en place');
  assert.equal(readFileSync(ancienTemporaire, 'utf8'), donnees);
  assert.equal(droits(fichierSessions), 0o600);
  const relance = creerAuth(options);
  assert.equal(relance.session({ headers: { cookie: relance.nomCookie + '=' + jeton } })?.csrf, csrf);
});

test('la commande documentée lit le code actif après migration d’une installation inachevée', { timeout: 15_000 }, async t => {
  const { volume, env } = installation(t);
  const auth = creerAuth({ dossierDonnees: volume, codeDansFichier: true, journal() {} });
  const fichierHistorique = join(volume, 'code-installation');
  const ancienCode = readFileSync(fichierHistorique, 'utf8').trim();
  const inscription = await auth.installer(ancienCode, 'mot-de-passe-fictif', 'compte-fictif');
  assert.equal(inscription.ok, true);
  assert.equal(auth.configure(), false);

  await avecServeur(env, traces => {
    assert.match(traces, /"id":"rangement_v1_actif"/);
    assert.doesNotMatch(traces, /"id":"installation_code"/);
    assert.equal(readFileSync(fichierHistorique, 'utf8').trim(), ancienCode);
    const actif = readFileSync(cheminsDonnees(volume).codeInstallation, 'utf8').trim();
    assert.match(actif, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const guide = readFileSync(new URL('../docs/installation.md', import.meta.url), 'utf8');
    const section = guide.split('### Créer le compte')[1]?.split('#### ')[0];
    const commande = /^docker compose exec -u 1000 portail (.+)$/m.exec(section ?? '')?.[1];
    assert.ok(commande, 'le guide doit fournir une commande qui lit le code actif');
    const resultat = spawnSync('/bin/sh', ['-c', commande], {
      cwd: new URL('../', import.meta.url), env: { ...process.env, DATA_DIR: volume }, encoding: 'utf8', timeout: 5_000,
    });
    assert.equal(resultat.status, 0, resultat.stderr || resultat.error?.message);
    assert.equal(resultat.stdout.trim(), actif);
  });
});

test('la reprise de la disposition au démarrage ne modifie que la génération automatique active', { timeout: 15_000 }, async t => {
  const { volume, env } = installation(t);
  const originale = join(volume, 'disposition.json');
  const nomRevision = 'disposition-000042.json';
  const revision = join(volume, 'sauvegardes', nomRevision);
  const contenu = readFileSync(new URL('../data/disposition.defaut.json', import.meta.url));
  mkdirSync(join(volume, 'sauvegardes'), { mode: 0o700 });
  for (const fichier of [originale, revision]) writeFileSync(fichier, contenu, { mode: 0o600 });
  for (let demarrage = 0; demarrage < 2; demarrage++) {
    await avecServeur(env, () => {
      assert.deepEqual(readFileSync(originale), contenu);
      assert.deepEqual(readFileSync(revision), contenu);
      const { disposition, sauvegardes } = cheminsDonnees(volume);
      assert.equal(JSON.parse(readFileSync(disposition)).dispositionCoffre, 2);
      assert.ok(existsSync(join(sauvegardes, nomRevision + '.enc')));
      assert.equal(existsSync(join(sauvegardes, nomRevision)), false);
    });
  }
});

test('la migration récupère la place des copies interrompues avant de réessayer', { timeout: 15_000 }, async t => {
  const { volume, marqueur, inconnu } = installation(t);
  const processus = spawn(process.execPath, executerMigration(volume, `
    await migrerVolumeAuDemarrage(volume, { avantPublication() {
      process.send('copie vérifiée');
      return new Promise(resolve => process.once('message', resolve));
    } });
  `), { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  t.after(() => processus.kill('SIGKILL'));
  const arret = once(processus, 'close');
  const [etat] = await Promise.race([once(processus, 'message'), arret]);
  assert.equal(etat, 'copie vérifiée');
  const [generation] = readdirSync(join(volume, 'v1'));
  const candidat = join(volume, 'v1', generation);
  const archive = join(volume, '.migration', 'avant-v1-' + generation);
  const garde = join(volume, '.migration', 'avant-v1-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  mkdirSync(garde, { mode: 0o700 });
  writeFileSync(join(garde, 'temoin'), donnees);
  processus.kill('SIGKILL');
  assert.deepEqual(await arret, [null, 'SIGKILL']);

  const resultat = spawnSync(process.execPath, executerMigration(volume, `
    const { existsSync } = await import('node:fs');
    await migrerVolumeAuDemarrage(volume, { statfs: async () => ({ bsize: 4096,
      bavail: [${JSON.stringify(candidat)}, ${JSON.stringify(archive)}].some(p => existsSync(p)) ? 0 : 1024,
    }) });
  `), { encoding: 'utf8', timeout: 5000 });
  assert.equal(resultat.status, 0, resultat.stderr);
  assert.ok(existsSync(marqueur));
  assert.equal(existsSync(candidat), false);
  assert.equal(existsSync(archive), false);
  assert.equal(readFileSync(join(garde, 'temoin'), 'utf8'), donnees);
  assert.equal(readFileSync(inconnu, 'utf8'), donnees);
});

test('le nettoyage ne récupère que les préparations attestées et ignore un plan illisible', t => {
  const { volume, marqueur } = installation(t);
  const espace = join(volume, '.migration');
  const preparer = corps => {
    const avant = existsSync(espace) ? readdirSync(espace) : [];
    const resultat = spawnSync(process.execPath, executerMigration(volume, corps), { encoding: 'utf8', timeout: 5000 });
    assert.equal(resultat.status, 0, resultat.stderr);
    const nouveaux = readdirSync(espace).filter(nom => nom.startsWith('preparation-auto-') && !avant.includes(nom));
    assert.equal(nouveaux.length, 1);
    return join(espace, nouveaux[0]);
  };
  const interruption = 'await migrerVolumeAuDemarrage(volume, { avantPublication() { process.exit(0); } });';
  const invalide = preparer(interruption);
  const plan = join(invalide, 'publication.json');
  writeFileSync(plan, '{');
  const valide = preparer(interruption);
  const avantCopie = preparer('await migrerVolumeAuDemarrage(volume, { statfs() { process.exit(0); } });');
  const etranger = join(espace, 'preparation-auto-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  mkdirSync(etranger, { mode: 0o700 });
  const temoin = join(etranger, 'temoin');
  writeFileSync(temoin, donnees, { mode: 0o600 });

  const resultat = spawnSync(process.execPath, executerMigration(volume, `
    const { existsSync } = await import('node:fs');
    await migrerVolumeAuDemarrage(volume, { statfs: async () => ({ bsize: 4096,
      bavail: ${JSON.stringify([valide, avantCopie])}.some(p => existsSync(p)) ? 0 : 1024,
    }) });
  `), { encoding: 'utf8', timeout: 5000 });
  assert.equal(resultat.status, 0, resultat.stderr);
  assert.ok(existsSync(marqueur));
  assert.equal(existsSync(valide), false);
  assert.equal(existsSync(avantCopie), false);
  assert.equal(readFileSync(temoin, 'utf8'), donnees);
  assert.equal(readFileSync(plan, 'utf8'), '{');
});

test('le repli chiffre la disposition et les révisions d’une génération hors ligne abandonnée', { timeout: 15_000 }, async t => {
  const { parent, volume, marqueur, env } = installation(t);
  const { disposition, sauvegardes } = cheminsDonnees(volume);
  const nomRevision = 'disposition-000042.json';
  const revision = join(sauvegardes, nomRevision);
  const contenu = readFileSync(new URL('../data/disposition.defaut.json', import.meta.url));
  mkdirSync(sauvegardes, { mode: 0o700 });
  for (const fichier of [disposition, revision]) writeFileSync(fichier, contenu, { mode: 0o600 });
  const depot = join(parent, 'archives');
  mkdirSync(depot, { mode: 0o700 });
  const cle = join(parent, 'cle-archive');
  writeFileSync(cle, randomBytes(32), { mode: 0o600 });
  await assert.rejects(migrerVolume({ volume, cle, archive: join(depot, 'essai.ipbk'), image: 'sha256:' + 'a'.repeat(64),
    avantPublication() { throw new Error('Interruption fictive.'); } }), /Interruption fictive/);
  const versions = join(volume, 'v1');
  const [horsLigne] = readdirSync(versions);
  const resultat = spawnSync(process.execPath, executerMigration(volume,
    'await migrerVolumeAuDemarrage(volume, { avantPublication() { process.exit(0); } });'),
  { encoding: 'utf8', timeout: 5000 });
  assert.equal(resultat.status, 0, resultat.stderr);
  const automatique = readdirSync(versions).find(nom => nom !== horsLigne);
  const fichiers = generation => [join(versions, generation, emplacementVersionne('disposition.json')),
    join(versions, generation, emplacementVersionne('sauvegardes'), nomRevision)];
  rmSync(disposition);
  rmSync(revision);
  symlinkSync(join(volume, 'fichier-fictif.txt'), join(volume, 'lien-fictif'));

  await avecServeur(env, traces => {
    assert.match(traces, /"id":"rangement_v1_refuse"/);
    assert.equal(existsSync(marqueur), false);
    for (const fichier of fichiers(horsLigne)) assert.equal(existsSync(fichier), false);
    for (const fichier of fichiers(automatique)) assert.deepEqual(readFileSync(fichier), contenu);
    const coffre = creerCoffre({ dossier: volume, env, lectureStricte: true });
    for (const nom of [`disposition-v1-${horsLigne}.json`, `disposition-v1-${horsLigne}-000042.json`]) {
      assert.deepEqual(coffre.historiqueDisposition.dechiffrer(nom, readFileSync(join(sauvegardes, nom + '.enc'))), contenu);
    }
  });
});

test('l’inventaire refuse un point de montage Linux même sur le périphérique du volume', t => {
  const { volume, marqueur } = installation(t);
  const montage = join(volume, 'dossier fictif');
  mkdirSync(montage, { mode: 0o700 });
  writeFileSync(join(montage, 'temoin'), donnees);
  assert.equal(statSync(montage).dev, statSync(volume).dev);
  const ligne = '2 1 0:1 /origine ' + montage.replaceAll(' ', '\\040') + ' rw - ext4 fictif rw\n';
  const resultat = spawnSync(process.execPath, executerMigration(volume, `
    const { default: fs } = await import('node:fs');
    const { syncBuiltinESMExports } = await import('node:module');
    const lire = fs.readFileSync;
    Object.defineProperty(process, 'platform', { value: 'linux' });
    fs.readFileSync = (fichier, ...options) => fichier === '/proc/self/mountinfo'
      ? ${JSON.stringify(ligne)} : lire(fichier, ...options);
    syncBuiltinESMExports();
    try { await migrerVolumeAuDemarrage(volume); } catch (e) { console.log(e.code); }
  `), { encoding: 'utf8', timeout: 5000 });
  assert.equal(resultat.status, 0, resultat.stderr);
  assert.equal(resultat.stdout.trim(), 'CHEMIN');
  assert.equal(existsSync(marqueur), false);
});

test('le démarrage en mode historique permet l’import partagé et bloque toujours une migration concurrente', { timeout: 15_000 }, async t => {
  const { parent, volume, env, mentions, inconnu, marqueur } = installation(t);
  rmSync(mentions);
  rmSync(inconnu);
  const fichier = join(parent, 'flux-fictif.yaml');
  writeFileSync(fichier, 'streams:\n  entree: rtsp://192.168.42.2/flux-fictif\n', { mode: 0o600 });
  const importer = fileURLToPath(new URL('../outils/importer-flux-go2rtc.mjs', import.meta.url));
  await avecServeur(env, () => {
    const importation = spawnSync(process.execPath, [importer, fichier], { env, encoding: 'utf8', timeout: 5000 });
    assert.equal(importation.status, 0, importation.stderr);
    assert.match(importation.stdout, /1 flux importé/);
    const concurrent = spawnSync(process.execPath, executerMigration(volume, 'await migrerVolumeAuDemarrage(volume);'),
      { encoding: 'utf8', timeout: 5000 });
    assert.equal(concurrent.status, 1);
    assert.match(concurrent.stderr, /Volume utilisé par un autre processus/);
    assert.equal(existsSync(marqueur), false);
  });
});
