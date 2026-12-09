import { performance } from 'node:perf_hooks';

const INTERVALLE = 300_000;
const EVENEMENTS = Object.freeze({
  mqtt_materiel_charge: '[DETAIL] Matériel MQTT chargé, connexion TLS à établir.',
  mqtt_materiel_absent: '[AVERTISSEMENT] Matériel MQTT absent.',
  mqtt_materiel_invalide: '[AVERTISSEMENT] Matériel MQTT illisible ou invalide.',
  mqtt_tls_refuse: '[AVERTISSEMENT] Échec TLS MQTT. Vérifiez le matériel client, la chaîne de confiance et l’horloge.',
  mqtt_tls_expire: '[AVERTISSEMENT] Certificat MQTT expiré. Vérifiez sa validité et l’horloge de l’hôte.',
  mqtt_tls_pas_encore_valide: '[AVERTISSEMENT] Certificat MQTT pas encore valide. Vérifiez sa date de début et l’horloge de l’hôte.',
  mqtt_tls_chaine: '[AVERTISSEMENT] Chaîne MQTT non reconnue. Vérifiez les certificats intermédiaires et l’autorité de confiance.',
  mqtt_tls_nom: '[AVERTISSEMENT] Identité du broker MQTT refusée. Vérifiez le nom certifié et le réglage du broker.',
  mqtt_broker_refuse: '[AVERTISSEMENT] Le broker MQTT a refusé la connexion ou les abonnements.',
  mqtt_connexion_indisponible: '[AVERTISSEMENT] Connexion MQTT indisponible.',
  mqtt_connecte: '[INFO] Abonnement MQTT établi.',
  mqtt_connexion_retablie: '[INFO] Abonnement MQTT rétabli.',
  mqtt_telemetrie_perdue: '[AVERTISSEMENT] Aucun rapport MQTT utile depuis cinq minutes pendant une impression.',
  mqtt_telemetrie_retablie: '[INFO] Rapports de télémétrie MQTT de nouveau reçus.',
  // Bilan de réception après l'abonnement (#807) : de quoi distinguer, sur la vraie imprimante, une réception
  // coupée (aucun message, même en réponse à la demande d'état) d'un format de rapport non reconnu.
  mqtt_abonnement_partiel: '[AVERTISSEMENT] Le broker MQTT a refusé une partie des abonnements.',
  mqtt_sonde_envoyee: '[INFO] Demande d’état envoyée à l’imprimante ; sa réponse est attendue par MQTT.',
  mqtt_sonde_refusee: '[AVERTISSEMENT] Demande d’état refusée ou restée sans réponse du Cloud.',
  mqtt_premier_message: '[INFO] Premier message MQTT reçu depuis l’abonnement.',
  mqtt_premier_releve: '[INFO] Premier relevé MQTT reconnu depuis l’abonnement.',
  mqtt_aucun_message: '[AVERTISSEMENT] Aucun message MQTT reçu 90 s après l’abonnement.',
  mqtt_messages_ecartes: '[AVERTISSEMENT] Messages MQTT reçus, mais tous écartés (anciens, trop grands ou illisibles).',
  mqtt_messages_non_reconnus: '[AVERTISSEMENT] Messages MQTT reçus, mais aucun reconnu comme relevé.',
  lecteur_indisponible: '[AVERTISSEMENT] Lecteur Cloud indisponible.',
  python_trop_ancien: '[ERREUR] Le lecteur Cloud exige Python 3.11 ou plus récent. Vérifiez ATELIER3D_PYTHON.',
  coffre_materiel_indisponible: '[AVERTISSEMENT] Matériel client indisponible dans le coffre.',
  camera_injoignable: '[AVERTISSEMENT] Caméra de l’imprimante injoignable : aucune image dans le délai.',
  camera_sans_image: '[AVERTISSEMENT] Caméra de l’imprimante connectée, mais aucune image reçue.',
  camera_ouverture_impossible: '[AVERTISSEMENT] Session vidéo de l’imprimante impossible à ouvrir.',
  camera_interrompue: '[AVERTISSEMENT] Vidéo de l’imprimante interrompue.',
  camera_indisponible: '[AVERTISSEMENT] Lecteur vidéo de la caméra non chargé dans le navigateur.',
  // Ouverture pas à pas (#892). Le lecteur Python peut ajouter une durée en millisecondes, rien d’autre.
  camera_demande_envoyee: '[INFO] Caméra : demande d’ouverture envoyée au Cloud Anycubic.',
  camera_session_recue: '[INFO] Caméra : accès vidéo reçus du Cloud.',
  camera_uid_imprimante_absent: '[INFO] Caméra : le Cloud n’a pas donné le numéro vidéo de l’imprimante ; la première vidéo du canal sera affichée.',
  camera_demande_refusee: '[AVERTISSEMENT] Caméra : le Cloud a refusé la demande d’ouverture.',
  camera_reponse_inexploitable: '[AVERTISSEMENT] Caméra : réponse du Cloud sans accès vidéo exploitables.',
  camera_cloud_muet: '[AVERTISSEMENT] Caméra : aucune réponse du Cloud à la demande d’ouverture dans le délai.',
  camera_demande_impossible: '[AVERTISSEMENT] Caméra : demande d’ouverture non envoyée (connexion au Cloud ou limite de requêtes).',
  camera_etape_acquittee: '[INFO] Caméra : demande acquittée par l’imprimante.',
  camera_etape_initialisee: '[INFO] Caméra : vidéo initialisée par l’imprimante.',
  camera_etape_canal_rejoint: '[INFO] Caméra : l’imprimante a rejoint le canal vidéo.',
  camera_etape_envoi_demarre: '[INFO] Caméra : l’imprimante envoie la vidéo.',
  camera_etape_envoi_arrete: '[INFO] Caméra : l’imprimante a arrêté l’envoi de la vidéo.',
  camera_etape_initialisation_echouee: '[AVERTISSEMENT] Caméra : l’imprimante n’a pas pu préparer la vidéo.',
  camera_etape_capture_echouee: '[AVERTISSEMENT] Caméra : la capture vidéo a échoué côté imprimante.',
  camera_etape_autre_demande: '[AVERTISSEMENT] Caméra : étape vidéo reçue de l’imprimante pour une autre demande que celle en cours.',
  camera_imprimante_muette: '[AVERTISSEMENT] Caméra : aucune étape de démarrage reçue de l’imprimante par MQTT 15 s après la demande.',
  camera_fermeture_confirmee: '[INFO] Caméra : arrêt de la vidéo confirmé par le Cloud.',
  camera_fermeture_incertaine: '[AVERTISSEMENT] Caméra : arrêt de la vidéo non confirmé par le Cloud.',
});
// Chaque ouverture est déjà limitée à une toutes les 10 s par le lecteur : ses étapes ne sont pas regroupées sur 5 min.
const INTERVALLE_CAMERA = 5_000;

