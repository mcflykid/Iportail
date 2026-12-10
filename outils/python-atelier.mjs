// Le venv dépend de l’interpréteur et des versions épinglées du lecteur. Un autre
// worktree peut le réutiliser dès que pip a terminé l’installation.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = fileURLToPath(new URL('../', import.meta.url));
const serveur = join(racine, 'modules/atelier3d/serveur');
const dependances = join(serveur, 'requirements.txt');

function executer(commande, args, options = {}) {
  const resultat = spawnSync(commande, args, { stdio: 'inherit', ...options });
  if (resultat.error || resultat.status !== 0) throw new Error(resultat.error?.message ?? 'Échec de ' + commande.split(sep).pop());
}

// Appartient au compte et n’est modifiable ni par le groupe ni par les autres.
export function propre(chemin, uid = process.getuid?.()) {
  const info = statSync(chemin);
  return uid !== undefined && info.uid === uid && (info.mode & 0o022) === 0;
}

export function testerAtelier({ cache, python = process.env.PYTHON } = {}) {
  // Sur Mac, le Python de Homebrew passe avant les autres (celui d'Apple est trop ancien, celui d'outils tiers varie).
  const homebrew = ['python3', 'python3.14', 'python3.13'].map((nom) => '/opt/homebrew/bin/' + nom);
  const candidats = python ? [python] : [...homebrew, 'python3', 'python3.14', 'python3.13', 'python3.12', 'python3.11'];
  let version;
  for (const candidat of candidats) {
    const essai = spawnSync(candidat, ['-I', '-c', 'import sys; print(sys.executable, sys.version); sys.exit(sys.version_info < (3, 11))'], { encoding: 'utf8' });
    if (essai.status === 0) { python = candidat; version = essai.stdout; break; }
  }
  if (!version) throw new Error('Installer Python 3.11 ou plus récent avec venv, ou définir PYTHON.');
  const base = resolve(cache || process.env.XDG_CACHE_HOME || join(homedir(), process.platform === 'darwin' ? 'Library/Caches' : '.cache'));
  // Même avec un cache personnalisé, aucun venv ne doit entrer dans le dépôt.
  const dossier = join(base, 'iportail/python-atelier');
  let parent = dossier;
  while (!existsSync(parent)) parent = resolve(parent, '..');
  const depot = realpathSync(racine);
  const chemin = resolve(realpathSync(parent), relative(parent, dossier));
  if (chemin === depot || chemin.startsWith(depot + sep)) throw new Error('Choisir un cache hors du dépôt.');
  mkdirSync(dossier, { recursive: true, mode: 0o700 });
  if (!propre(dossier)) throw new Error('Cache Python modifiable par un autre compte : choisir un cache personnel.');
  const cle = createHash('sha256').update(version).update(readFileSync(dependances)).digest('hex');
  const lien = join(dossier, cle);
  const interpreteur = join(lien, 'bin/python');
  if (!existsSync(interpreteur)) {
    const venv = mkdtempSync(join(dossier, 'venv-'));
    try {
      executer(python, ['-m', 'venv', venv]);
      executer(join(venv, 'bin/python'), ['-m', 'pip', '--disable-pip-version-check', 'install', '--only-binary=:all:', '--no-deps', '-r', dependances]);
      // Un venv contient des chemins absolus : publier un lien sans déplacer le répertoire.
      try { symlinkSync(venv, lien); } catch (e) {
        if (e.code !== 'EEXIST' || !existsSync(interpreteur)) throw e;
        rmSync(venv, { recursive: true, force: true });
      }
    } catch (e) {
      rmSync(venv, { recursive: true, force: true });
      throw e;
    }
  }
  // Un venv réutilisé doit être l’un des nôtres : un lien vers un autre répertoire n’est jamais exécuté.
  const cible = realpathSync(lien);
  if (dirname(cible) !== realpathSync(dossier) || !propre(cible)) throw new Error('Venv du cache refusé : il ne vient pas de ce cache.');
  executer(interpreteur, ['-B', '-m', 'unittest', 'discover', '-s', 'modules/atelier3d/tests', '-p', 'test_*.py'],
    { cwd: racine, env: { ...process.env, PYTHONPATH: serveur } });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { testerAtelier(); } catch (e) { console.error('Tests Python de l’Atelier : ' + e.message); process.exitCode = 1; }
}
