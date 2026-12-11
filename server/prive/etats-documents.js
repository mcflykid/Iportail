// Les deux états du service de documents gardent leur emplacement historique et leur format de sauvegarde.
// L’interface d’un état ne prend aucun chemin ni aucune clé de coffre en argument.
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { cheminsDonnees } from '../chemins-donnees.js';
import { ecrireJsonDurable } from '../stockage/json-documents.js';
import { CLE_REGLAGES_FICHIERS, CLE_PARTAGES_FICHIERS, ecrireEtatFichiers, lireEtatFichiers, LIMITE_FICHIERS_PRIVES } from './fichiers-coffre.js';

async function lireFichier(chemin) {
  let fichier;
  try {
    fichier = await open(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await fichier.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size > LIMITE_FICHIERS_PRIVES) throw new Error('État des documents invalide.');
    const tampon = Buffer.alloc(info.size + 1);
    const { bytesRead } = await fichier.read(tampon, 0, tampon.length, 0);
    if (bytesRead !== info.size) throw new Error('État des documents modifié.');
    return JSON.parse(tampon.subarray(0, bytesRead).toString('utf8'));
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  finally { await fichier?.close(); }
}

// Sous Linux, chaque ouverture reste ancrée au descripteur du parent déjà vérifié jusqu’à la fin de l’opération.
async function avecFichier(dossier, cible, action) {
  const segments = relative(dossier, dirname(cible)).split(sep).filter(Boolean);
  const ouverts = [];
  let chemin = dossier;
  try {
    for (const nom of ['', ...segments]) {
      chemin = join(chemin, nom);
      const parent = await open(chemin, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      ouverts.push(parent);
      if (process.platform === 'linux') chemin = '/proc/self/fd/' + parent.fd;
    }
    return await action(join(chemin, basename(cible)));
  } finally { for (const parent of ouverts.reverse()) await parent.close(); }
}

export function etatsDocuments(dossier, { reglages, partages } = {}) {
  if (!dossier) return {};
  const chemins = cheminsDonnees(dossier);
  function etat(cle, fichier, coffre) {
    const revision = () => coffre?.lire(cle);
    return Object.freeze({
      chiffre: Boolean(coffre), revision,
      async lire() {
        if (!coffre) {
          try { return await avecFichier(dossier, fichier, lireFichier); }
          catch (e) { if (e.code !== 'ENOENT') throw e; return; }
        }
        const valeur = revision();
        if (valeur === undefined) return;
        const donnees = lireEtatFichiers(cle, valeur);
        if (!donnees) throw new Error('État des documents invalide.');
        return donnees;
      },
      async ecrire(valeur, avant) {
        if (Buffer.byteLength(JSON.stringify(valeur)) > LIMITE_FICHIERS_PRIVES) throw new Error('État des documents trop volumineux.');
        if (!coffre) return avecFichier(dossier, fichier, chemin => ecrireJsonDurable(chemin, valeur));
        if (revision() !== avant) throw Object.assign(new Error('Réglages modifiés. Réessayez.'), { statut: 409 });
        ecrireEtatFichiers(coffre, dossier, cle, valeur);
      },
    });
  }
  return { reglages: etat(CLE_REGLAGES_FICHIERS, chemins.fichiersReglages, reglages),
    partages: etat(CLE_PARTAGES_FICHIERS, chemins.fichiersPartages, partages) };
}
