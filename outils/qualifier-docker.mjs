import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { totpCode } from '../server/auth.js';

const env = process.env;
assert.equal(env.GITHUB_ACTIONS, 'true', 'recette réservée à GitHub Actions');
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted', 'machine GitHub obligatoire');
assert.equal(process.platform, 'linux');
const { ARCHITECTURE: architecture, DIGEST_CANDIDAT: digest, RUNNER_TEMP: temporaire } = env;
const architectureHote = { amd64: ['x64', 'x86_64'], arm64: ['arm64', 'aarch64'] }[architecture];
assert.ok(architectureHote);
assert.equal(process.arch, architectureHote[0]);
assert.equal(env.DOCKER_CONFIG, join(temporaire, 'docker-anonyme'));
assert.deepEqual(JSON.parse(readFileSync(join(env.DOCKER_CONFIG, 'config.json'), 'utf8')), { auths: {} });
assert.ok(!env.DOCKER_HOST && !env.DOCKER_CONTEXT && !env.GH_TOKEN && !env.GITHUB_TOKEN);

const lancer = (commande, args, options = {}) => execFileSync(commande, args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options,
}).trim();
const docker = (...args) => lancer('docker', args);
const git = (...args) => lancer('git', args);
const revision = git('rev-parse', 'HEAD');
const imageId = reference => docker('image', 'inspect', '--format', '{{.Id}}', reference);
const configImage = reference => JSON.parse(docker('image', 'inspect', reference))[0];
assert.equal(docker('context', 'show'), 'default');
assert.equal(docker('info', '--format', '{{.Architecture}}'), architectureHote[1]);
assert.equal(docker('volume', 'ls', '-q'), '', 'moteur sans volumes');
assert.equal(docker('ps', '-aq'), '', 'moteur sans conteneurs');
assert.doesNotMatch(docker('image', 'ls', '--format', '{{.Repository}}'), /iportail/i);
console.log(lancer('uname', ['-srmo']), docker('version', '--format', '{{.Server.Version}}'), docker('compose', 'version'), revision);

const dossier = mkdtempSync(join(temporaire, 'qualification-'));
const origineDepot = `ghcr.io/${env.GITHUB_REPOSITORY_OWNER.toLowerCase()}/iportail`;
const phrase = randomBytes(24).toString('hex');
const ancienneRevision = '4b06298029fec891dba667d17154f822bcd481d9';
const source = join(dossier, 'source-0235');
const ancienVolume = join(dossier, 'donnees-0235');
mkdirSync(source);
mkdirSync(ancienVolume, { mode: 0o700 });
const tar = join(dossier, 'source.tar');
git('archive', '-o', tar, ancienneRevision);
lancer('tar', ['-xf', tar, '-C', source]);
const charger = fichier => import(pathToFileURL(join(source, 'server/prive', fichier)));
const { creerCoffre } = await charger('coffre.js');
const { creerPortabiliteCoffre } = await charger('coffre-portable.js');
const ancien = creerCoffre({ dossier: ancienVolume, env: {} });
const entrees = ['RADARR_API_KEY', 'RADARR_URL'];
ancien.ecrireLot([[entrees[0], randomBytes(24).toString('hex')], [entrees[1], 'https://radarr.invalid']]);
const { archive } = await creerPortabiliteCoffre(ancien, {}, { dossier: ancienVolume }).exporter(phrase);
assert.equal(JSON.parse(archive).version, 1);

