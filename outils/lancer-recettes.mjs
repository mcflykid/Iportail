// Lance les recettes navigateur une par une et classe chaque résultat : réussie, ignorée ou échec.
// Usage : node outils/lancer-recettes.mjs [extrait-de-nom…]
// Suite de version : IPORTAIL_EXIGER_NAVIGATEUR=1 CHROMIUM_BIN=… PLAYWRIGHT_MODULE=… node outils/lancer-recettes.mjs
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODE_IGNOREE } from './navigateur.mjs';

const RACINE = fileURLToPath(new URL('..', import.meta.url));
export const MOTIF_RECETTE = /-(?:rendu|navigateur|playwright)\.mjs$/;
const MEMOIRE_SORTIE = 64 * 1024;
// Ces fichiers génèrent une page à ouvrir à la main dans Safari : ils ne lancent aucun navigateur et ne vérifient
// rien automatiquement. Ils restent hors du lanceur pour qu'une génération réussie ne compte jamais comme recette réussie.
export const PAGES_MANUELLES = new Set(['test/accueil-98-navigateur.mjs', 'test/fichiers-rendu.mjs', 'test/maison-reglages-navigateur.mjs']);

export function recettesNavigateur(racine = RACINE) {
  const modules = join(racine, 'modules');
  const dossiers = ['test', 'outils/recette', ...(existsSync(modules)
    ? readdirSync(modules, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join('modules', e.name, 'tests')) : [])];
  return dossiers.flatMap((dossier) => {
    const chemin = join(racine, dossier);
    return existsSync(chemin) ? readdirSync(chemin).filter((nom) => MOTIF_RECETTE.test(nom) && !PAGES_MANUELLES.has(join(dossier, nom))).sort().map((nom) => join(chemin, nom)) : [];
  });
}

export function selectionnerRecettes(filtres, fichiers = recettesNavigateur()) {
  const filtresSansCorrespondance = filtres.filter((filtre) =>
    filtre.length > 0 && !fichiers.some((fichier) => fichier.includes(filtre)));
  const filtresVides = filtres.filter((filtre) => filtre.length === 0);
  return {
    fichiers: fichiers.filter((fichier) => !filtres.length || filtres.some((filtre) => fichier.includes(filtre))),
    filtresSansCorrespondance: [...filtresVides, ...filtresSansCorrespondance],
  };
}

function executer(fichier, env, delai) {
  return new Promise((resolve) => {
    const debut = Date.now();
    const enfant = spawn(process.execPath, [fichier], { cwd: RACINE, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let sortie = '', delaiDepasse = false;
    const garder = (bloc) => { sortie = (sortie + bloc).slice(-MEMOIRE_SORTIE); };
    enfant.stdout.on('data', garder);
    enfant.stderr.on('data', garder);
    const minuterie = setTimeout(() => {
      delaiDepasse = true;
      enfant.kill('SIGTERM');
      setTimeout(() => enfant.kill('SIGKILL'), 5000).unref();
    }, delai);
    enfant.on('close', (code, signal) => {
      clearTimeout(minuterie);
      resolve({ code: delaiDepasse ? 'délai' : code ?? signal, sortie, duree: Date.now() - debut });
    });
  });
}

export async function lancerRecettes({ fichiers = recettesNavigateur(), env = process.env, concurrence = 1, delai = 10 * 60_000,
  ecrire = (ligne) => process.stdout.write(ligne + '\n') } = {}) {
  const exige = env.IPORTAIL_EXIGER_NAVIGATEUR === '1';
  const resultats = new Array(fichiers.length);
  let suivant = 0;
  async function ouvrier() {
    while (suivant < fichiers.length) {
      const i = suivant++;
      const { code, sortie, duree } = await executer(fichiers[i], env, delai);
      const statut = code === 0 ? 'réussie' : code === CODE_IGNOREE && !exige ? 'ignorée' : 'échec';
      resultats[i] = { fichier: fichiers[i], statut, code, duree };
      ecrire(`${statut} · ${relative(RACINE, fichiers[i])} · ${Math.round(duree / 1000)} s${statut === 'réussie' ? '' : ' · code ' + code}`);
      if (statut === 'échec') for (const ligne of sortie.trimEnd().split('\n').slice(-15)) ecrire('    ' + ligne);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrence, fichiers.length)) }, ouvrier));
  const compte = (statut) => resultats.filter((r) => r.statut === statut).length;
  ecrire(`${compte('réussie')} réussie(s) · ${compte('ignorée')} ignorée(s) · ${compte('échec')} échec(s)`
    + (exige ? ' · navigateur exigé' : ''));
  return { resultats, code: compte('échec') ? 1 : 0 };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const filtres = process.argv.slice(2);
  const { fichiers, filtresSansCorrespondance } = selectionnerRecettes(filtres);
  for (const filtre of filtresSansCorrespondance) {
    process.stderr.write(`ÉCHEC · filtre de recette sans correspondance « ${filtre || '(vide)'} »\n`);
  }
  const { code } = await lancerRecettes({ fichiers });
  process.exitCode = filtresSansCorrespondance.length ? 1 : code;
}
