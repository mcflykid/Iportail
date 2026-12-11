import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const script = readFileSync(new URL('./compose-recette.sh', import.meta.url), 'utf8');
const nom = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const proteger = valeur => "'" + valeur.replaceAll("'", "'\\''") + "'";

function configuration(chemin) {
  const fichier = realpathSync(chemin);
  const position = relative(racine, fichier);
  const info = statSync(fichier);
  if (!(position.startsWith('..' + sep) || isAbsolute(position)) || !info.isFile() ||
      info.uid !== process.getuid() || (info.mode & 0o077) !== 0 || info.size > 8192) {
    throw new Error('Utilisez un fichier de configuration privé (0600) hors du dépôt.');
  }
  const { hote, dossier, compose, projet, profil, points } = JSON.parse(readFileSync(fichier, 'utf8'));
  if (!/^(?:[a-zA-Z0-9_][\w.-]*@)?[a-zA-Z0-9][\w.-]*$/.test(hote ?? '') ||
      typeof dossier !== 'string' || !isAbsolute(dossier) || /[\u0000-\u001f]/u.test(dossier) ||
      !/^[a-z0-9][a-z0-9._-]*\.ya?ml$/.test(compose ?? '') ||
      ![projet, profil, points].every(v => typeof v === 'string' && nom.test(v))) {
    throw new Error('Vérifiez les réglages de l’instance de recette.');
  }
  return { hote, dossier, compose, projet, profil, points };
}

const alertes = new Set([
  'configuration_invalide', 'volume_inaccessible', 'migration_bloquee', 'coffre_indisponible',
  'application_indisponible', 'ecoute_indisponible', 'camera_sans_image', 'camera_injoignable', 'camera_interrompue',
]);

function lireAlerte(ligne) {
  let date, niveau, id;
  if (ligne.startsWith('{')) {
    try { ({ date, niveau, id } = JSON.parse(ligne)); } catch { return; }
  } else {
    [, date, niveau, id] = /^(\S+) +(\S+) +\[[^\]]+\] .* id=(\w+)$/.exec(ligne) ?? [];
  }
  if (typeof date === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(date) &&
      ['ERREUR', 'AVERTISSEMENT'].includes(niveau) && alertes.has(id)) console.log(date, niveau, id);
}

function lancer([chemin, action, argument, ...suite]) {
  if (!chemin || suite.length || (action === 'basculer' ? !argument :
    action === 'restaurer' ? !/^point-\d{6}$/.test(argument ?? '') : !['verifier', 'journal'].includes(action) || argument)) {
    console.error('Usage : node outils/recette/compose-recette.mjs <configuration.json> basculer <compose.yaml> | restaurer <point> | verifier | journal');
    return 2;
  }
  const { hote, dossier, compose, projet, profil, points } = configuration(chemin);
  const commande = ['bash', '-c', script, 'recette', dossier, compose, projet, profil, points, action,
    action === 'restaurer' ? argument : ''].map(proteger).join(' ');
  let entree;
  try {
    if (action === 'basculer') {
      if (!statSync(argument).isFile()) throw new Error('Le Compose candidat doit être un fichier.');
      entree = openSync(argument, 'r');
    }
    const journal = action === 'journal';
    const resultat = spawnSync('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '--', hote, commande],
      { stdio: [entree ?? 'ignore', journal ? 'pipe' : 'inherit', journal ? 'pipe' : 'inherit'], encoding: 'utf8' });
    if (journal && resultat.status === 0) {
      for (const ligne of resultat.stdout.split('\n')) lireAlerte(ligne);
    }
    if (resultat.status === 255 || resultat.status === null || (journal && resultat.status !== 0)) {
      console.error('L’instance de recette n’a pas pu être interrogée.');
    }
    return resultat.status ?? 1;
  } finally {
    if (entree !== undefined) closeSync(entree);
  }
}

try {
  process.exitCode = lancer(process.argv.slice(2));
} catch {
  console.error('Vérifiez le fichier de configuration privé (0600, hors dépôt) et le Compose candidat.');
  process.exitCode = 2;
}
