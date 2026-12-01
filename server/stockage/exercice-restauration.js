import { constants } from 'node:fs';
import { access, lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { restaurerVolume } from './sauvegarde-volume.js';

async function verifierMontageFichiers(racine) {
  try {
    const chemin = resolve(racine);
    if (!(await lstat(chemin)).isDirectory() || await realpath(chemin) !== chemin) throw new Error();
    await access(chemin, constants.R_OK | constants.X_OK);
  } catch {
    throw Object.assign(new Error('Montage Fichiers inaccessible.'), { code: 'MONTAGE' });
  }
}

export async function avecRestaurationExercice({ dossierTemporaire = tmpdir(), racineFichiers, volumeOrigine,
  archive, cle, cleCoffre, image, statfs }, examiner = () => {}) {
  const parent = await realpath(dossierTemporaire);
  const info = await lstat(parent);
  if (!info.isDirectory() || (info.mode & 0o022) && !(info.mode & 0o1000)) {
    throw Object.assign(new Error('Emplacement temporaire insuffisamment protégé.'), { code: 'CHEMIN' });
  }
  if (volumeOrigine) {
    const origine = await realpath(volumeOrigine).catch(e => {
      if (e.code !== 'ENOENT') throw e;
      return null;
    });
    if (origine) {
      const trajet = relative(origine, parent);
      if (trajet !== '..' && !trajet.startsWith('..' + sep) && !isAbsolute(trajet)) {
        throw Object.assign(new Error('Emplacement temporaire dans le volume d’origine.'), { code: 'ORIGINE' });
      }
    }
  }
  const copie = await mkdtemp(join(parent, 'iportail-exercice-'));
  const volume = join(copie, 'volume');
  try {
    await restaurerVolume({ volume, archive, cle, cleCoffre, image, statfs });
    if (racineFichiers) await verifierMontageFichiers(racineFichiers);
    await examiner(volume);
  } finally {
    await rm(copie, { recursive: true, force: true });
  }
}
