import { join } from 'node:path';
import { DOSSIER_MIGRATION, MARQUEUR_STOCKAGE, VERSION_STOCKAGE } from '../chemins-donnees.js';
import { lireSourcePrivee } from './reprise-coffre.js';

export const PREFIXE_PREPARATION = 'preparation-auto-';

export function estPreparationAutomatique(volume, generation) {
  const fichier = join(volume, DOSSIER_MIGRATION, PREFIXE_PREPARATION + generation, MARQUEUR_STOCKAGE);
  try {
    const contenu = lireSourcePrivee(volume, fichier, 256);
    if (!contenu) return false;
    const marqueur = JSON.parse(contenu);
    return marqueur?.version === VERSION_STOCKAGE && marqueur.generation === generation && marqueur.automatique === true;
  } catch { return false; }
}
