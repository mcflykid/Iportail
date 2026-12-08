import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { creerAuth, totpCode } from '../server/auth.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { cheminsDonnees } from '../server/chemins-donnees.js';

const entree = fileURLToPath(new URL('../server/index.js', import.meta.url));
const environnement = data => ({
  ROLE: 'unique', NODE_ENV: 'production', DEV: '1', DATA_DIR: data, IPORTAIL_LOG_FORMAT: 'json',
  // Comme l'image (Dockerfile) : sous Node 22, l'avertissement SQLite sortirait du format JSON.
  NODE_OPTIONS: '--disable-warning=ExperimentalWarning',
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
  const evenements = sortie.trim().split('\n').map(ligne => JSON.parse(ligne));
  // Les messages libres (journal_*) peuvent s'intercaler pendant l'arrêt ; l'ordre des étapes catalogués reste fixe.
  assert.deepEqual(evenements.filter(({ id }) => !id.startsWith('journal_')).slice(-2).map(({ id }) => id), ['arret_demande', 'arret_termine']);
  return sortie;
}

test('le lancement direct annonce le volume et le coffre, du premier démarrage au redémarrage', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const env = environnement(dossier);
  const verifier = sortie => {
    const evenements = sortie.trim().split('\n').filter(ligne => ligne.startsWith('{')).map(ligne => JSON.parse(ligne));
    const premier = evenements[0];
    assert.match(premier.date, /^\d{4}-\d{2}-\d{2}T[^ ]+Z$/);
    assert.equal(premier.role, 'unique');
    assert.match(premier.version, /^\d+\.\d+\.\d+/);
    const attendus = ['demarrage', 'volume_verification', 'migration_verification', 'migration_terminee',
      'volume_verrouille', 'coffre_disponible'];
    assert.deepEqual(evenements.slice(0, attendus.length).map(({ id }) => id), attendus);
    assert.ok(!sortie.includes(dossier));
    assert.doesNotMatch(sortie, /fixture-/);
  };
  const fichierCode = join(dossier, 'code-installation');
  const neuf = await demarrer({ ...env, IPORTAIL_LOG_DETAIL: 'true' }, async traces => {
    const code = (await readFile(fichierCode, 'utf8')).trim();
    // #646 : même code dans le fichier protégé et dans un seul événement installation_code du journal.
    const annonces = traces.split('\n').filter(ligne => ligne.includes(code));
    assert.ok(code && annonces.length === 1 && annonces[0].includes('"id":"installation_code"'), traces);
    verifier(traces);
  });
  assert.doesNotMatch(neuf, /"niveau":"DETAIL"/);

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
    assert.ok(!traces.includes(code) && !traces.includes('installation_code'), 'aucun code après la création du compte');
    return assert.rejects(readFile(fichierCode), { code: 'ENOENT' });
  });
  assert.match(reprise, /"id":"administrateur_configure"/);
});

test('un volume ou un coffre en panne produit une cause exploitable sur stderr', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const cheminPrive = join(dossier, 'fixture-chemin-prive');
  await writeFile(cheminPrive, 'fixture-secret-fichier');
  await writeFile(join(dossier, 'coffre.json'), 'fixture-coffre-confidentiel', { mode: 0o600 });
  for (const [data, cause] of [[cheminPrive, /"id":"volume_inaccessible"/],
    [dossier, /"id":"coffre_indisponible"/]]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [entree], {
      env: environnement(data), encoding: 'utf8', timeout: 10_000,
    });
    assert.equal(status, 1);
    assert.match(stderr, cause);
    assert.doesNotMatch(stdout + stderr, /fixture-|Portail \+ administration|Error: /);
  }
});

test('un port administrateur hors plage empêche tout démarrage en rôle tout', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const resultat = spawnSync(process.execPath, [entree], {
    env: { ...environnement(dossier), ROLE: 'tout', PORT_PUBLIC: '0', PORT_ADMIN: '65536' },
    encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(resultat.error);
  assert.equal(resultat.status, 1);
  assert.match(resultat.stderr, /"id":"ecoute_indisponible"/);
  assert.doesNotMatch(resultat.stdout, /Portail public disponible/);
});

test('la reprise sans définition de connecteur valide signale le résultat réel', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const { catalogueSources } = cheminsDonnees(dossier);
  await mkdir(catalogueSources, { mode: 0o700 });
  const invalide = join(catalogueSources, 'fixture-connecteur.json');
  await writeFile(invalide, 'fixture-contenu-prive', { mode: 0o600 });
  const sortie = await demarrer({ ...environnement(dossier), IPORTAIL_LOG_DETAIL: '1' });
  assert.match(sortie, /Aucune définition locale admissible à reprendre/);
  assert.doesNotMatch(sortie, /définitions de connecteurs vérifiée|fixture-/);
  assert.equal(await readFile(invalide, 'utf8'), 'fixture-contenu-prive');
});

