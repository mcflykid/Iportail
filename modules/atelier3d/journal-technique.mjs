import { performance } from 'node:perf_hooks';

const INTERVALLE = 300_000;
const EVENEMENTS = Object.freeze({
  mqtt_materiel_charge: '[DETAIL] Matériel MQTT chargé, connexion TLS à établir.',
  mqtt_materiel_absent: '[AVERTISSEMENT] Matériel MQTT absent.',
  mqtt_materiel_invalide: '[AVERTISSEMENT] Matériel MQTT illisible ou invalide.',
  mqtt_tls_refuse: '[AVERTISSEMENT] Échec de la négociation TLS avec le broker MQTT.',
  mqtt_broker_refuse: '[AVERTISSEMENT] Le broker MQTT a refusé la connexion ou les abonnements.',
  mqtt_connexion_indisponible: '[AVERTISSEMENT] Connexion MQTT indisponible.',
  mqtt_connecte: '[INFO] Abonnement MQTT établi.',
  mqtt_telemetrie_perdue: '[AVERTISSEMENT] Aucun rapport MQTT utile depuis cinq minutes pendant une impression.',
  mqtt_telemetrie_retablie: '[INFO] Rapports de télémétrie MQTT de nouveau reçus.',
  lecteur_indisponible: '[AVERTISSEMENT] Lecteur Cloud indisponible.',
  coffre_materiel_indisponible: '[AVERTISSEMENT] Matériel client indisponible dans le coffre.',
});

export function creerJournalAtelier(journal, { detail = false, horloge = () => performance.now() } = {}) {
  const derniereEmission = new Map();
  function noter(code) {
    if (!Object.hasOwn(EVENEMENTS, code)) return;
    const message = EVENEMENTS[code];
    if (!detail && message.startsWith('[DETAIL]')) return;
    const instant = horloge();
    if (instant - (derniereEmission.get(code) ?? -Infinity) < INTERVALLE) return;
    derniereEmission.set(code, instant);
    journal(`[atelier3d] ${message} (${code})`);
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
