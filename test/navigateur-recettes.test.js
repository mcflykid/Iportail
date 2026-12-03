// Règle : une recette navigateur sans navigateur ne passe jamais pour réussie.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CODE_IGNOREE, argumentsChromium, chromiumPourTests } from '../outils/navigateur.mjs';
import { lancerRecettes, recettesNavigateur } from '../outils/lancer-recettes.mjs';

const racine = fileURLToPath(new URL('..', import.meta.url));
const utilitaire = pathToFileURL(join(racine, 'outils/navigateur.mjs')).href;
// Environnement de test sans aucune indication de navigateur héritée du poste.
const envPropre = (extra = {}) => {
  const env = { ...process.env, ...extra };
  delete env.NODE_TEST_CONTEXT; // Le processus enfant produit son propre rapport de test.
  for (const nom of ['CHROMIUM_BIN', 'PLAYWRIGHT_MODULE', 'IPORTAIL_EXIGER_NAVIGATEUR', 'AVEC_CHROMIUM', 'CHROMIUM_PROCESSUS_UNIQUE', 'RECETTE_SANS_NAVIGATEUR']) {
    if (!(nom in extra)) delete env[nom];
  }
  return env;
};
const executer = (fichier, env, argumentsNode = []) => new Promise((resolve) => {
  const enfant = spawn(process.execPath, [...argumentsNode, fichier], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let sortie = '', erreur = '';
  enfant.stdout.on('data', (b) => { sortie += b; });
  enfant.stderr.on('data', (b) => { erreur += b; });
  enfant.on('close', (code) => resolve({ code, sortie, erreur }));
});

test('une recette sans navigateur échoue, sauf saut explicite RECETTE_SANS_NAVIGATEUR=1 (code distinct), refusé si le navigateur est exigé', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-navigateur-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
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
  const sansPlaywright = await executer(recette, envPropre({ CHROMIUM_BIN: process.execPath }));
  assert.equal(sansPlaywright.code, 1);
  assert.match(sansPlaywright.erreur, /Playwright/);

  const lancee = await executer(recette, envPropre({ CHROMIUM_BIN: process.execPath, PLAYWRIGHT_MODULE: playwright }));
  assert.equal(lancee.code, 0, lancee.erreur);
  assert.match(lancee.sortie, /^LANCÉE true moteur-fictif$/m);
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

test('le rendu des états ne peut pas être ignoré en qualification sans Chromium', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-rendu-sans-chromium-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(racine, 'test/visualisation-etats-rendu.test.js');
  const lancer = (extra = {}) => executer(fichier, envPropre({
    HOME: dossier, IPORTAIL_SANS_NAVIGATEUR: '1', ...extra,
  }), ['--test', '--test-reporter=tap']);

  const normal = await lancer();
  assert.equal(normal.code, 0, normal.erreur);
  assert.match(normal.sortie, /# skipped 1/);

  const exige = await lancer({ IPORTAIL_EXIGER_NAVIGATEUR: '1' });
  assert.equal(exige.code, 1, exige.sortie + exige.erreur);
  assert.match(exige.sortie, /Navigateur exigé.*Chromium introuvable/);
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
  t.after(() => rm(dossier, { recursive: true, force: true }));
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
});

test('la suite de version exige le navigateur pour npm test, et la commande des recettes exigées reste disponible', async () => {
  const { readFile } = await import('node:fs/promises');
  const release = await readFile(join(racine, '.github/workflows/release.yml'), 'utf8');
  assert.match(release, /- name: Suite de tests\n(?:\s+#[^\n]*\n)?\s+env:\n\s+IPORTAIL_EXIGER_NAVIGATEUR: '1'\n\s+run: npm test/);
  const { scripts } = JSON.parse(await readFile(join(racine, 'package.json'), 'utf8'));
  assert.match(scripts['test:version'], /^IPORTAIL_EXIGER_NAVIGATEUR=1 node outils\/tester-portail\.mjs/);
  assert.equal(scripts['recettes'], 'node outils/lancer-recettes.mjs');
  assert.equal(scripts['recettes:version'], 'IPORTAIL_EXIGER_NAVIGATEUR=1 node outils/lancer-recettes.mjs');
});
