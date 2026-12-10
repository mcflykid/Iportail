// Détection commune du navigateur pour les recettes et les tests de rendu.
// Règle : sans navigateur, une recette ne passe jamais pour réussie. Elle échoue (sortie 1) ; seul
// RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (« IGNORÉE », code CODE_IGNOREE). Quand
// IPORTAIL_EXIGER_NAVIGATEUR=1 (suite de version), ce saut est refusé et la recette échoue.
import { pathToFileURL } from 'node:url';
import { trouverChromium } from './banc/chromium.mjs';
import { equiperPlaywright } from './banc/police-recette.mjs';

// Code de sortie « ignorée », distinct de la réussite (0) et de l'échec (1). Convention des suites GNU.
// Il n'est jamais nul : un outil qui ne connaît que 0 et le reste le compte comme un échec.
export const CODE_IGNOREE = 77;

export const navigateurExige = () => process.env.IPORTAIL_EXIGER_NAVIGATEUR === '1';
// Simule un poste sans navigateur : sert au contrôle de la règle dans la suite.
const sansNavigateur = () => process.env.IPORTAIL_SANS_NAVIGATEUR === '1';

export async function cheminChromium() {
  return sansNavigateur() ? null : await trouverChromium();
}

// Playwright est installé hors du dépôt : PLAYWRIGHT_MODULE désigne son point d'entrée.
export async function chargerPlaywright() {
  if (sansNavigateur()) return null;
  const cibles = process.env.PLAYWRIGHT_MODULE ? [pathToFileURL(process.env.PLAYWRIGHT_MODULE).href] : ['playwright', '@playwright/test'];
  for (const cible of cibles) {
    try {
      const module = await import(cible);
      // Police commune des rendus (#885) : chaque page ouverte par Playwright reçoit Inter.
      return equiperPlaywright(module.chromium || module.webkit ? module : module.default ?? module);
    } catch (e) {
      if (process.env.PLAYWRIGHT_MODULE) throw e; // un chemin explicite invalide est une erreur, pas une absence
    }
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
  if (!manque.length) return trouves;
  if (navigateurExige()) {
    process.stderr.write(`ÉCHEC · ${nom} : navigateur exigé (IPORTAIL_EXIGER_NAVIGATEUR=1), introuvable : ${manque.join(', ')}.\n`);
    process.exit(1);
  }
  if (process.env.RECETTE_SANS_NAVIGATEUR === '1') {
    process.stdout.write(`IGNORÉE · ${nom} : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié (introuvable : ${manque.join(', ')}).\n`);
    process.exit(CODE_IGNOREE);
  }
  process.stderr.write(`ÉCHEC · ${nom} : navigateur introuvable (${manque.join(', ')}). `
    + 'Définir CHROMIUM_BIN ou PLAYWRIGHT_MODULE (ou RECETTE_SANS_NAVIGATEUR=1 pour sauter explicitement la recette).\n');
  process.exit(1);
}

// Pour les tests de la suite (node:test) : null permet un `skip` visible ; en mode exigé, l'absence fait échouer le fichier.
export async function chromiumPourTests() {
  const chemin = await cheminChromium();
  if (!chemin && navigateurExige()) {
    throw new Error('Navigateur exigé (IPORTAIL_EXIGER_NAVIGATEUR=1) : Chromium introuvable, définir CHROMIUM_BIN.');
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
