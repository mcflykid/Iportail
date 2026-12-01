import { randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import { activationRangement, lireRangement } from '../server/chemins-donnees.js';

process.umask(0o077);

async function preparer(env) {
  if (!activationRangement(env)) return 'Activation du rangement désactivée.';
  const role = env.ROLE || 'unique';
  if (role === 'public') return 'Rôle public en lecture seule.';
  if (!['unique', 'prive', 'tout'].includes(role)) throw new Error('Rôle invalide pour la préparation.');
  const volume = env.DATA_DIR ?? '';
  if (!isAbsolute(volume)) throw new Error('DATA_DIR absolu requis pour la préparation.');
  if (lireRangement(volume)) return 'Le rangement v1 est déjà actif.';

  const { IMAGE } = await import('../server/stockage/sauvegarde-volume.js');
  const archives = env.IPORTAIL_ARCHIVES_DIR ?? '';
  const cle = env.IPORTAIL_ARCHIVES_CLE_FICHIER ?? '';
  const cleCoffre = env.COFFRE_CLE_FICHIER || undefined;
  const image = env.IPORTAIL_IMAGE_ORIGINE;
  if (!isAbsolute(archives) || !isAbsolute(cle) || !IMAGE.test(image ?? '')) {
    throw new Error('Dossier d’archives, fichier de clé et empreinte de l’image d’origine requis.');
  }
  if (env.COFFRE_CLE || (cleCoffre && !isAbsolute(cleCoffre))) {
    throw new Error('Présentez la clé du coffre avec COFFRE_CLE_FICHIER.');
  }

  const archive = join(archives, 'avant-v1-' + randomUUID() + '.ipbk');
  const { migrerVolume } = await import('../server/stockage/migration-volume.js');
  try {
    const migre = await migrerVolume({ volume, archive, cle, cleCoffre, image, archiveAuDemarrage: true });
    return migre ? 'Archive chiffrée vérifiée et rangement v1 publié.' : 'Le rangement v1 est déjà actif.';
  } catch (e) {
    if (e.cause?.errcode === 5 || e.cause?.errcode === 6) throw new Error('Volume utilisé par un autre processus.');
    if (e.code === 'ENOSPC') throw new Error('Espace insuffisant pour la préparation.');
    if (e.code === 'COFFRE') throw new Error('Le coffre exige sa clé d’origine.');
    throw new Error('Préparation interrompue. Vérifiez le volume et l’archive avant de réessayer.');
  }
}

try {
  console.log(await preparer(process.env));
} catch (e) {
  // Les erreurs de bas niveau peuvent inclure des chemins privés.
  console.error(e instanceof Error && !e.code ? e.message : 'Stockage inaccessible pendant la préparation.');
  process.exitCode = 1;
}
