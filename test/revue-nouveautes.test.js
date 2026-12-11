import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { readFile, mkdtemp, rm, mkdir, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { creerApplication } from './serveur-fixture.mjs';
import { projectionPublique, valider } from '../server/disposition.js';

const lire = (nom) => readFile(new URL('../' + nom, import.meta.url), 'utf8');
const routes = ['actualites', 'activite-tableaux', 'journal-activite', 'avatar/' + 'a'.repeat(24)];
async function ecouter(s) {
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  return 'http://127.0.0.1:' + s.address().port;
}
const fermer = (s) => new Promise((resolve) => { s.close(resolve); s.closeAllConnections(); });

test('les nouveaux lecteurs et la supervision exigent une session et sortent de l’écoute publique', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'revue-nouveautes-'));
  const app = creerApplication({ dossierDonnees, env: { ROLE: 'tout' }, journal() {} });
  t.after(async () => {
    await Promise.all([fermer(app.admin), fermer(app.publique)]);
    await app.supervision.arreter();
    await rm(dossierDonnees, { recursive: true, force: true });
  });
  const [admin, publicUrl] = await Promise.all([ecouter(app.admin), ecouter(app.publique)]);
  for (const nom of [...routes, 'supervision/cpu']) {
    const chemin = '/admin/api/prive/' + nom;
    assert.equal((await fetch(admin + chemin)).status, 401, nom);
    assert.equal((await fetch(publicUrl + chemin)).status, 404, nom);
  }
  assert.equal((await fetch(publicUrl + '/admin/app/atelier.html')).status, 404);
});

test('les routes privées servent les formats convenus et masquent les erreurs des sources', async (t) => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'revue-nouveautes-local-'));
  const app = creerApplication({ dossierDonnees, env: { DEV: '1', AUTH_DESACTIVEE: '1' }, journal() {},
    sourcesPrivees: {
      async lire() { throw new Error('diagnostic-local-fictif'); },
      async imageAvatar() { return { type: 'image/png', octets: Buffer.from('89504e470d0a1a0a', 'hex') }; },
    },
  });
  const adresse = await ecouter(app.admin);
  t.after(async () => { await fermer(app.admin); await app.supervision.arreter(); await rm(dossierDonnees, { recursive: true, force: true }); });
  const avant = adresse + '/admin/api/prive/';
  const erreur = await fetch(avant + 'actualites');
  assert.equal(erreur.status, 503);
  assert.doesNotMatch(await erreur.text(), /diagnostic-local-fictif/);
  for (const chemin of ['activite-tableaux', 'journal-activite']) {
    const reponse = await fetch(avant + chemin);
    assert.equal(reponse.status, 200);
    assert.equal(reponse.headers.get('cache-control'), 'no-store');
    await reponse.json();
  }
  const avatar = await fetch(avant + routes[3], { method: 'HEAD' });
  assert.equal(avatar.status, 200);
  assert.equal(avatar.headers.get('content-type'), 'image/png');
  assert.equal(avatar.headers.get('x-content-type-options'), 'nosniff');
  assert.match(avatar.headers.get('cache-control'), /private.*no-store/);
  assert.equal(await avatar.text(), '');
  assert.equal((await fetch(avant + 'avatar/inconnu')).status, 404);
});

test('la migration conserve uniquement les champs prévus et la projection masque l’appareil', async () => {
  const d = JSON.parse(await lire('test/exemples/catalogue.json'));
  const page = d.pages.find((p) => p.prive && p.elements.some((e) => d.widgets[e.id]?.type === 'prive-appareil'));
  assert.ok(page, 'Il faut un appareil dans la disposition de démo');
  const item = page.elements.find((e) => d.widgets[e.id]?.type === 'prive-appareil');
  d.widgets[item.id] = { type: 'prive-conteneur', label: 'Appareil de test',
    config: { service: 'xbox', conteneur: 'ancien-nom', note: 'champ-fictif' } };
  const resultat = valider(d, { lectureHistorique: true });
  assert.equal(resultat.ok, true, resultat.erreurs?.join(', '));
  const w = resultat.disposition.widgets[item.id];
  assert.equal(w.type, 'prive-appareil');
  assert.deepEqual(w.config, { appareil: 'xbox' });
  assert.equal(Object.hasOwn(projectionPublique(resultat.disposition).widgets, item.id), false);
  page.elements.push({ ...item });
  const chevauchement = valider(d, { lectureHistorique: true });
  assert.equal(chevauchement.ok, false);
  assert.ok(chevauchement.erreurs.some((e) => e.includes('chevauche')));
});

