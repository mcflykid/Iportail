import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { changementsDepuis, etapesDuPlan, fichiersAClasser, planVerification, profilsModifies, zoneDuTest } from '../outils/selectionner-controles.mjs';
import { creerAuth, totpCode } from '../server/auth.js';
import { cheminsDonnees } from '../server/chemins-donnees.js';

test('le plan cumule les profils métier et conserve la suite Node pour le socle', () => {
  assert.deepEqual(profilsModifies(['docs/notice.md']), ['socle']);
  assert.deepEqual(profilsModifies(['web/public/style.css']), ['socle', 'interface']);
  const profils = profilsModifies(['server/coffre.js', 'compose.yaml', 'modules/atelier3d/serveur/lecteur.py']);
  assert.deepEqual(new Set(profils), new Set(['socle', 'coffre', 'installation', 'modules', 'python', 'node']));
});

test('la sélection suit la base Git, les suppressions, les deux noms et les nouveaux fichiers', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'iportail-plan-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  git('init', '-q');
  writeFileSync(join(cwd, 'avant.txt'), 'fixture');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  git('mv', 'avant.txt', 'après test.txt');
  writeFileSync(join(cwd, 'nouveau.txt'), 'fixture');
  assert.deepEqual(changementsDepuis(cwd, 'HEAD').fichiers, ['après test.txt', 'avant.txt', 'nouveau.txt']);
  assert.throws(() => changementsDepuis(cwd, 'reference-inconnue'));
});

// #885 : la carte des tests ciblés ne doit pas mentir. Chaque test, recette ou test Python a une zone ; un test nouveau
// dont le nom ne désigne ni une app ni un domaine connu du socle fait échouer la suite jusqu’à son classement.
test('chaque fichier de test appartient à une zone de la carte', () => {
  const fichiers = fichiersAClasser();
  assert.ok(fichiers.length > 400, 'la carte voit toute la suite');
  assert.deepEqual(fichiers.filter((f) => !zoneDuTest(f)), [],
    'tests sans zone : les nommer d’après leur app ou les ajouter à outils/selectionner-controles.mjs');
  assert.equal(zoneDuTest('test/domaine-inconnu.test.js'), null);
  assert.equal(zoneDuTest('test/notifications-api.test.js', ['notifications']), 'app:notifications');
  assert.equal(zoneDuTest('modules/meteo/tests/widget.test.js'), 'app:meteo');
  assert.equal(zoneDuTest('test/test_playstation_psnawp.py', ['playstation']), 'app:playstation');
  assert.equal(zoneDuTest('test/securite.test.js'), 'securite');
  assert.equal(zoneDuTest('test/contrat-modules.test.js'), 'contrat');
});

test('le rangement automatique est classé dans le socle', () => {
  assert.equal(zoneDuTest('test/rangement-automatique.test.js'), 'socle');
});

test('la carte cible une app seule, lance tout pour le socle et rien de lourd pour la documentation', () => {
  assert.equal(planVerification([]).mode, 'rien');
  assert.equal(planVerification(['docs/etude/architecture-modules.md', 'README.md']).mode, 'docs');
  for (const f of ['server/index.js', 'web/public/socle.js', 'package.json', 'outils/navigateur.mjs', '.github/workflows/qualification.yml',
    'test/serveur-fixture.mjs', 'distribution/hp/manifest.json']) {
    assert.equal(planVerification(['modules/meteo/portail/meteo.js', f]).mode, 'tout', f);
  }
  const plan = planVerification(['modules/meteo/portail/meteo.js', 'docs/notice.md']);
  assert.equal(plan.mode, 'cible');
  const zones = new Set(plan.tests.map((f) => zoneDuTest(f)));
  assert.ok(zones.has('app:meteo') && zones.has('contrat') && zones.has('securite'), [...zones].join(', '));
  assert.ok(plan.tests.every((f) => ['app:meteo', 'contrat', 'securite'].includes(zoneDuTest(f))
    || readFileSync(f, 'utf8').includes('modules/meteo/')), 'aucun test du socle sans lien avec l’app');
  assert.ok(plan.tests.length < fichiersAClasser().length / 3, 'une app seule ne relance pas toute la suite');
  assert.ok(plan.recettes.every((r) => zoneDuTest(r) === 'app:meteo'), plan.recettes.join(', '));
  assert.deepEqual(planVerification(['test/registre.test.js']).tests.includes('test/registre.test.js'), true);
});

test('la file des tests lourds n’est suivie que si elle appartient au compte et n’est modifiable par personne d’autre', async () => {
  const { mkdtemp, writeFile, chmod, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join: joindre } = await import('node:path');
  const { fileLourdeSure } = await import('../outils/selectionner-controles.mjs');
  const dossier = await mkdtemp(joindre(tmpdir(), 'file-lourde-'));
  const fichier = joindre(dossier, 'file.sh');
  try {
    assert.equal(fileLourdeSure(fichier), false, 'absente');
    await writeFile(fichier, 'exec "$@"\n');
    await chmod(fichier, 0o644);
    assert.equal(fileLourdeSure(fichier), true, 'propre au compte');
    await chmod(fichier, 0o664);
    assert.equal(fileLourdeSure(fichier), false, 'modifiable par le groupe');
    await chmod(fichier, 0o646);
    assert.equal(fileLourdeSure(fichier), false, 'modifiable par tous');
    await chmod(fichier, 0o644);
    assert.equal(fileLourdeSure(fichier, process.getuid() + 1), false, 'appartenant à un autre compte');
  } finally { await rm(dossier, { recursive: true, force: true }); }
});

