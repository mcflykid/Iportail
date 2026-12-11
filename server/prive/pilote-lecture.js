// Ce pilote ne publie qu’une lecture fournie par l’hôte. Aucun objet HTTP ni moyen de transport ne sort du cœur.
import { spawnSync } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const lanceur = fileURLToPath(new URL('./pilote-linux.py', import.meta.url));
const MAX_SOURCE = 32 * 1024;
export function chargerPiloteLecture(id, fichier, ficheJeu) {
  if (process.platform !== 'linux') throw new Error();
  const fd = openSync(fichier, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let source;
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_SOURCE) throw new Error();
    const tampon = Buffer.alloc(info.size + 1);
    if (readSync(fd, tampon) !== info.size) throw new Error();
    source = tampon.toString('utf8', 0, info.size);
  } finally { closeSync(fd); }
  const enfant = spawnSync('/usr/bin/python3', ['-ISB', lanceur, process.execPath, id], {
    input: source, encoding: 'utf8', env: {}, cwd: '/',
    stdio: ['pipe', 'pipe', 'ignore'], timeout: 2000, killSignal: 'SIGKILL', maxBuffer: 64,
  });
  if (enfant.error || enfant.status !== 0 || enfant.stdout !== 'fiche-jeu') throw new Error();
  return ficheJeu();
}
