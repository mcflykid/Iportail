// Libellés de l’état de connexion Anycubic (Réglages › Avancé) et la ligne de synthèse affichée en surface.
export const MQTT = {
  mqtt_connecte: 'Télémétrie MQTT connectée.',
  mqtt_refuse: 'Connexion MQTT refusée.',
  mqtt_indisponible: 'Télémétrie MQTT indisponible.',
  mqtt_certificats_absents: 'Certificats MQTT absents.',
  mqtt_certificats_invalides: 'Certificats MQTT illisibles ou invalides.',
  mqtt_connexion: 'Connexion MQTT en cours.',
};
export const FLUX = {
  actif: 'Relevés MQTT reçus.',
  attente: 'En attente des relevés MQTT de l’impression.',
  muet: 'Flux MQTT muet depuis au moins 5 min pendant l’impression.',
  repos: 'Imprimante au repos. Des relevés MQTT peuvent manquer.',
  pause: 'Impression en pause. Des relevés MQTT peuvent manquer.',
  hors_ligne: 'Imprimante hors ligne.',
  inconnu: 'État de l’imprimante inconnu. Silence MQTT non qualifié.',
};
export const TLS = { absents: 'Absents', invalides: 'Illisibles ou invalides', charges: 'Chargés' };
export const COMPTE = { absent: 'À associer', refuse: 'Session refusée', session_obtenue: 'Session obtenue' };
export const BROKER = {
  mqtt_connecte: 'Abonnement accepté',
  mqtt_refuse: 'Connexion ou abonnement refusé',
  mqtt_indisponible: 'Injoignable ou déconnecté',
  mqtt_certificats_absents: 'En attente des certificats',
  mqtt_certificats_invalides: 'En attente de certificats valides',
  mqtt_connexion: 'Connexion en cours',
};

// Une seule ligne compréhensible : la connexion est bonne quand le compte, les certificats et l’abonnement répondent.
export function resumerConnexion(resultat) {
  const etapes = resultat?.connexion;
  if (!resultat) return 'Connexion : état indisponible';
  if (!etapes) return 'Connexion : non vérifiée';
  if (etapes?.compte === 'session_obtenue' && etapes?.certificats === 'charges' && resultat.mqtt === 'mqtt_connecte') {
    return 'Connexion : bonne';
  }
  if (etapes?.compte !== 'session_obtenue') return 'Connexion : compte Anycubic à vérifier';
  return 'Connexion : à vérifier (' + (BROKER[resultat.mqtt] ?? 'suivi en direct non connecté').toLowerCase() + ')';
}