test('la réassociation Anycubic locale ne journalise pas une reprise dans le coffre', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const { atelierCompte } = cheminsDonnees(dossier);
  const compte = '{"email":"fixture@example.test","password":"fixture-compte-local"}';
  await mkdir(dirname(atelierCompte), { recursive: true, mode: 0o700 });
  await writeFile(atelierCompte, compte, { mode: 0o600 });
  await writeFile(join(dirname(atelierCompte), 'compte-dissociation'), 'associe-fichier', { mode: 0o600 });
  const sortie = await demarrer({ ...environnement(dossier), IPORTAIL_LOG_DETAIL: '1' });
  assert.match(sortie, /Reprise du compte Anycubic ignorée/);
  assert.doesNotMatch(sortie, /Reprise du compte Anycubic vérifiée|fixture-compte-local/);
  assert.equal(await readFile(atelierCompte, 'utf8'), compte);
});

test('un relais HTTPS incompatible est refusé avec les réglages à contrôler', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  for (const detail of ['0', '1']) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [entree], {
      env: { ...environnement(dossier), IPORTAIL_LOG_DETAIL: detail, ADMIN_PROXY_AUTORISES: '127.0.0.1',
        HOTES_ADMIN: 'fixture-hote-prive.example.test', COOKIE_SECURE: '0' },
      encoding: 'utf8', timeout: 5000,
    });
    assert.equal(status, 1);
    const erreur = stderr.trim().split('\n').filter(ligne => ligne.startsWith('{')).map(ligne => JSON.parse(ligne)).at(-1);
    assert.equal(erreur.id, 'proxy_configuration_refusee');
    assert.equal(erreur.niveau, 'ERREUR');
    assert.match(erreur.message, /COOKIE_SECURE=1/);
    assert.doesNotMatch(stdout + stderr, /fixture-|admin_disponible/);
  }
});

test('une reprise de compte bloquée conseille de vérifier le volume et le coffre', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await writeFile(cheminsDonnees(dossier).auth, 'fixture-compte-invalide', { mode: 0o600 });
  const { status, stdout, stderr } = spawnSync(process.execPath, [entree], {
    env: { ...environnement(dossier), IPORTAIL_LOG_DETAIL: '1' }, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(status, 1);
  assert.match(stdout, /"id":"migration_verification"[^\n]*\n[^\n]*"id":"migration_application"/);
  assert.match(stderr, /"id":"migration_bloquee".*Vérifiez le volume et le coffre/);
  assert.doesNotMatch(stdout + stderr, /fixture-|admin_disponible/);
});

test('une reprise facultative refusée conserve son fichier et laisse l’administration disponible', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const { fichiersReglages } = cheminsDonnees(dossier);
  await mkdir(dirname(fichiersReglages), { recursive: true, mode: 0o700 });
  await writeFile(fichiersReglages, 'fixture-reglages-invalides', { mode: 0o600 });
  await demarrer(environnement(dossier), traces => {
    assert.match(traces, /"niveau":"AVERTISSEMENT","id":"migration_degradee"/);
    assert.doesNotMatch(traces, /fixture-|migration_terminee/);
  });
  assert.equal(await readFile(fichiersReglages, 'utf8'), 'fixture-reglages-invalides');
});

