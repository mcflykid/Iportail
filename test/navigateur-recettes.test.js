// Règle : une recette navigateur sans navigateur ne passe jamais pour réussie.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CODE_IGNOREE, argumentsChromium, chromiumPourTests } from '../outils/navigateur.mjs';
import { fichiersTests } from '../outils/decouvrir-tests.mjs';
import { lancerRecettes, recettesNavigateur, selectionnerRecettes, PAGES_MANUELLES } from '../outils/lancer-recettes.mjs';

const racine = fileURLToPath(new URL('..', import.meta.url));
const utilitaire = pathToFileURL(join(racine, 'outils/navigateur.mjs')).href;
// Environnement de test sans aucune indication de navigateur héritée du poste.
const envPropre = (extra = {}) => {
  const env = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT; // Le processus enfant produit son propre rapport de test.
  for (const nom of ['CHROMIUM_BIN', 'PLAYWRIGHT_MODULE', 'IPORTAIL_EXIGER_NAVIGATEUR', 'IPORTAIL_SANS_NAVIGATEUR',
    'AVEC_CHROMIUM', 'CHROMIUM_PROCESSUS_UNIQUE', 'RECETTE_SANS_NAVIGATEUR']) {
    if (!(nom in extra)) delete env[nom];
  }
  return env;
};
const executer = (fichier, env, argumentsNode = [], argumentsScript = []) => new Promise((resolve) => {
  const enfant = spawn(process.execPath, [...argumentsNode, fichier, ...argumentsScript], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let sortie = '', erreur = '';
  enfant.stdout.on('data', (b) => { sortie += b; });
  enfant.stderr.on('data', (b) => { erreur += b; });
  enfant.on('close', (code) => resolve({ code, sortie, erreur }));
});

test('une recette sans navigateur échoue, sauf saut explicite RECETTE_SANS_NAVIGATEUR=1 (code distinct), refusé si le navigateur est exigé', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-navigateur-'));
  t.after(() => rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const recette = join(dossier, 'exemple-rendu.mjs');
  const playwright = join(dossier, 'playwright-fictif.mjs');
  await writeFile(playwright, "export const chromium = 'moteur-fictif';\n");
  await writeFile(recette, `import { exigerNavigateur } from ${JSON.stringify(utilitaire)};
const { chromium, playwright } = await exigerNavigateur('Recette fictive', { chromium: true, playwright: true });
console.log('LANCÉE', Boolean(chromium), playwright.chromium);
`);

  const echec = await executer(recette, envPropre({ IPORTAIL_SANS_NAVIGATEUR: '1' }));
  assert.equal(echec.code, 1);
  assert.match(echec.erreur, /^ÉCHEC · Recette fictive : navigateur introuvable \(.*Chromium.*Playwright.*\)/m);
  assert.match(echec.erreur, /RECETTE_SANS_NAVIGATEUR=1/);
  assert.doesNotMatch(echec.sortie, /LANCÉE/);

  const ignoree = await executer(recette, envPropre({ IPORTAIL_SANS_NAVIGATEUR: '1', RECETTE_SANS_NAVIGATEUR: '1' }));
  assert.equal(ignoree.code, CODE_IGNOREE);
  assert.notEqual(CODE_IGNOREE, 0);
  assert.match(ignoree.sortie, /^IGNORÉE · Recette fictive : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié/m);
  assert.doesNotMatch(ignoree.sortie, /LANCÉE/);

  const exigee = await executer(recette, envPropre({ IPORTAIL_SANS_NAVIGATEUR: '1', RECETTE_SANS_NAVIGATEUR: '1', IPORTAIL_EXIGER_NAVIGATEUR: '1' }));
  assert.equal(exigee.code, 1);
  assert.match(exigee.erreur, /^ÉCHEC · Recette fictive : navigateur exigé/m);
  assert.doesNotMatch(exigee.sortie, /LANCÉE/);

  // Un seul des deux manque : la recette échoue aussi.
  const sansPlaywright = await executer(recette, envPropre({ CHROMIUM_BIN: process.execPath, PLAYWRIGHT_MODULE: join(dossier, 'absent.mjs') }));
  assert.equal(sansPlaywright.code, 1);
  assert.match(sansPlaywright.erreur, /Playwright/);

  for (const mode of [{}, { IPORTAIL_EXIGER_NAVIGATEUR: '1' }]) {
    const lancee = await executer(recette, envPropre({
      CHROMIUM_BIN: process.execPath, PLAYWRIGHT_MODULE: playwright, ...mode,
    }));
    assert.equal(lancee.code, 0, lancee.erreur);
    assert.match(lancee.sortie, /^LANCÉE true moteur-fictif$/m);
  }
});

test('la recette des variantes importe l’assertion Node utilisée dans son scénario', async () => {
  const source = await readFile(join(racine, 'test/widgets-variantes-rendu.mjs'), 'utf8');
  assert.match(source, /^import\s+assert\s+from\s+['"]node:assert\/strict['"];?\s*$/m);
});

test('les tests navigateur de la suite échouent au lieu d’être ignorés quand le navigateur est exigé', async (t) => {
  const avant = { ...process.env };
  t.after(() => { for (const nom of Object.keys(process.env)) if (!(nom in avant)) delete process.env[nom]; Object.assign(process.env, avant); });
  process.env.IPORTAIL_SANS_NAVIGATEUR = '1';
  delete process.env.IPORTAIL_EXIGER_NAVIGATEUR;
  assert.equal(await chromiumPourTests(), null);
  process.env.IPORTAIL_EXIGER_NAVIGATEUR = '1';
  await assert.rejects(chromiumPourTests(), /navigateur exigé/i);
});

// Découverts dans la suite : un nouveau test de rendu est contrôlé sans avoir à l’inscrire ici.
const MARQUE_NAVIGATEUR = /chromiumPourTests\(|pilotesRendu\(|temoin-reglages\.mjs|ouvrirChromium\(|trouverChromium\(|\.launch\(/;
const testsNavigateur = () => fichiersTests().filter((f) => f !== 'test/navigateur-recettes.test.js'
  && MARQUE_NAVIGATEUR.test(readFileSync(join(racine, f), 'utf8')));

test('le double Playwright et la garde des attentes restent hors des tests de rendu', () => {
  const suite = fichiersTests(), rendus = testsNavigateur();
  for (const fichier of ['test/navigateur-diagnostic.test.js', 'test/verification-attentes.test.js']) {
    assert.ok(suite.includes(fichier), fichier);
    assert.ok(!rendus.includes(fichier), fichier);
  }
});

test('chaque test de rendu de la suite échoue si le navigateur est exigé, sinon se déclare ignoré', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-rendu-sans-chromium-'));
  t.after(() => rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const attente = testsNavigateur();
  assert.ok(attente.length >= 45, 'découverte des tests de rendu : ' + attente.length);
  const fautifs = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let rendu = attente.pop(); rendu; rendu = attente.pop()) {
      const lancer = (extra = {}) => executer(join(racine, rendu), envPropre({
        HOME: dossier, IPORTAIL_SANS_NAVIGATEUR: '1', ...extra,
      }), ['--test', '--test-reporter=tap']);
      const exige = await lancer({ IPORTAIL_EXIGER_NAVIGATEUR: '1' });
      if (exige.code !== 1 || !/Navigateur exigé.*Chromium introuvable/.test(exige.sortie)) {
        fautifs.push(`${rendu} → exigé, code ${exige.code}`);
      }
      const normal = await lancer();
      if (normal.code !== 0 || !/# skipped [1-9]\d*/.test(normal.sortie)) fautifs.push(`${rendu} → courant, code ${normal.code} sans saut déclaré`);
    }
  }));
  assert.deepEqual(fautifs.sort(), []);
});

test('un test de rendu ne se saute pas pour une autre raison quand le navigateur est exigé', () => {
  const fautifs = testsNavigateur().flatMap((f) => readFileSync(join(racine, f), 'utf8').split('\n')
    .filter((ligne) => /\.skip\(/.test(ligne) && !/Chromium sur demande|Chromium absent|navigateurExige\(\)/.test(ligne))
    .map((ligne) => `${f} : ${ligne.trim()}`));
  assert.deepEqual(fautifs, []);
});

test('le mode processus unique de Chromium n’est utilisé que sur demande', (t) => {
  const avant = process.env.CHROMIUM_PROCESSUS_UNIQUE;
  t.after(() => { if (avant === undefined) delete process.env.CHROMIUM_PROCESSUS_UNIQUE; else process.env.CHROMIUM_PROCESSUS_UNIQUE = avant; });
  delete process.env.CHROMIUM_PROCESSUS_UNIQUE;
  assert.deepEqual(argumentsChromium(), []);
  process.env.CHROMIUM_PROCESSUS_UNIQUE = '1';
  assert.ok(argumentsChromium().includes('--single-process'));
});

test('le lanceur classe les recettes et compte une recette ignorée comme un échec quand le navigateur est exigé', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-lanceur-'));
  t.after(() => rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const fichiers = [];
  for (const [nom, code] of [['reussie-rendu.mjs', 0], ['ignoree-rendu.mjs', CODE_IGNOREE], ['cassee-rendu.mjs', 3]]) {
    fichiers.push(join(dossier, nom));
    await writeFile(join(dossier, nom), `process.exit(${code});\n`);
  }
  const lignes = [];
  const normal = await lancerRecettes({ fichiers, env: envPropre(), ecrire: (l) => lignes.push(l) });
  assert.deepEqual(normal.resultats.map((r) => r.statut), ['réussie', 'ignorée', 'échec']);
  assert.equal(normal.code, 1);
  assert.ok(lignes.some((l) => /1 réussie.*1 ignorée.*1 échec/.test(l)), lignes.join('\n'));

  const exige = await lancerRecettes({ fichiers: fichiers.slice(0, 2), env: envPropre({ IPORTAIL_EXIGER_NAVIGATEUR: '1' }), ecrire() {} });
  assert.deepEqual(exige.resultats.map((r) => r.statut), ['réussie', 'échec']);
  assert.equal(exige.code, 1);

  const sansEchec = await lancerRecettes({ fichiers: fichiers.slice(0, 2), env: envPropre(), ecrire() {} });
  assert.equal(sansEchec.code, 0);
});

test('un filtre sans correspondance échoue même si un autre filtre correspond', () => {
  const disponibles = [
    '/test/appstore-rendu.mjs',
    '/test/freebox-rendu.mjs',
    '/test/accueil-98-navigateur.mjs',
  ];
  const selection = selectionnerRecettes(['freebox', 'filtre-inexistant-fictif'], disponibles);
  assert.deepEqual(selection.fichiers, ['/test/freebox-rendu.mjs']);
  assert.deepEqual(selection.filtresSansCorrespondance, ['filtre-inexistant-fictif']);

  const filtreValide = selectionnerRecettes(['freebox'], disponibles);
  assert.deepEqual(filtreValide.fichiers, ['/test/freebox-rendu.mjs']);
  assert.deepEqual(filtreValide.filtresSansCorrespondance, []);
  assert.deepEqual(selectionnerRecettes([], disponibles).fichiers, disponibles);
});

test('un argument vide ne sélectionne aucune recette supplémentaire', () => {
  const fichiers = ['/test/a.mjs', '/test/b.mjs'];
  assert.deepEqual(selectionnerRecettes([''], fichiers), { fichiers: [], filtresSansCorrespondance: [''] });
  assert.deepEqual(selectionnerRecettes(['b.mjs', ''], fichiers), {
    fichiers: ['/test/b.mjs'], filtresSansCorrespondance: [''],
  });
});

test('le lanceur CLI refuse les filtres vides et inconnus et exécute seulement la recette sélectionnée', async () => {
  const lanceur = join(racine, 'outils/lancer-recettes.mjs');
  const connu = '/test/meteo-vigilance-widget-rendu.mjs';
  const inconnu = 'filtre-inexistant-fictif';
  for (const [filtres, filtreRefuse, nombre] of [
    [[''], '(vide)', 0],
    [[inconnu], inconnu, 0],
    [[connu], null, 1],
    [[connu, ''], '(vide)', 1],
    [[connu, inconnu], inconnu, 1],
  ]) {
    const { code, sortie, erreur } = await executer(lanceur, envPropre({
      IPORTAIL_SANS_NAVIGATEUR: '1', RECETTE_SANS_NAVIGATEUR: '1',
    }), [], filtres);
    assert.equal(code, Number(filtreRefuse !== null), sortie + erreur);
    if (filtreRefuse !== null) assert.ok(erreur.includes(`filtre de recette sans correspondance « ${filtreRefuse} »`), erreur);
    else assert.equal(erreur, '');
    assert.ok(sortie.includes(`0 réussie(s) · ${nombre} ignorée(s) · 0 échec(s)`), sortie);
    assert.equal(sortie.includes(`ignorée · ${connu.slice(1)}`), Boolean(nombre), sortie);
  }
});

test('les pages prévues pour une recette manuelle restent hors du lanceur', () => {
  const decouvertes = recettesNavigateur(racine);
  for (const page of PAGES_MANUELLES) assert.equal(decouvertes.includes(join(racine, page)), false, page);
});

test('aucune recette navigateur du dépôt ne sort en code 0 sans navigateur', async () => {
  const recettes = recettesNavigateur(racine);
  assert.ok(recettes.length >= 50, 'découverte des recettes : ' + recettes.length);
  const verifier = async (extra, codeAttendu) => {
    const { resultats } = await lancerRecettes({ fichiers: recettes, env: envPropre({ IPORTAIL_SANS_NAVIGATEUR: '1', ...extra }),
      concurrence: 4, delai: 30_000, ecrire() {} });
    return resultats.filter((r) => r.code !== codeAttendu).map((r) => r.fichier.slice(racine.length) + ' → code ' + r.code);
  };
  // Par défaut, chaque recette échoue (1) ; avec le saut explicite, elle est ignorée (77). Jamais 0.
  assert.deepEqual(await verifier({}, 1), [], 'chaque recette doit appeler exigerNavigateur avant tout travail');
  assert.deepEqual(await verifier({ RECETTE_SANS_NAVIGATEUR: '1' }, CODE_IGNOREE), []);
  assert.deepEqual(await verifier({ RECETTE_SANS_NAVIGATEUR: '1', IPORTAIL_EXIGER_NAVIGATEUR: '1' }, 1), [],
    'le saut explicite est refusé quand le navigateur est exigé');
});

test('la CI des PR exige le navigateur pour la suite et pour les recettes', async () => {
  const qualification = await readFile(join(racine, '.github/workflows/qualification.yml'), 'utf8');
  assert.match(qualification, /run: npm run test:version /);
  assert.match(qualification, /npm run recettes:version -- /);
  assert.doesNotMatch(qualification, /RECETTE_SANS_NAVIGATEUR|npm run recettes /);
});

test('la suite de version exige le navigateur pour npm test, et la commande des recettes exigées reste disponible', async () => {
  const release = await readFile(join(racine, '.github/workflows/release.yml'), 'utf8');
  assert.match(release, /- name: Suite de tests\n(?:\s+#[^\n]*\n)?\s+env:\n\s+IPORTAIL_EXIGER_NAVIGATEUR: '1'\n\s+run: npm test/);
  const { scripts } = JSON.parse(await readFile(join(racine, 'package.json'), 'utf8'));
  assert.match(scripts['test:version'], /^IPORTAIL_EXIGER_NAVIGATEUR=1 node outils\/tester-portail\.mjs/);
  assert.equal(scripts['recettes'], 'node outils/lancer-recettes.mjs');
  assert.equal(scripts['recettes:version'], 'IPORTAIL_EXIGER_NAVIGATEUR=1 node outils/lancer-recettes.mjs');
});
