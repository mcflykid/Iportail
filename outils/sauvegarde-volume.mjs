import { dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { IMAGE, sauvegarderVolume, restaurerVolume } from '../server/stockage/sauvegarde-volume.js';

process.umask(0o077);

const [action, archive, cle, image, ...reste] = process.argv.slice(2);
const volume = dossierDonneesConfigure(process.env, null);
const cleCoffre = process.env.COFFRE_CLE_FICHIER;

try {
  if (!['creer', 'restaurer'].includes(action) || !archive || !cle || !volume || !IMAGE.test(image) || reste.length) {
    console.error('Usage : DATA_DIR=<volume> node outils/sauvegarde-volume.mjs creer|restaurer <archive> <fichier-clé> <sha256:image>');
    process.exitCode = 1;
  } else if (process.env.COFFRE_CLE) {
    console.error('Présentez la clé du coffre avec COFFRE_CLE_FICHIER.');
    process.exitCode = 1;
  } else {
    await (action === 'creer' ? sauvegarderVolume : restaurerVolume)({ volume, archive, cle, cleCoffre, image });
    console.log(action === 'creer' ? 'Sauvegarde chiffrée créée.' : 'Volume restauré pour l’image d’origine.');
  }
} catch (e) {
  const messages = {
    ARCHIVE: 'Archive invalide ou clé de sauvegarde incorrecte.',
    CHEMIN: 'Chemin, lien ou droits incompatibles avec une copie confinée.',
    CLE: 'Format de clé de sauvegarde incorrect.',
    COFFRE: 'Configuration ou clé du coffre d’origine incompatible.',
    EEXIST: 'La destination existe déjà.',
    ENOSPC: 'Espace insuffisant.',
    IMAGE: 'L’identifiant de l’image ne correspond pas à l’archive.',
    LIMITE: 'Limites de l’outil de sauvegarde dépassées.',
    SQLITE: 'Impossible de vérifier SQLite. Utilisez Node.js 22.16 ou plus récent.',
    VOLUME: 'Le volume a changé pendant la copie. Arrêtez toutes les écritures et réessayez.',
  };
  console.error(Object.hasOwn(messages, e.code) ? messages[e.code] : 'Stockage inaccessible ou écriture impossible.');
  process.exitCode = 1;
}
