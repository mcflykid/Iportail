import { ACTIONS_AXES, ACTIONS_CONSIGNE, ACTIONS_FILAMENT, ACTIONS_REGLAGE_ACE, LANCEMENTS } from './commandes.mjs';
import { SDK_AGORA, VISIONNEUSE_AGORA } from './camera-agora.mjs';

export const PRE = '/admin/api/prive/atelier3d/';
export const APERCUS = new Set(['apercu-impression', 'fichiers-cloud/apercu']);
export const FICHIERS_IMPRIMANTE = 'fichiers-imprimante';
export const APERCU_IMPRIMANTE = FICHIERS_IMPRIMANTE + '/apercu';
export const SOURCES_IMPRIMANTE = new Set(['interne', 'usb']);
export const PREPARER_SUPPRESSION_IMPRIMANTE = FICHIERS_IMPRIMANTE + '/supprimer/preparer';
export const CONFIRMER_SUPPRESSION_IMPRIMANTE = FICHIERS_IMPRIMANTE + '/supprimer/confirmer';
// Renommage de l’imprimante dans le compte : préparation relue côté lecteur, puis confirmation par ticket.
export const PREPARER_RENOMMAGE = 'imprimante/renommer/preparer';
export const CONFIRMER_RENOMMAGE = 'imprimante/renommer';
export const TELECHARGER = 'fichiers-cloud/telechargement';
export const ENVOYER = 'fichiers-cloud/envoi';
export const ORIGINAUX = 'historique/originaux';
export const LIRE_ORIGINAL = ORIGINAUX + '/telechargement';
export const DEPOSER_ORIGINAL = ORIGINAUX + '/depot';
export const RETIRER_ORIGINAL = ORIGINAUX + '/retirer';
// Diagnostic en lecture seule ; démarrer la capture ne touche qu’à la mémoire du lecteur, jamais à l’imprimante.
export const DIAGNOSTIC = 'diagnostic';
export const CAPTURE_DIAGNOSTIC = DIAGNOSTIC + '/capture';
// Notes de version du micrologiciel : lecture seule, jamais d'installation ni d'écriture vers la machine.
export const MICROLOGICIEL = 'micrologiciel';
export const ENTRETIEN = 'entretien';
export const MODIFIER_ENTRETIEN = ENTRETIEN + '/modifier';
export const TAILLE_CARNET = 2 * 1024 * 1024 + 32 * 1024;
export const ACTIONS_CAMERA = new Set(['camera/ouvrir', 'camera/presence', 'camera/fermer', 'camera/diagnostic', 'camera/echec']);
// Échecs du direct signalés par le navigateur : un code fixe part au journal, sans adresse ni jeton (#875).
export const ECHECS_CAMERA = new Set(['injoignable', 'sans_image', 'ouverture_impossible', 'interrompue', 'indisponible']);
export const ETATS_CAMERA = new Set(['ouverte', 'fermee', 'occupee', 'indisponible', 'arret_en_cours', 'journal_indisponible']);
export const GESTION_FICHIERS = new Map([
  ['fichiers-cloud/gestion/preparer', new Map([['renommer', 'nom'], ['deplacer', 'destination'], ['supprimer', null]])],
  ['fichiers-cloud/gestion/confirmer', null],
]);
export const ETATS_GESTION = new Set(['acceptee', 'rejetee', 'occupee', 'incertaine', 'journal_indisponible']);
export const ETATS_FICHIER_LOT = new Set([...ETATS_GESTION, 'non_envoyee']);
export const TAILLE_LOT_FICHIERS = 4;
export function referenceFichier(valeur) {
  return typeof valeur === 'string' && /^[a-f0-9]{32}$/.test(valeur);
}
export function selectionFichiersAdmise(references) {
  return Array.isArray(references) && references.length >= 2 && references.length <= TAILLE_LOT_FICHIERS &&
    references.every(referenceFichier) && new Set(references).size === references.length;
}
// Boîte de notifications du compte (#227) : lecture privée, écritures soumises à l’interrupteur des commandes.
export const NOTIFICATIONS = 'notifications';
export const ECRITURES_NOTIFICATIONS = new Set(['notifications/lire', 'notifications/effacer/preparer', 'notifications/effacer']);
export const ETATS_NOTIFICATIONS = new Set(['acceptee', 'rejetee', 'occupee', 'incertaine', 'partielle', 'journal_indisponible']);
const MAX_CLES_NOTIFICATIONS = 100;
export function clesNotificationsAdmises(cles) {
  return Array.isArray(cles) && cles.length >= 1 && cles.length <= MAX_CLES_NOTIFICATIONS &&
    cles.every(referenceFichier) && new Set(cles).size === cles.length;
}
export const LIMITE_ENVOI = 100 * 1024 * 1024;
export const RESULTATS_ENVOI = new Set(['indexe', 'refuse', 'incertain', 'quota_indisponible']);
export const LIMITE_TELECHARGEMENT = 128 * 1024 * 1024;
export const LECTURES = new Set(['etat', 'historique', 'historique/detail', 'tendances', 'tendances/export.csv', 'filaments', 'fichiers-cloud',
  'ace/reglages', FICHIERS_IMPRIMANTE, APERCU_IMPRIMANTE, ...APERCUS, TELECHARGER, VISIONNEUSE_AGORA, SDK_AGORA,
  ENTRETIEN, ORIGINAUX, LIRE_ORIGINAL, 'micrologiciel/progression', 'camera/timelapses', 'commandes/journal', NOTIFICATIONS, DIAGNOSTIC, MICROLOGICIEL].map(action => PRE + action));
export const PREPARATIONS = new Map([
  ['commandes/pause/preparer', 'pause'],
  ['commandes/reprise/preparer', 'reprise'],
  ['commandes/arreter/preparer', 'arreter'],
  ...[...LANCEMENTS].map(action => ['commandes/' + action + '/preparer', action]),
  ...[...ACTIONS_AXES, ...ACTIONS_REGLAGE_ACE, ...ACTIONS_FILAMENT, ...ACTIONS_CONSIGNE].map(action => ['commandes/' + action + '/preparer', action]),
]);
export const ECRITURES = new Set(['compte', 'reconnexion', 'imprimante', 'certificats', 'filaments/modifier', 'ace/reglages/modifier', ENVOYER,
  PREPARER_SUPPRESSION_IMPRIMANTE, CONFIRMER_SUPPRESSION_IMPRIMANTE, PREPARER_RENOMMAGE, CONFIRMER_RENOMMAGE, ...ACTIONS_CAMERA, ...GESTION_FICHIERS.keys(), 'commandes/confirmer',
  MODIFIER_ENTRETIEN, DEPOSER_ORIGINAL, RETIRER_ORIGINAL, CAPTURE_DIAGNOSTIC,
  FICHIERS_IMPRIMANTE, APERCU_IMPRIMANTE, 'historique/note', ...PREPARATIONS.keys(),
  ...ECRITURES_NOTIFICATIONS].map(action => PRE + action));
export const cache = { 'Cache-Control': 'private, no-store' };
export const ACTIONS_COMPTE = new Set(['compte', 'reconnexion', 'dissociation']);
ECRITURES.add(PRE + 'dissociation');
ECRITURES.add(PRE + 'appareil/actualiser');
ECRITURES.add(PRE + 'appareil/lire-ia');
ECRITURES.add(PRE + 'apercu-impression/actualiser');
