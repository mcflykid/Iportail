import { dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { avecRestaurationExercice } from '../server/stockage/exercice-restauration.js';
import { IMAGE } from '../server/stockage/sauvegarde-volume.js';

process.umask(0o077);

const [archive, cle, image, ...reste] = process.argv.slice(2);
const { COFFRE_CLE, COFFRE_CLE_FICHIER: cleCoffre, FICHIERS_RACINE: racineFichiers } = process.env;
const volumeOrigine = dossierDonneesConfigure(process.env);

if (!archive || !cle || !IMAGE.test(image) || reste.length) {
  console.error('Usage : node outils/repeter-restauration.mjs <archive> <fichier-clé> <sha256:image>');
  process.exitCode = 2;
} else if (COFFRE_CLE) {
  console.error('Présentez la clé du coffre avec COFFRE_CLE_FICHIER.');
  process.exitCode = 2;
} else {
  let interruption = 0;
  // Laisser le moteur fermer les fichiers et le bloc finally supprimer la copie privée.
  process.on('SIGINT', () => { interruption = 130; });
  process.on('SIGTERM', () => { interruption = 143; });
  try {
    await avecRestaurationExercice({ archive, cle, cleCoffre, image, racineFichiers, volumeOrigine });
    if (!interruption) {
      console.log('Archive et image d’origine : vérifiées.');
      console.log(racineFichiers ? 'Montage Fichiers : accessible en lecture.' : 'Montage Fichiers : non déclaré pour cet exercice.');
      console.log('Copie d’exercice : supprimée.');
    }
  } catch (e) {
    const messages = {
      ARCHIVE: 'Archive invalide ou clé de sauvegarde incorrecte.',
      CHEMIN: 'Chemin, lien ou droits incompatibles avec une restauration confinée.',
      CLE: 'Format de clé de sauvegarde incorrect.',
      COFFRE: 'Configuration ou clé du coffre d’origine incompatible.',
      ENOENT: 'Archive, clé ou emplacement temporaire introuvable.',
      ENOSPC: 'Espace insuffisant.',
      IMAGE: 'L’identifiant de l’image ne correspond pas à l’archive.',
      ORIGINE: 'Choisissez un emplacement temporaire hors du volume d’origine.',
      MONTAGE: 'Montage Fichiers inaccessible. Vérifiez le dossier déclaré et ses droits.',
      SQLITE: 'Impossible de vérifier SQLite. Utilisez Node.js 22.16 ou plus récent.',
    };
    console.error(Object.hasOwn(messages, e.code) ? messages[e.code] : 'Exercice interrompu. Vérifiez le stockage temporaire et ses droits.');
    process.exitCode = 1;
  }
  if (interruption) {
    console.error('Exercice interrompu.');
    process.exitCode = interruption;
  }
}