function instance(nom, hote, port) {
  const origine = `http://${hote}:${port}`;
  function requete(chemin, options = {}) {
    return fetch(origine + chemin, {
      ...options, redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: { ...options.headers, Connection: 'close' },
    });
  }
  async function post(chemin, data, session) {
    const reponse = await requete('/admin/api/' + chemin, {
      method: 'POST', headers: { Origin: origine, 'Content-Type': 'application/json', ...session },
      body: JSON.stringify(data),
    });
    assert.equal(reponse.status, 200, `${nom} · POST ${chemin}`);
    return { data: await reponse.json(), cookies: reponse.headers.getSetCookie() };
  }
  async function get(chemin, headers, statut = 200) {
    const reponse = await requete(chemin, { headers });
    assert.equal(reponse.status, statut, `${nom} · GET ${chemin}`);
    return reponse;
  }
  const id = () => docker('ps', '-q', '--filter', `label=com.docker.compose.project=${nom}`,
    '--filter', 'label=com.docker.compose.service=portail');
  const volume = () => JSON.parse(docker('inspect', id()))[0].Mounts.find(montage => montage.Destination === '/donnees');
  const exec = (...args) => docker('exec', '-u', '1000:1000', id(), ...args);
  const etat = async session => (await get('/admin/api/etat', session)).json();
  const prive = (session, statut) => get('/admin/api/prive/conteneurs', session, statut);
  const identifiants = { utilisateur: nom, motDePasse: randomBytes(24).toString('hex') };
  let secours;
  async function connecter() {
    const { data, cookies } = await post('connexion', { ...identifiants, code2fa: secours.shift() });
    const cookie = cookies.find(valeur => valeur.startsWith('nexus_session='));
    assert.ok(cookie?.includes('HttpOnly') && !/;\s*domain=/i.test(cookie), 'cookie de session limité à son hôte');
    const session = { Cookie: cookie.split(';', 1)[0], 'X-CSRF': data.csrf };
    assert.ok(session['X-CSRF']);
    assert.equal((await etat(session)).nomAdministrateur, identifiants.utilisateur);
    await prive(session);
    return session;
  }
  async function installer() {
    assert.deepEqual(await (await get('/health')).json(), { ok: true });
    await get('/admin/');
    assert.equal((await etat()).configure, false, nom);
    const code = exec('node', '--input-type=module', '-e', `
      import { readFileSync } from 'node:fs';
      import { cheminsDonnees } from './server/chemins-donnees.js';
      process.stdout.write(readFileSync(cheminsDonnees(process.env.DATA_DIR).codeInstallation, 'utf8'));
    `);
    const { data: { totp } } = await post('installer', {
      code, ...identifiants, confirmationMotDePasse: identifiants.motDePasse,
    });
    const codeTotp = totpCode(totp.secret, Math.floor(Date.now() / 30_000));
    const { data } = await post('installer/confirmer', { code, codeTotp });
    secours = data.secours;
    return connecter();
  }
  async function portable(action, session, donnees = {}) {
    return (await post('prive/coffre/' + action, {
      archive, phrase, motDePasse: identifiants.motDePasse, ...donnees,
    }, session)).data;
  }
  async function importer(session) {
    const plan = await portable('apercu', session);
    assert.deepEqual(plan.ajouts, entrees);
    await portable('importer', session, { empreinte: plan.empreinte, originesApprouvees: true });
    await verifierCoffre(session);
  }
  async function verifierCoffre(session) {
    assert.deepEqual((await portable('apercu', session)).identiques, entrees);
  }
  function verifierPort() {
    assert.equal(docker('port', id(), '8081/tcp'), '127.0.0.1:' + port);
  }
  return { id, volume, exec, prive, connecter, installer, importer, verifierCoffre, verifierPort };
}

function distribue(nom, sousDossier) {
  const cwd = join(temporaire, sousDossier);
  const compose = (...args) => lancer('docker', ['compose', ...args], { cwd, env: { ...env, COMPOSE_PROJECT_NAME: nom } });
  const configuration = JSON.parse(compose('config', '--format', 'json'));
  assert.deepEqual(Object.keys(configuration.services), ['portail']);
  const service = configuration.services.portail;
  assert.ok(service.build === undefined, 'Compose distribué sans construction');
  const reference = service.image;
  const [depot, empreinte] = reference.split('@');
  assert.equal(depot, origineDepot);
  assert.match(empreinte, /^sha256:[a-f0-9]{64}$/);
  assert.equal(reference, depot + '@' + empreinte);
  const portail = instance(nom, '127.0.0.1', 8081);
  function demarrer(args, surcharge) {
    const fichiers = surcharge ? ['-f', 'compose.yaml', '-f', surcharge] : [];
    compose(...fichiers, 'up', '-d', '--no-build', '--wait', '--wait-timeout', '90', ...args);
    console.log(compose(...fichiers, 'ps'));
  }
  function verifierImage() {
    const image = configImage(reference);
    assert.equal(image.Architecture, architecture);
    assert.equal(image.Os, 'linux');
    assert.equal(docker('inspect', '--format', '{{.Image}}', portail.id()), image.Id);
    console.log(`${nom} · ${reference} · ${image.Id} · ${image.Config.Labels['org.opencontainers.image.revision']}`);
  }
  return { ...portail, compose, cwd, reference, empreinte, demarrer, verifierImage };
}

const stable = distribue('iportail-stable', 'stable');
const candidat = digest ? distribue('iportail-candidat', 'candidat') : stable;
if (digest) {
  assert.equal(candidat.empreinte, digest);
  assert.notEqual(stable.empreinte, digest, 'la version précédente doit être distincte du candidat');
}
const dev = instance('iportail-developpement', 'localhost', 8082);
const lanceur = action => lancer('sh', ['outils/iportail-compose.sh', 'developpement', revision, action]);
const imageDev = 'iportail:developpement-' + revision;
async function verifierRecreation(portail, recreer) {
  const id = portail.id();
  const volume = portail.volume();
  recreer();
  assert.ok(portail.id() && portail.id() !== id);
  assert.deepEqual(portail.volume(), volume);
  return portail.connecter();
}

