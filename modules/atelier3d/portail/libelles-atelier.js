import { FAMILLES_CONSIGNE } from './consignes.js';

export const ACTIONS_CAMERA = { 'ouvrir-camera': 'Démarrage caméra', 'fermer-camera': 'Arrêt caméra' };
export const GESTIONS_FICHIER = {
  'renommer-fichier': 'Renommage Cloud', 'deplacer-fichier': 'Déplacement Cloud', 'supprimer-fichier': 'Suppression Cloud',
  'supprimer-fichier-imprimante': 'Suppression sur l’imprimante', 'renommer-imprimante': 'Renommage de l’imprimante',
  'lire-notifications': 'Notifications marquées comme lues', 'effacer-notifications': 'Notifications effacées',
};
export const RACINE = '/admin/api/prive/atelier3d/';
export const RECUPERER_CERTIFICATS = 'Récupérer les certificats';
export const RESULTATS_COMMANDES = {
  en_cours: 'En cours',
  acceptee: 'Reçue par Anycubic',
  rejetee: 'Non envoyée',
  incertaine: 'Résultat incertain',
};
export const SOURCES_LANCEMENT = {
  lancer: 'Cloud', 'lancer-interne': 'Stockage interne', 'lancer-usb': 'Clé USB', reimprimer: 'Historique Cloud',
};
export const NOMS_LANCEMENT = {
  lancer: 'Lancement Cloud', 'lancer-interne': 'Lancement depuis le stockage interne',
  'lancer-usb': 'Lancement depuis la clé USB', reimprimer: 'Réimpression Cloud',
};
export const ACTIONS_IMPRESSION = {
  pause: { phases: ['en_cours'], bouton: 'Mettre en pause', nom: 'Pause',
    question: 'Mettre l’impression en pause ?', confirmer: 'Confirmer la pause' },
  reprise: { phases: ['en_pause'], bouton: 'Reprendre', nom: 'Reprise',
    question: 'Reprendre l’impression ?', confirmer: 'Confirmer la reprise' },
  arreter: { phases: ['en_cours', 'en_pause', 'prechauffage', 'nivellement'], bouton: 'Arrêter', nom: 'Arrêt',
    question: 'Arrêter l’impression ?', confirmer: 'Arrêter l’impression', avertissement: 'Cette impression ne pourra pas reprendre.' },
};
// Séchage, remplacement automatique et configuration de bobine sont réversibles : envoi immédiat,
// le même bouton propose ensuite l’action inverse (#895). Seul le filament, qui chauffe et bouge, demande un bouton.
export const ACTIONS_SECHAGE = {
  secher: { bouton: 'Démarrer le séchage', question: 'Démarrer le séchage du boîtier ACE ?',
    confirmer: 'Démarrer le séchage', nom: 'Séchage ACE', resultat: 'séchage' },
  'arreter-sechage': { bouton: 'Arrêter le séchage', question: 'Arrêter le séchage du boîtier ACE ?',
    confirmer: 'Arrêter le séchage', nom: 'Arrêt du séchage ACE', resultat: 'fin du séchage' },
};
export const ACTIONS_FILAMENT = {
  charger: { bouton: 'Charger le filament', question: 'Charger le filament ?', nom: 'Chargement ACE', resultat: 'chargement' },
  decharger: { bouton: 'Décharger le filament', question: 'Décharger le filament ?', nom: 'Déchargement ACE',
    resultat: 'déchargement' },
};
export const ACTIONS_RELAIS = {
  'activer-relais': { bouton: 'Activer le remplacement automatique', nom: 'Activation du remplacement automatique',
    resultat: 'mise en service du remplacement automatique' },
  'desactiver-relais': { bouton: 'Désactiver le remplacement automatique', nom: 'Désactivation du remplacement automatique',
    resultat: 'désactivation du remplacement automatique' },
};
export const MODIFIER_BOBINE = 'modifier-bobine';
export const NOMS_CONSIGNE = Object.fromEntries(Object.entries(FAMILLES_CONSIGNE).map(([action, famille]) => [action, famille.titre]));
export const ACTIONS_ACE = { ...ACTIONS_SECHAGE, ...ACTIONS_FILAMENT, ...ACTIONS_RELAIS,
  [MODIFIER_BOBINE]: { bouton: 'Configurer la bobine', nom: 'Configuration ACE', resultat: 'configuration de la bobine' },
};
export const SAISIE_PLATEAU = 'PLATEAU DÉGAGÉ';
export const PHASES_FILAMENT = {
  attente: 'En attente d’un rapport de la machine.',
  en_cours: 'Mouvement du filament signalé par la machine.',
  termine: 'Fin du mouvement confirmée par la machine.',
  non_confirme: 'Fin du mouvement non confirmée. Vérifiez le trajet du filament sur la Kobra.',
  repos_retabli: 'Fin du mouvement non confirmée. La machine signale un trajet au repos.',
};
export const emplacementAdmis = v => Number.isInteger(v) && v >= 1 && v <= 4;
export const ETATS = {
  disponible: 'Catalogue Anycubic accessible.',
  detail_indisponible: 'Le catalogue répond. Le détail de la Kobra est indisponible.',
  compte_absent: 'Associez votre compte Anycubic pour afficher l’atelier.',
  session_refusee: 'Accès Anycubic refusé. Ouvrez Réglages, puis Compte Anycubic.',
  echange_limite: 'Anycubic limite temporairement les connexions.',
  materiel_client_absent: 'Le profil client Anycubic est absent du volume privé.',
  profil_invalide: 'Le profil client Anycubic est invalide.',
  kobra_introuvable: 'Aucune Kobra S1 trouvée dans ce compte.',
  kobra_ambigue: 'Plusieurs Kobra S1 sont disponibles. Choisissez une imprimante dans Réglages.',
  catalogue_refuse_51000: 'Anycubic refuse la lecture du catalogue (51000).',
  catalogue_indisponible: 'Le catalogue Anycubic est indisponible.',
  lecteur_indisponible: 'Le lecteur Cloud est indisponible.',
};
export const MACHINE = {
  au_repos: 'Au repos', en_cours: 'Impression en cours', en_pause: 'En pause',
  hors_ligne: 'Hors ligne', erreur: 'Erreur signalée',
  telechargement: 'Téléchargement du fichier', verification: 'Vérification',
  preparation: 'En préparation', prechauffage: 'Préchauffage', nivellement: 'Nivellement',
  tranchage: 'Tranchage', pause_en_cours: 'Mise en pause', reprise_en_cours: 'Reprise en cours',
  arret_en_cours: 'Arrêt en cours', arretee: 'Impression arrêtée', terminee: 'Impression terminée',
};
export const IMPRESSIONS = {
  preparation: 'En préparation', en_cours: 'En cours', terminee: 'Terminée', arretee: 'Arrêtée',
};
export const ERREURS_HISTORIQUE = {
  selection_indisponible: 'La sélection a changé. Actualisez le Résumé.',
  echange_limite: 'Anycubic limite les lectures. Réessayez dans quelques instants.',
  session_refusee: ETATS.session_refusee,
};
export const ACE = {
  inventaire_inconnu: 'Inventaire ACE inconnu.',
  inventaire_invalide: 'Inventaire ACE illisible.',
  kobra_sans_ace: 'Le détail de la Kobra ne signale aucun ACE.',
};
export const SOURCES = { cloud_catalogue: 'Catalogue HTTP Cloud', cloud_http: 'HTTP Cloud', cloud_mqtt: 'MQTT',
  projet_cloud: 'Réglage du fichier' };
export const FR = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
