// Détection commune du navigateur pour les recettes et les tests de rendu.
// Règle : sans navigateur, une recette ne passe jamais pour réussie. Elle échoue (sortie 1) ; seul
// RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (« IGNORÉE », code CODE_IGNOREE). Quand
// IPORTAIL_EXIGER_NAVIGATEUR=1 (suite de version), ce saut est refusé et la recette échoue.
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { trouverChromium } from './banc/chromium.mjs';
import { equiperPlaywright } from './banc/police-recette.mjs';
import { activerDiagnosticsNavigateur } from './banc/diagnostic-navigateur.mjs';

// Code de sortie « ignorée », distinct de la réussite (0) et de l'échec (1). Convention des suites GNU.
// Il n'est jamais nul : un outil qui ne connaît que 0 et le reste le compte comme un échec.
export const CODE_IGNOREE = 77;

export const navigateurExige = () => process.env.IPORTAIL_EXIGER_NAVIGATEUR === '1';
// Simule un poste sans navigateur : sert au contrôle de la règle dans la suite.
const sansNavigateur = () => process.env.IPORTAIL_SANS_NAVIGATEUR === '1';

export async function cheminChromium() {
  return sansNavigateur() ? null : await trouverChromium();
}

const installation = 'Installer Playwright et Chromium avec « npx -y --package=@playwright/test playwright install chromium ».';

// Une entrée du cache npx n’est retenue que si elle a été créée pour Playwright lui-même (seule dépendance déclarée
// « @playwright/test »), et si elle et le paquet appartiennent au compte sans être modifiables par d’autres : le code
// d’un autre outil, ou d’un cache partagé, n’est jamais importé.
export async function entreeNpxPlaywright(entree, uid = process.getuid?.()) {
  try {
    const manifeste = JSON.parse(await readFile(join(entree, 'package.json'), 'utf8'));
    if (Object.keys(manifeste.dependencies ?? {}).join() !== '@playwright/test') return false;
    for (const chemin of [entree, join(entree, 'node_modules/@playwright/test')]) {
      const info = await stat(chemin);
      if (uid === undefined || info.uid !== uid || (info.mode & 0o022) !== 0) return false;
    }
    return true;
  } catch { return false; }
}

async function* ciblesPlaywright(explicite) {
  if (explicite) {
    yield pathToFileURL(explicite).href;
    return;
  }
  yield 'playwright';
  yield '@playwright/test';
  const cache = join(homedir(), '.npm/_npx');
  for (const entree of (await readdir(cache).catch(() => [])).sort()) {
    if (await entreeNpxPlaywright(join(cache, entree))) yield pathToFileURL(join(cache, entree, 'node_modules/@playwright/test/index.mjs')).href;
  }
}

export async function chargerPlaywright() {
  const explicite = process.env.PLAYWRIGHT_MODULE;
  if (sansNavigateur()) return null;
  for await (const cible of ciblesPlaywright(explicite)) {
    let module;
    try {
      module = await import(cible);
    } catch (e) {
      if (explicite) throw new Error('Module Playwright indiqué par PLAYWRIGHT_MODULE inutilisable. ' + installation, { cause: e });
      continue;
    }
    const playwright = module.chromium || module.webkit ? module : module.default ?? module;
    return equiperPlaywright(playwright, await trouverChromium());
  }
  return null;
}

// À appeler en tête de recette, avant tout travail. Renvoie { chromium, playwright } ou termine le processus.
export async function exigerNavigateur(nom, { chromium = false, playwright = false } = {}) {
  const trouves = {
    chromium: chromium ? await cheminChromium() : null,
    playwright: playwright ? await chargerPlaywright() : null,
  };
  const manque = [chromium && !trouves.chromium && 'Chromium (CHROMIUM_BIN)',
    playwright && !trouves.playwright && 'Playwright (PLAYWRIGHT_MODULE)'].filter(Boolean);
  if (!manque.length) {
    activerDiagnosticsNavigateur(CODE_IGNOREE);
    return trouves;
  }
  if (navigateurExige()) {
    process.stderr.write(`ÉCHEC · ${nom} : navigateur exigé (IPORTAIL_EXIGER_NAVIGATEUR=1), introuvable : ${manque.join(', ')}. ${installation}\n`);
    process.exit(1);
  }
  if (process.env.RECETTE_SANS_NAVIGATEUR === '1') {
    process.stdout.write(`IGNORÉE · ${nom} : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié (introuvable : ${manque.join(', ')}).\n`);
    process.exit(CODE_IGNOREE);
  }
  process.stderr.write(`ÉCHEC · ${nom} : navigateur introuvable (${manque.join(', ')}). `
    + installation + ' Définir CHROMIUM_BIN ou PLAYWRIGHT_MODULE (ou RECETTE_SANS_NAVIGATEUR=1 pour sauter explicitement la recette).\n');
  process.exit(1);
}

// Pour les tests de la suite (node:test) : null permet un `skip` visible ; en mode exigé, l'absence fait échouer le fichier.
export async function chromiumPourTests() {
  const chemin = await cheminChromium();
  if (!chemin && navigateurExige()) {
    throw new Error('Navigateur exigé (IPORTAIL_EXIGER_NAVIGATEUR=1) : Chromium introuvable. ' + installation);
  }
  return chemin;
}

// Les bancs Chromium lourds ne tournent que sur demande, et toujours dans la suite de version.
export const chromiumSurDemande = () => process.env.AVEC_CHROMIUM === '1' || navigateurExige();

// Le mode processus unique bloque Emulation.setDeviceMetricsOverride dès que Runtime est actif (Chromium 14x).
// Il reste disponible pour les bacs à sable qui interdisent les processus enfants.
export function argumentsChromium() {
  return process.env.CHROMIUM_PROCESSUS_UNIQUE === '1' ? ['--single-process', '--no-zygote'] : [];
}