test('garanties observées dans le Dockerfile et les workflows', async () => {
  const docker = await lire('Dockerfile');
  const ignore = await lire('.dockerignore');
  assert.match(docker, /^USER 1000:1000$/m);
  assert.match(ignore, /^(?:data\/runtime)$/m);
  assert.doesNotMatch(docker, /^COPY\s+\.\s/m);
  const ci = await lire('outils/ci/tests.yml');
  assert.match(ci, /^permissions:\n  contents: read$/m);
  assert.doesNotMatch(ci, /pull_request_target\s*:/);
  const release = await lire('.github/workflows/release.yml');
  assert.doesNotMatch(release, /^\s*run:\s*.*\$\{\{\s*github\.(?:ref|head_ref|event)/m);
});

test('le contexte Docker autorise les sources des COPY locaux', async () => {
  const docker = await lire('Dockerfile');
  const ignore = (await lire('.dockerignore')).split('\n').map(ligne => ligne.trim().replace(/\/$/, ''));
  const sources = [...docker.matchAll(/^COPY (?!\-\-from=)(.+) \S+$/gm)]
    .flatMap(([, argumentsSources]) => argumentsSources.trim().split(/\s+/));
  assert.ok(sources.length > 0);
  const exclues = sources.filter(source => !ignore.includes('!' + source));
  assert.deepEqual(exclues, [], 'Sources sans exception explicite dans .dockerignore');
});

async function essaiHttp(t, env, avecSession = true) {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'portail-securite-'));
  const app = creerApplication({ dossierDonnees, env, journal() {} });
  const serveur = app.admin ?? app.publique;
  const adresse = await ecouter(serveur);
  t.after(async () => { await fermer(serveur); await app.supervision?.arreter(); await rm(dossierDonnees, { recursive: true, force: true }); });
  const cookie = avecSession ? app.auth.nomCookie + '=' + app.auth.creerSession().jeton : undefined;
  return (chemin, headers = {}) => fetch(adresse + chemin, { headers: { ...(cookie ? { cookie } : {}), ...headers } });
}

test('T66-1 : la démo de supervision exige une session et un essai direct local', async (t) => {
  const chemin = '/admin/api/prive/supervision/cpu';
  const local = await essaiHttp(t, { DEV: '1', ROLE: 'prive' });
  assert.equal((await local(chemin)).status, 200);
  const anonyme = await essaiHttp(t, { DEV: '1' }, false);
  assert.equal((await anonyme(chemin)).status, 401);
  for (const env of [{}, { DEV: '1', ROLE: 'unique' }, { DEV: '1', NODE_ENV: 'production' },
    { DEV: '1', COOKIE_SECURE: '1' }, { DEV: '1', TRUST_PROXY: '1' }]) {
    const appeler = await essaiHttp(t, env);
    const r = await appeler(chemin);
    assert.equal(r.status, 503, JSON.stringify(env));
    assert.deepEqual(await r.json(), { erreur: 'Indisponible' });
  }
  assert.equal((await local(chemin, { 'x-forwarded-proto': 'https' })).status, 503);
});

test('les lectures privées des widgets renvoient le nom d’hôte configuré et validé', async (t) => {
  const lire = await essaiHttp(t, { DEV: '1', ROLE: 'prive', SERVEUR_NOM: 'Orion' });
  for (const chemin of ['/admin/api/prive/supervision/cpu', '/admin/api/prive/conteneurs-resume']) {
    const reponse = await lire(chemin);
    assert.equal(reponse.status, 200);
    assert.equal((await reponse.json()).nomServeur, 'Orion', chemin);
  }
  const invalide = await essaiHttp(t, { DEV: '1', ROLE: 'prive', SERVEUR_NOM: 'http://example.test' });
  for (const chemin of ['/admin/api/prive/supervision/cpu', '/admin/api/prive/conteneurs-resume']) {
    const reponse = await invalide(chemin);
    assert.equal(reponse.status, 200);
    assert.equal(Object.hasOwn(await reponse.json(), 'nomServeur'), false, chemin);
  }
});