test('toute modification de l’Atelier lance son lecteur dans le venv, y compris en mode complet', () => {
  for (const fichier of ['modules/atelier3d/portail/atelier.js', 'modules/atelier3d/serveur/lecteur.py', 'outils/navigateur.mjs']) {
    const etape = etapesDuPlan(planVerification([fichier])).find(e => e.nom === 'python-atelier3d');
    assert.deepEqual(etape.commande, [process.execPath, 'outils/python-atelier.mjs']);
  }
  assert.ok(!etapesDuPlan(planVerification(['modules/meteo/manifest.json'])).some(e => e.nom === 'python-atelier3d'));
});

test('Playwright n’est importé du cache npx que depuis une entrée créée pour lui et propre au compte', async () => {
  const { mkdtemp, mkdir, writeFile, chmod, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join: joindre } = await import('node:path');
  const { entreeNpxPlaywright } = await import('../outils/navigateur.mjs');
  const entree = await mkdtemp(joindre(tmpdir(), 'npx-'));
  try {
    await mkdir(joindre(entree, 'node_modules/@playwright/test'), { recursive: true });
    await chmod(entree, 0o755);
    await writeFile(joindre(entree, 'package.json'), JSON.stringify({ dependencies: { 'autre-outil': '1.0.0' } }));
    assert.equal(await entreeNpxPlaywright(entree), false, 'entrée d’un autre outil');
    await writeFile(joindre(entree, 'package.json'), JSON.stringify({ dependencies: { '@playwright/test': '1.0.0' } }));
    assert.equal(await entreeNpxPlaywright(entree), true, 'entrée de Playwright');
    await chmod(entree, 0o777);
    assert.equal(await entreeNpxPlaywright(entree), false, 'entrée modifiable par tous');
    await chmod(entree, 0o755);
    assert.equal(await entreeNpxPlaywright(entree, process.getuid() + 1), false, 'entrée d’un autre compte');
  } finally { await rm(entree, { recursive: true, force: true }); }
});

test('la vérification complète peut sauter explicitement les recettes navigateur', () => {
  const plan = planVerification(['.github/workflows/qualification.yml']);
  const etapes = etapesDuPlan(plan, { sansNavigateur: true });
  assert.equal(etapes.find(e => e.nom === 'suite').env.IPORTAIL_SANS_NAVIGATEUR, '1');
  assert.ok(!etapes.some(e => e.nom === 'recettes'));
  assert.ok(etapesDuPlan(plan).some(e => e.nom === 'recettes'));
});

test('le saut local ne retire pas les recettes si le navigateur ou la vérification complète est exigé', (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'iportail-index-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  const cwd = new URL('../', import.meta.url);
  const env = { ...process.env, GIT_INDEX_FILE: join(dossier, 'index') };
  // Simule un changement du workflow, même sur une copie de travail propre en CI.
  execFileSync('git', ['read-tree', 'HEAD'], { cwd, env });
  execFileSync('git', ['update-index', '--force-remove', '.github/workflows/qualification.yml'], { cwd, env });
  const plan = (exiger, options = []) => execFileSync('npm', ['run', 'verifier', '--', '--depuis=HEAD', '--plan', ...options], {
    cwd,
    encoding: 'utf8',
    env: { ...env, RECETTE_SANS_NAVIGATEUR: '1', IPORTAIL_EXIGER_NAVIGATEUR: exiger },
  });
  const local = plan('0');
  assert.match(local, /^▸ suite · suite Node sans navigateur/m);
  assert.doesNotMatch(local, /^▸ recettes ·/m);
  for (const [exiger, options] of [['1', ['--tout']], ['1', []], ['0', ['--tout']]]) {
    const sortie = plan(exiger, options);
    assert.match(sortie, /^▸ recettes ·/m);
    assert.match(sortie, /^▸ suite · suite Node complète, navigateur exigé/m);
  }
});

test('le code de confirmation généré par la qualification Docker survit au changement de pas TOTP', async (t) => {
  const dossierDonnees = mkdtempSync(join(tmpdir(), 'iportail-totp-'));
  t.after(() => rmSync(dossierDonnees, { recursive: true, force: true }));
  const fichiers = cheminsDonnees(dossierDonnees);
  const totp = { secret: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', actif: false, dernierPas: -1, secours: [] };
  writeFileSync(fichiers.auth, JSON.stringify({
    algo: 'scrypt', N: 32768, r: 8, p: 1, longueur: 64, sel: '0'.repeat(32), hash: '0'.repeat(128), totp,
  }), { mode: 0o600 });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-15T12:00:29.950Z') });
  const auth = creerAuth({ dossierDonnees, codeDansFichier: true, journal: () => {} });
  const code = readFileSync(fichiers.codeInstallation, 'utf8').trim();
  // Exécute le calcul du client sans démarrer le moteur Docker réservé à GitHub Actions.
  const script = readFileSync(new URL('../outils/qualifier-docker.mjs', import.meta.url), 'utf8');
  const calcul = /^\s*const codeTotp = (.+);$/m.exec(script)?.[1];
  assert.ok(calcul, 'calcul de la confirmation dans le script Docker');
  const codeTotp = runInNewContext(calcul, { totpCode, totp, Date });
  t.mock.timers.tick(100);
  const confirmation = await auth.confirmerInstallation(code, codeTotp);
  assert.equal(confirmation.ok, true, confirmation.erreur);
});
