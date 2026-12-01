import { cheminsDonnees } from '../chemins-donnees.js';
import { isAbsolute } from 'node:path';
import { creerCollecteur } from './collecte.js';

export const VARIANTES_FREEBOX = Object.freeze({
  'fibre-coupee': 'Le signal fibre de la Freebox est coupé.',
  'fibre-retablie': 'Le signal fibre de la Freebox est rétabli.',
  'firmware-disponible': 'Une mise à jour Freebox OS est disponible.',
  'firmware-a-jour': 'La Freebox ne signale plus de mise à jour.',
});

// Enrichit le relevé périodique existant, y compris quand la collecte système est simulée.
export function mesurerAvecFreebox({ env, envSources, dossierDonnees, mesurer, lire }) {
  const racine = env.SUPERVISION_RACINE || '/lecture/supervision';
  if (env.SUPERVISION_ACTIVE !== '1' || !isAbsolute(racine)) return mesurer;
  const collecter = mesurer ?? creerCollecteur({
    racine, racineSys: isAbsolute(env.DISQUES_SYS ?? '') ? env.DISQUES_SYS : null,
    interfaceReseau: env.SUPERVISION_INTERFACE, disque: env.SUPERVISION_DISQUE, volume: env.SUPERVISION_VOLUME,
    fichierEtat: cheminsDonnees(dossierDonnees).supervisionCompteurs,
  });
  return async (date) => {
    const [mesures, freebox] = await Promise.all([
      collecter(date),
      envSources.FREEBOX_URL && envSources.FREEBOX_APP_TOKEN ? Promise.resolve().then(lire).catch(() => null) : null,
    ]);
    return freebox ? { ...mesures, freebox } : mesures;
  };
}

export function incidentsFreebox(etats) {
  if (!etats) return [];
  return [
    ['freebox', etats.horsLigne, 'incident', 'retabli', 'La Freebox est indisponible.', 'La Freebox répond de nouveau.'],
    ['freebox:fibre', etats.fibreCoupee, 'fibre-coupee', 'fibre-retablie'],
    ['freebox:firmware', etats.miseAJour, 'firmware-disponible', 'firmware-a-jour'],
  ].filter(([, presente]) => typeof presente === 'boolean').map(([nom, presente, debut, fin, incident, retabli]) => ({
    nom, famille: 'freebox', presente, variante: presente ? debut : fin,
    incident: incident ?? VARIANTES_FREEBOX[debut], retabli: retabli ?? VARIANTES_FREEBOX[fin],
  }));
}