export function creerJournalAtelier(journal, { detail = false, publier, horloge = () => performance.now() } = {}) {
  const derniereEmission = new Map();
  let connexion = 'initiale';
  function noter(entree) {
    // Seule une durée en millisecondes (6 chiffres au plus) peut suivre un code de caméra.
    const mesure = /^(camera_[a-z_]+):([0-9]{1,6})$/.exec(entree);
    let code = mesure ? mesure[1] : entree;
    const duree = mesure?.[2];
    if (!Object.hasOwn(EVENEMENTS, code) || code === 'mqtt_connexion_retablie') return;
    if (code === 'mqtt_connecte') {
      if (connexion === 'en_ligne') return;
      if (connexion === 'en_panne') code = 'mqtt_connexion_retablie';
      connexion = 'en_ligne';
    } else if (code.startsWith('mqtt_tls_') || code === 'mqtt_connexion_indisponible' || code === 'mqtt_broker_refuse') {
      connexion = 'en_panne';
    }
    const message = EVENEMENTS[code] + (duree === undefined ? '' : ` (${(Number(duree) / 1000).toFixed(1)} s après la demande)`);
    if (!detail && message.startsWith('[DETAIL]')) return;
    const instant = horloge();
    if (instant - (derniereEmission.get(code) ?? -Infinity) < (code.startsWith('camera_') ? INTERVALLE_CAMERA : INTERVALLE)) return;
    derniereEmission.set(code, instant);
    if (publier) {
      const finNiveau = message.indexOf(']');
      publier(code, message.slice(1, finNiveau), message.slice(finNiveau + 2));
    } else journal(`[atelier3d] ${message} (${code})`);
  }

  return { noter, lire(flux) {
    const prefixe = 'atelier:';
    const tailleMax = 80;
    let ligne = '';
    let ignorer = false;
    flux.setEncoding('utf8');
    flux.on('error', () => noter('lecteur_indisponible'));
    flux.on('data', bloc => {
      const segments = bloc.split('\n');
      for (const [index, segment] of segments.entries()) {
        if (!ignorer && ligne.length + segment.length <= tailleMax) ligne += segment;
        else ignorer = true;
        if (index === segments.length - 1) break;
        if (!ignorer && ligne.startsWith(prefixe)) noter(ligne.slice(prefixe.length));
        ligne = '';
        ignorer = false;
      }
    });
    return flux;
  } };
}
