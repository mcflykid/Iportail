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
  lecteur_indisponible: '[AVERTISSEMENT] Lecteur Cloud indisponible.',
  python_trop_ancien: '[ERREUR] Le lecteur Cloud exige Python 3.11 ou plus récent. Vérifiez ATELIER3D_PYTHON.',
  coffre_materiel_indisponible: '[AVERTISSEMENT] Matériel client indisponible dans le coffre.',
  camera_injoignable: '[AVERTISSEMENT] Caméra de l’imprimante injoignable : aucune image dans le délai.',
  camera_sans_image: '[AVERTISSEMENT] Caméra de l’imprimante connectée, mais aucune image reçue.',
  camera_ouverture_impossible: '[AVERTISSEMENT] Session vidéo de l’imprimante impossible à ouvrir.',
  camera_interrompue: '[AVERTISSEMENT] Vidéo de l’imprimante interrompue.',
  camera_indisponible: '[AVERTISSEMENT] Lecteur vidéo de la caméra non chargé dans le navigateur.',
});

export function creerJournalAtelier(journal, { detail = false, publier, horloge = () => performance.now() } = {}) {
  const derniereEmission = new Map();
  let connexion = 'initiale';
  function noter(code) {
    if (!Object.hasOwn(EVENEMENTS, code) || code === 'mqtt_connexion_retablie') return;
    if (code === 'mqtt_connecte') {
      if (connexion === 'en_ligne') return;
      if (connexion === 'en_panne') code = 'mqtt_connexion_retablie';
      connexion = 'en_ligne';
    } else if (code.startsWith('mqtt_tls_') || code === 'mqtt_connexion_indisponible' || code === 'mqtt_broker_refuse') {
      connexion = 'en_panne';
    }
    const message = EVENEMENTS[code];
    if (!detail && message.startsWith('[DETAIL]')) return;
    const instant = horloge();
    if (instant - (derniereEmission.get(code) ?? -Infinity) < INTERVALLE) return;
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
