import { dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { migrerVolume } from '../server/stockage/migration-volume.js';
import { IMAGE } from '../server/stockage/sauvegarde-volume.js';

process.umask(0o077);
const [archive, cle, image, ...reste] = process.argv.slice(2);
const volume = dossierDonneesConfigure(process.env, null);
try {
  if (!volume || !archive || !cle || !IMAGE.test(image) || reste.length || process.env.COFFRE_CLE) {
    console.error('Usage : DATA_DIR=<volume> node outils/migrer-volume.mjs <archive-neuve> <fichier-clé> <sha256:image-d’origine>');
    process.exitCode = 1;
  } else {
    const migre = await migrerVolume({ volume, archive, cle, image, cleCoffre: process.env.COFFRE_CLE_FICHIER });
    console.log(migre ? 'Rangement v1 publié.' : 'Le rangement v1 est déjà actif.');
  }
} catch (e) {
  const messages = {
    ENOSPC: 'Espace insuffisant pour la migration.',
    EEXIST: 'L’archive existe déjà. Choisissez un nouveau fichier.',
    COFFRE: 'La clé du coffre d’origine est requise.',
    SQLITE: 'Impossible de vérifier une base SQLite.',
    VOLUME: 'Le volume source a changé pendant la copie.',
  };
  console.error(Object.hasOwn(messages, e.code) ? messages[e.code] : (e.cause?.errcode === 5 ? 'Volume utilisé par un autre processus.' : 'Migration interrompue. Vérifiez le stockage et le marqueur avant de reprendre.'));
  process.exitCode = 1;
}