test('les messages d’Iportail rejoignent le journal du conteneur sans aucune valeur sentinelle, en normal comme en détaillé', async t => {
  const sentinelles = {
    SYNOLOGY_PASSWORD: 'sentinelle-mdp-fictif', SYNOLOGY_USERNAME: 'sentinelle-compte-fictif',
    SYNOLOGY_URL: 'https://nas-sentinelle.example:5001', DISCORD_WEBHOOK: 'https://discord.example/api/webhooks/sentinelle-crochet',
    COFFRE_CLE: 'sentinelle-cle-coffre-fictive-0123456789',
  };
  for (const detail of ['0', '1']) {
    const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
    t.after(() => rm(dossier, { recursive: true, force: true }));
    let traces = '';
    const sortie = await demarrer({ ...environnement(dossier), ...sentinelles, IPORTAIL_LOG_DETAIL: detail }, texte => { traces = texte; });
    const code = (await readFile(join(dossier, 'code-installation'), 'utf8')).trim();
    assert.doesNotMatch(traces, /sentinelle/);
    const annonces = traces.split('\n').filter(ligne => ligne.includes(code));
    assert.ok(annonces.length === 1 && annonces[0].includes('"id":"installation_code"'), 'le code n’apparaît que dans son événement');
    assert.ok(!traces.includes(dossier));
    const messages = sortie.trim().split('\n').map(ligne => JSON.parse(ligne)).filter(e => e.id.startsWith('journal_'));
    assert.ok(sortie.includes('"id":"installation_attendue"'));
    for (const e of messages) assert.equal(e.phase, 'application');
  }
});

test('une erreur non rattrapée devient un événement structuré et expurgé, puis le processus s’arrête', async t => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-journal-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  // Préchargement fictif : une erreur imbriquée portant des valeurs sentinelles est levée hors de toute promesse.
  const panne = join(dossier, 'panne-fictive.mjs');
  await writeFile(panne, 'setTimeout(() => { throw Object.assign(new Error("vers https://nas-sentinelle.example sentinelle-mdp-fictif"),'
    + ' { code: "EFICTIF", cause: new Error("jeton sentinelle-jeton-fictif") }); }, 800);\n');
  for (const detail of ['0', '1']) {
    const enfant = spawn(process.execPath, ['--import', panne, entree], {
      // Les valeurs sentinelles sont des secrets de l'environnement : le filtre les connaît et les masque.
      env: { ...environnement(dossier), SYNOLOGY_PASSWORD: 'sentinelle-mdp-fictif', PLEX_TOKEN: 'sentinelle-jeton-fictif',
        IPORTAIL_LOG_DETAIL: detail }, stdio: ['ignore', 'pipe', 'pipe'] });
    let sortie = '', erreur = '';
    enfant.stdout.setEncoding('utf8').on('data', bloc => { sortie += bloc; });
    enfant.stderr.setEncoding('utf8').on('data', bloc => { erreur += bloc; });
    const [statut] = await once(enfant, 'close');
    assert.equal(statut, 1);
    assert.doesNotMatch(sortie + erreur, /sentinelle/);
    const lignes = erreur.trim().split('\n');
    const evenement = JSON.parse(lignes.at(-1));
    assert.equal(evenement.id, 'erreur_inattendue');
    assert.equal(evenement.niveau, 'ERREUR');
    assert.deepEqual(evenement.details.codes, ['EFICTIF']);
    assert.deepEqual(evenement.details.messages, detail === '1' ? ['vers [lien] [masqué]', 'jeton [masqué]'] : undefined);
    assert.deepEqual(evenement.details.pile ?? [], detail === '1' ? ['panne-fictive.mjs:1'] : []);
    assert.ok(lignes.every(ligne => ligne.startsWith('{')), 'aucune pile brute sur stderr');
  }
  // Format texte par défaut, coloré : la même erreur tient sur une ligne, sans pile brute ni valeur sentinelle.
  const { IPORTAIL_LOG_FORMAT, ...envTexte } = environnement(dossier);
  const texte = spawnSync(process.execPath, ['--import', panne, entree], { encoding: 'utf8', timeout: 10_000,
    env: { ...envTexte, SYNOLOGY_PASSWORD: 'sentinelle-mdp-fictif', PLEX_TOKEN: 'sentinelle-jeton-fictif', IPORTAIL_LOG_DETAIL: '1' } });
  assert.equal(texte.status, 1);
  assert.doesNotMatch(texte.stdout + texte.stderr, /sentinelle|    at |Error: /);
  const lignesTexte = texte.stderr.trim().split('\n');
  assert.ok(lignesTexte.every(ligne => /^\u001b\[90m\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\u001b\[0m /.test(ligne)), 'aucune pile brute sur stderr');
  assert.match(lignesTexte.at(-1).replace(/\u001b\[[\d;]*m/g, ''), /ERREUR.*codes=EFICTIF .*pile=panne-fictive\.mjs:1 .*id=erreur_inattendue$/);
});
