// Outils communs des générateurs « nouveau » (app, widget, source).
// Règles : aucune dépendance, aucune donnée réelle, jamais d'écrasement. Un fichier existant (lien symbolique compris)
// arrête tout avant la première écriture : relancer un générateur ne modifie donc jamais le dépôt.
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RACINE_DEPOT = fileURLToPath(new URL('../../', import.meta.url));
export const FORMAT_IDENTIFIANT = /^[a-z][a-z0-9-]*$/;

export class ErreurUsage extends Error {}

// Identifiant d'app, de widget ou de source : même format que le manifeste, borné pour garder des chemins raisonnables.
export function identifiantValide(valeur, quoi) {
  if (typeof valeur !== 'string' || !FORMAT_IDENTIFIANT.test(valeur) || valeur.length > 40 || valeur.endsWith('-') || valeur.includes('--')) {
    throw new ErreurUsage(`${quoi} invalide : lettres minuscules, chiffres et tirets simples, 40 caractères au plus, commençant par une lettre.`);
  }
  return valeur;
}

// Lecture stricte : toute option inconnue est refusée au lieu d'être ignorée en silence.
export function lireArguments(argv, { booleens = [], valeurs = [] } = {}) {
  const positionnels = [], options = {};
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i];
    if (!argument.startsWith('--')) { positionnels.push(argument); continue; }
    const nom = argument.slice(2);
    if (booleens.includes(nom)) options[nom] = true;
    else if (valeurs.includes(nom)) {
      const valeur = argv[++i];
      if (valeur === undefined || valeur.startsWith('--')) throw new ErreurUsage(`L'option --${nom} attend une valeur.`);
      options[nom] = valeur;
    } else throw new ErreurUsage(`Option inconnue : --${nom}`);
  }
  return { positionnels, options };
}

export const majuscule = (texte) => texte.replace(/^./, (c) => c.toLocaleUpperCase('fr-FR'));
export const pascal = (id) => id.split('-').map(majuscule).join('');
// « stockage-nas » devient « Stockage nas » : un libellé de départ que l'auteur ajuste.
export const libelleDepuis = (id) => majuscule(id.replaceAll('-', ' '));

function existe(chemin) {
  try { lstatSync(chemin); return true; } catch (erreur) {
    if (erreur.code === 'ENOENT' || erreur.code === 'ENOTDIR') return false;
    throw erreur;
  }
}

// `fichiers` : { 'chemin/relatif': contenu }. Tout est contrôlé avant d'écrire ; l'écriture elle-même refuse d'écraser (wx).
export function ecrireFichiers(racine, fichiers, { plan = false } = {}) {
  const chemins = Object.keys(fichiers);
  const existants = chemins.filter((chemin) => existe(join(racine, chemin)));
  if (existants.length) {
    throw new ErreurUsage('Refus d’écraser, rien n’a été écrit. Fichiers déjà présents :\n' + existants.map((c) => '  ' + c).join('\n'));
  }
  if (!plan) {
    for (const chemin of chemins) {
      const cible = join(racine, chemin);
      mkdirSync(dirname(cible), { recursive: true });
      writeFileSync(cible, fichiers[chemin], { flag: 'wx', mode: 0o644 });
    }
  }
  return chemins;
}

// Point d'entrée commun : n'exécute la commande que si le fichier est lancé directement (les tests l'importent).
export function lancer(urlModule, executer) {
  if (!process.argv[1] || pathToFileURL(process.argv[1]).href !== urlModule) return;
  try {
    const { chemins, suite, plan } = executer(process.argv.slice(2));
    console.log((plan ? 'Plan (rien n’est écrit) :\n' : 'Fichiers créés :\n') + chemins.map((c) => '  ' + c).join('\n'));
    if (suite?.length) console.log('\nÀ faire ensuite :\n' + suite.map((s) => '  - ' + s).join('\n'));
  } catch (erreur) {
    if (!(erreur instanceof ErreurUsage)) throw erreur;
    console.error(erreur.message);
    process.exitCode = 2;
  }
}