try {
  assert.equal(docker('image', 'ls', '-q', '--filter', `reference=${origineDepot}*`), '');
  candidat.demarrer(['--pull', 'always']);
  candidat.verifierImage();
  if (digest) assert.equal(configImage(candidat.reference).Config.Labels['org.opencontainers.image.revision'], revision);
  console.log(candidat.exec('node', 'outils/diagnostic-installation.mjs', 'unique'));
  let sessionCandidat = await candidat.installer();
  await candidat.importer(sessionCandidat);
  sessionCandidat = await verifierRecreation(candidat, () => candidat.demarrer(['--pull', 'never', '--force-recreate']));
  await candidat.verifierCoffre(sessionCandidat);
  const inventaire = await (await candidat.prive(sessionCandidat)).json();
  assert.equal(inventaire.demo, false);
  assert.ok(inventaire.elements.some(({ nom }) => nom === (digest ? 'iportail-candidat' : 'iportail-stable') + '-portail-1'));

  console.log(lanceur('up'));
  console.log(lanceur('diagnostic'));
  assert.equal(configImage(imageDev).Architecture, architecture);
  const sessionDev = await dev.installer();
  candidat.verifierPort();
  dev.verifierPort();
  assert.equal(candidat.volume().Type, 'volume');
  assert.equal(dev.volume().Type, 'volume');
  assert.notEqual(candidat.volume().Name, dev.volume().Name);
  await candidat.prive(sessionDev, 401);
  await dev.prive(sessionCandidat, 401);
  await dev.importer(sessionDev);
  const sessionDevRecree = await verifierRecreation(dev, () => {
    lanceur('down');
    lanceur('up');
  });
  await dev.verifierCoffre(sessionDevRecree);

  // En manuel, on met le stable publié à niveau vers la construction de développement, puis on revient au stable.
  // Avant publication, on part du même stable publié et on met à niveau vers le digest du brouillon.
  if (digest) {
    candidat.compose('down');
    stable.demarrer(['--pull', 'always']);
    stable.verifierImage();
    await stable.importer(await stable.installer());
  }
  const archives = join(dossier, 'archives');
  const cles = join(dossier, 'cles');
  mkdirSync(archives, { mode: 0o700 });
  mkdirSync(cles, { mode: 0o700 });
  const sauvegarde = join(archives, 'stable.ipbk');
  const cle = join(cles, 'sauvegarde.key');
  const restaure = join(dossier, 'volume-restaure');
  writeFileSync(cle, randomBytes(32), { mode: 0o600, flag: 'wx' });
  const volumeStable = stable.volume();
  const ancienneImage = imageId(stable.reference);
  const scriptSauvegarde = join(process.cwd(), 'outils/sauvegarde-volume.mjs');
  const sauvegarder = (action, volume) => lancer('sudo', ['env', `DATA_DIR=${volume}`, process.execPath,
    scriptSauvegarde, action, sauvegarde, cle, ancienneImage]);
  stable.compose('stop');
  sauvegarder('creer', volumeStable.Source);
  const maj = join(stable.cwd, 'mise-a-jour.yaml');
  const imageMaj = digest ? candidat.reference : imageDev;
  writeFileSync(maj, `services:\n  portail:\n    image: ${imageMaj}\n`);
  stable.demarrer(['--pull', 'never'], maj);
  assert.notEqual(imageId(imageMaj), ancienneImage);
  assert.equal(docker('inspect', '--format', '{{.Image}}', stable.id()), imageId(imageMaj));
  assert.deepEqual(stable.volume(), volumeStable);
  await stable.verifierCoffre(await stable.connecter());
  stable.compose('stop');

  sauvegarder('restaurer', restaure);
  lancer('sudo', ['chown', '-R', '1000:1000', restaure]);
  const retour = join(stable.cwd, 'retour.yaml');
  writeFileSync(retour, `services:\n  portail:\n    volumes:\n      - ${restaure}:/donnees\n`);
  stable.demarrer(['--pull', 'never'], retour);
  stable.verifierImage();
  assert.equal(stable.volume().Source, restaure);
  await stable.verifierCoffre(await stable.connecter());
  console.log('Installation anonyme, coffre v1, coexistence, recréation et retour vérifiés.');
} finally {
  // Le lanceur conserve volontairement les données au retrait du canal. Supprimer le seul volume de cette recette.
  lanceur('down');
  if (docker('volume', 'ls', '-q', '--filter', 'label=com.docker.compose.project=iportail-developpement')) {
    docker('volume', 'rm', 'iportail-developpement_donnees-portail');
  }
  if (digest) candidat.compose('down', '-v');
  stable.compose('down', '-v');
}