test('les formats des appareils sont validés après migration et en pile', async () => {
  const defaut = JSON.parse(await lire('test/exemples/catalogue.json'));
  for (const ancien of [false, true]) {
    for (const pile of [false, true]) {
      for (const [w, h, accepte] of [[2, 2, true], [4, 2, true], [4, 4, true], [2, 3, false]]) {
        const d = structuredClone(defaut);
        d.widgets['test-appareil'] = ancien
          ? { type: 'prive-conteneur', label: 'Console', config: { service: 'xbox', conteneur: 'xbox' } }
          : { type: 'prive-appareil', label: 'Console', config: { appareil: 'xbox' } };
        d.piles = { 'test-pile': { widgets: ['test-appareil', Object.keys(d.widgets).find((id) => d.widgets[id].type === 'horloge')] } };
        d.pages.push({ id: 'test-page', prive: true,
          elements: [{ id: pile ? 'test-pile' : 'test-appareil', type: pile ? 'pile' : 'widget', col: 0, lig: 0, w, h }] });
        for (const lectureHistorique of [false, true]) {
          const resultat = valider(d, { lectureHistorique });
          assert.equal(resultat.ok, accepte, resultat.erreurs?.join(', ') ?? 'format accepté à tort');
          if (!accepte) assert.ok(resultat.erreurs.some((e) => e.includes('taille de widget privé')));
        }
      }
    }
  }
});

test('T66-3 : l’atelier et ses ressources sont réservés à une session d’essai locale', async (t) => {
  const local = await essaiHttp(t, { DEV: '1' });
  const anonyme = await essaiHttp(t, { DEV: '1' }, false);
  const production = await essaiHttp(t, { DEV: '1', TRUST_PROXY: '1' });
  const publicUrl = await essaiHttp(t, { DEV: '1', ROLE: 'public' }, false);
  for (const nom of ['atelier.html', 'atelier.js', 'atelier.css', '/%61telier.html']) {
    const chemin = '/admin/app/' + nom;
    const r = await local(chemin);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal((await anonyme(chemin)).status, 401);
    assert.equal((await production(chemin)).status, 404);
    assert.equal((await local(chemin, { 'cf-ray': 'exemple' })).status, 404);
    assert.equal((await publicUrl(chemin)).status, 404);
  }
  assert.equal((await production('/admin/')).status, 200);
});

