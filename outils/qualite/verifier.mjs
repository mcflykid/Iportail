import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { analyserSource, nouvellesErreurs } from './qualite.mjs';

function git(args, options = {}) {
  return execFileSync('git', args, { encoding: 'utf8', ...options }).trim();
}

function optionBase(argumentsLigne) {
  const index = argumentsLigne.indexOf('--base');
  if (index < 0) return 'origin/main';
  if (!argumentsLigne[index + 1]) {
    throw new Error('Utilisation : node outils/qualite/verifier.mjs [--base <référence-git>]');
  }
  return argumentsLigne[index + 1];
}

export function lireTexteGit(reference, fichier, executer = execFileSync, repertoire = process.cwd()) {
  const source = reference + ':' + fichier;
  try {
    executer('git', ['cat-file', '-e', source], { cwd: repertoire, stdio: 'ignore' });
  } catch {
    return '';
  }
  return executer('git', ['show', source], {
    encoding: 'utf8',
    cwd: repertoire,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function estFichierTiers(fichier) {
  return /(?:^|\/)(?:node_modules|vendor|third-party|third_party)(?:\/|$)/.test(fichier);
}

function cheminsGitNuls(argumentsGit) {
  return execFileSync('git', argumentsGit, { encoding: 'utf8' }).split('\0').filter(Boolean);
}

function fichiersModifies(reference) {
  const modifies = cheminsGitNuls(['diff', '--name-only', '-z', '--diff-filter=ACMRT', reference, '--']);
  const nonSuivis = cheminsGitNuls(['ls-files', '--others', '--exclude-standard', '-z']);
  return [...new Set([...modifies, ...nonSuivis])]
    .filter((fichier) => /\.(?:js|mjs|cjs)$/.test(fichier) && !estFichierTiers(fichier))
    .sort();
}

async function lancer() {
  const reference = optionBase(process.argv.slice(2));
  git(['rev-parse', '--verify', reference]);
  const racine = git(['rev-parse', '--show-toplevel']);
  const fichiers = fichiersModifies(reference);
  const regressions = [];

  for (const fichier of fichiers) {
    const courant = await readFile(path.join(racine, fichier), 'utf8');
    const precedent = lireTexteGit(reference, fichier);
    const erreursBase = analyserSource(precedent, { racine, fichier });
    const erreursCourantes = analyserSource(courant, { racine, fichier });
    for (const erreur of nouvellesErreurs(erreursBase, erreursCourantes)) {
      regressions.push({ fichier, ...erreur });
    }
  }

  if (regressions.length) {
    for (const erreur of regressions) {
      console.error(
        fichierEtPosition(erreur) + ' ' + erreur.message + ' [' + erreur.ruleId + ']',
      );
    }
    process.exitCode = 1;
    return;
  }

  console.log('Qualité JS : aucune nouvelle violation sur ' + fichiers.length + ' fichier(s) modifié(s).');
}

function fichierEtPosition(erreur) {
  const ligne = erreur.line ? ':' + erreur.line : '';
  const colonne = erreur.column ? ':' + erreur.column : '';
  return erreur.fichier + ligne + colonne;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  lancer().catch((erreur) => {
    console.error('Contrôle qualité impossible : ' + erreur.message);
    process.exitCode = 2;
  });
}