test('T66-4 : la CI sépare les droits, vérifie la référence et les workflows utilisent des actions figées', async (t) => {
  for (const fichier of ['outils/ci/tests.yml', '.github/workflows/release.yml', '.github/workflows/qualification.yml', '.github/workflows/developpement.yml']) {
    const code = await lire(fichier);
    const refs = [...code.matchAll(/\buses:\s+[^\s@]+@([^\s#]+)/g)].map((m) => m[1]);
    assert.ok(refs.length && refs.every((r) => /^[a-f0-9]{40}$/.test(r)), fichier);
    assert.equal((code.match(/uses: actions\/checkout@/g) ?? []).length, (code.match(/persist-credentials:\s*false/g) ?? []).length);
  }
  const ci = await lire('outils/ci/tests.yml');
  assert.match(ci, /verifier-diff\.sh/);
  assert.doesNotMatch(ci, /verifier-diff\.sh.*\|\| true/);
  const release = await lire('.github/workflows/release.yml');
  assert.match(release, /tests:[\s\S]+verifier-release\.sh[\s\S]+verifier-publication\.mjs/);
  assert.match(release, /validation-image:[\s\S]+verifier-release\.sh[\s\S]+--load[\s\S]+image:\n    needs: \[tests, validation-image\]/);
  assert.match(release, /qualification-docker:\n    needs: \[image, compose-release\]\n    uses: \.\/\.github\/workflows\/qualification\.yml/);
  assert.match(release, /promotion:\n    needs: \[image, qualification-docker\]/);
  assert.match(release, /attestation:\n    needs: image[\s\S]+attestations: write/);
  // La release n’est publiée qu’après la promotion de l’image contrôlée.
  assert.match(release, /publication:[\s\S]+needs: promotion[\s\S]+--draft=false/);
  // Le canal développement publie seulement depuis main, sans jeton conservé par le checkout.
  const developpement = await lire('.github/workflows/developpement.yml');
  assert.match(developpement, /push:\n    branches: \[main\]/);
  assert.match(developpement, /:dev\n[\s\S]*:dev-\$\{\{ steps\.reference\.outputs\.court \}\}/);
  assert.doesNotMatch(developpement, /^\s+pull_request(_target)?:/m);

  const dossier = await mkdtemp(join(tmpdir(), 'portail-ci-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dossier, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const outil = (nom, args, env) => spawnSync('bash', [fileURLToPath(new URL('../outils/' + nom + '.sh', import.meta.url)), ...args],
    { cwd: dossier, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 5000 }).status;
  git('init', '-q', '-b', 'main');
  await writeFile(join(dossier, 'exemple.txt'), 'ligne propre\n');
  await writeFile(join(dossier, 'package.json'), '{"version":"1.2.3"}\n');
  git('add', 'exemple.txt', 'package.json');
  const commiter = () => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qam', 'Essai');
  commiter();
  const base = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', base);
  git('tag', 'v1.2.3');
  const releasePour = (ref, sha = base) => outil('verifier-release', [],
    { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: ref, GITHUB_SHA: sha });
  assert.equal(releasePour('refs/tags/v1.2.3'), 0);
  git('tag', 'v2.0.0');
  assert.equal(releasePour('refs/tags/v2.0.0'), 1, 'tag différent de package.json sur la branche de publication');
  assert.equal(releasePour('refs/heads/main'), 1);
  assert.equal(releasePour('refs/tags/v01.2.3'), 1);
  assert.equal(outil('verifier-diff', ['0'.repeat(40), base], { GITHUB_EVENT_NAME: 'push' }), 0);
  await writeFile(join(dossier, 'package.json'), '{"version":"1.2.4"}\n');
  await writeFile(join(dossier, 'exemple.txt'), 'ligne avec espace \n');
  commiter();
  const tete = git('rev-parse', 'HEAD');
  git('tag', 'v1.2.4');
  assert.equal(releasePour('refs/tags/v1.2.4', tete), 1, 'tag extérieur à la branche de publication');
  assert.equal(outil('verifier-diff', [base, tete], { GITHUB_EVENT_NAME: 'pull_request' }), 2);
});

test('les PR gardent la recette de coexistence avec l’ancien proxy Docker', async () => {
  const qualification = await lire('.github/workflows/qualification.yml');
  assert.match(qualification, /^  pull_request:/m);
  const image = /^  image:\n((?: {4}[^\n]*\n|\n)+)/m.exec(qualification)?.[1];
  assert.ok(image, 'job Compose');
  assert.doesNotMatch(image, /^    if:/m, 'le job Compose s’exécute sur les PR');
  assert.match(image, /iportail-qualification-proxy-docker-1/);
  assert.match(qualification, /^  docker-neuf:\n    if: github\.event_name != 'pull_request'$/m);
});

test('T66-5 : le contrôle de publication refuse chemins privés, liens et grands fichiers, inspecte les SVG et masque les valeurs', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-publication-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const racine = join(dossier, 'depot');
  await mkdir(join(racine, 'deploiement', 'nexus'), { recursive: true });
  await mkdir(join(racine, 'controle'), { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: racine, stdio: 'ignore' });
  git('init', '-q');
  await writeFile(join(racine, 'deploiement/nexus/fichier-prive-fictif.txt'), 'hors publication');
  // Courriel fictif hors domaine réservé, composé pour ne pas être signalé dans ce fichier de test.
  await writeFile(join(racine, 'dessin-fictif.svg'), '<svg>\n<text>test-publication' + '@exemple-fictif.fr</text>\n</svg>');
  await writeFile(join(racine, 'grand-fictif.txt'), Buffer.alloc(4 * 1024 * 1024 + 1, 65));
  await writeFile(join(dossier, 'exterieur.txt'), 'exterieur-fictif@invalid.invalid');
  await symlink(join(dossier, 'exterieur.txt'), join(racine, 'lien-fictif.svg'));
  await writeFile(join(racine, 'controle', 'suivi.txt'), 'texte');
  git('add', '.');
  await rm(join(racine, 'controle'), { recursive: true });
  await symlink(dossier, join(racine, 'controle'));
  const script = fileURLToPath(new URL('../outils/verifier-publication.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script], { cwd: racine, encoding: 'utf8', timeout: 5000 });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, '');
  assert.deepEqual(r.stdout.trim().split('\n').sort(),
    ['adresse de courriel · 2', 'chemin hors dépôt ou de type interdit · 0', 'chemin hors dépôt ou de type interdit · 0',
      'chemin privé suivi · 0', 'fichier trop volumineux · 0'].sort());
});

test('T66-6 : l’image Node est figée et le contrôle des fichiers inclus refuse les clés et bases locales', async (t) => {
  const docker = await lire('Dockerfile');
  assert.match(docker, /^ARG NODE_BASE_IMAGE=node:24-alpine3.24@sha256:[a-f0-9]{64}$/m);
  // Le contrôle des fichiers de l'image s'exécute à la construction (copie puis exécution, sans --mount : Serveur utilise le constructeur classique).
  assert.match(docker, /^RUN node \/tmp\/verifier-image\.mjs \/app\b/m);
  assert.doesNotMatch(docker, /<<'|--mount=|--platform=/);
  const ignore = await lire('.dockerignore');
  assert.match(ignore, /^\*\*\/\*\.pem$/m);
  assert.match(ignore, /^\*\*\/\*\.sqlite\*$/m);
  const dossier = await mkdtemp(join(tmpdir(), 'portail-image-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  await mkdir(join(dossier, 'assets', 'profond'), { recursive: true });
  const script = fileURLToPath(new URL('../outils/verifier-image.mjs', import.meta.url));
  const controler = () => spawnSync(process.execPath, [script, dossier], { encoding: 'utf8', timeout: 5000 });
  await writeFile(join(dossier, 'assets/profond/style.css'), '');
  assert.equal(controler().status, 0);
  for (const nom of ['exemple.pem', 'cache.sqlite-wal', 'id_ed25519', 'coffre.db', '.env.test']) {
    const fichier = join(dossier, 'assets', 'profond', nom);
    await writeFile(fichier, 'exemple synthétique');
    assert.equal(controler().status, 1);
    await rm(fichier);
  }
});

test('les contrôles de publication et de l’image refusent les états privés fictifs', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-etats-fictifs-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const image = join(dossier, 'image');
  const copie = join(image, 'modules', 'exemple', 'profond');
  await mkdir(copie, { recursive: true });
  await writeFile(join(dossier, '.gitignore'), await lire('.gitignore'));
  const lancer = (commande, args) => spawnSync(commande, args, { cwd: dossier, encoding: 'utf8', timeout: 5000 });
  assert.equal(lancer('git', ['init', '-q']).status, 0);
  const verifier = (outil, ...args) => lancer(process.execPath, [fileURLToPath(new URL('../outils/' + outil + '.mjs', import.meta.url)), ...args]);

  for (const nom of ['auth.json.tmp', 'sessions.json~', 'coffre.illisible-fixture.json', 'appareils-confiance.cle.bak', 'fichiers-partages.json.save']) {
    const fichier = join(copie, nom);
    await writeFile(fichier, 'sentinelle synthétique');
    const resultat = verifier('verifier-image', image);
    assert.equal(resultat.status, 1, nom);
    assert.doesNotMatch(resultat.stderr, /sentinelle|profond/);
    assert.equal(lancer('git', ['check-ignore', '-q', fichier]).status, 0, nom);
    await rm(fichier);
  }
  const renommee = join(copie, 'notice.txt');
  await writeFile(renommee, JSON.stringify({ v: 1, iv: 'fictif', tag: 'fictif', data: 'sentinelle synthétique' }));
  assert.equal(verifier('verifier-image', image).status, 1);
  assert.equal(lancer('git', ['add', renommee]).status, 0);
  const publication = verifier('verifier-publication');
  assert.equal(publication.status, 1);
  assert.doesNotMatch(publication.stdout + publication.stderr, /sentinelle|profond/);
  await writeFile(renommee, JSON.stringify({ version: 1, description: 'fixture publique' }));
  assert.equal(verifier('verifier-image', image).status, 0);
  assert.equal(verifier('verifier-publication').status, 0);
});

test('T83 : l’image installe uniquement le relais construit et corrigé, compatible avec Docker classique', async () => {
  const docker = (await lire('Dockerfile')).replace(/^\s*#.*$/gm, '');
  assert.doesNotMatch(docker, /<<|--(?:mount|platform)(?:=|\s)/);
  assert.match(docker, /^FROM golang:[\w.-]+@sha256:[a-f0-9]{64} AS compilation-go2rtc$/m);
  assert.match(docker, /[a-f0-9]{64}  pkg\/rtsp\/client\.go' \| sha256sum -c -/);
  assert.match(docker, /node \/corriger-go2rtc-rtsp\.mjs pkg\/rtsp\/client\.go/);
  assert.match(docker, /CGO_ENABLED=0 go build .* -o \/go2rtc-portail/);
  assert.match(docker, /^COPY --from=compilation-go2rtc \/go2rtc-portail \/usr\/local\/bin\/go2rtc-portail$/m);
  assert.match(docker, /^COPY --from=compilation-go2rtc \/licences-go2rtc\/ \/usr\/share\/licenses\/go2rtc\/$/m);
  assert.doesNotMatch(docker, /\/usr\/local\/bin\/go2rtc(?:\s|$)/);
  assert.match(docker, /^COPY outils\/importer-flux-go2rtc\.mjs \.\/outils\/$/m);
  const ignore = await lire('.dockerignore');
  for (const outil of ['telecharger-sources-go2rtc', 'corriger-go2rtc-rtsp', 'importer-flux-go2rtc']) {
    assert.ok(ignore.split('\n').includes('!outils/' + outil + '.mjs'));
  }
});
