import { FORMATS_WIDGETS } from './formats-widgets.js';

const petit = [2, 2], moyen = [4, 2], grand = [4, 4];
export const FORMATS_APPAREILS_SIGNEES = Object.freeze({
  freebox: [petit, moyen, grand],
  playstation: [moyen],   // décision du propriétaire (25 novembre 2026) : PlayStation n'existe plus qu'en format moyen (4 × 2)
  xbox: [petit, moyen, grand, [4, 6]],
  enedis: [petit, moyen, grand],   // consommation électrique (26 novembre 2026)
  synology: [moyen],   // baies du Synology : plus de Petit (2 × 2), demande du propriétaire du 26/11/2026
});

export const NOMS_SERVEURS = Object.freeze({ nexus: 'Serveur', synology: 'Synology DS1813+', freebox: 'Freebox Delta' });
const large = [6, 4];

export const VARIANTES_WIDGETS = Object.freeze({
  horloge: {
    analogique: { nom: 'Cadran clair', tailles: [petit] },
    'analogique-sombre': { nom: 'Cadran sombre', tailles: [petit] },
    numerique: { nom: 'Horloge numérique', tailles: [petit] },   // pas de format moyen (décision du propriétaire, 25 novembre 2026)
    ville: { nom: 'Heure d’une ville', tailles: [petit] },   // pas de format moyen (décision du propriétaire, 25 novembre 2026)
    mondiale: { nom: 'Horloge mondiale', tailles: [moyen, grand] },
  },
  meteo: {
    actuelle: { nom: 'Conditions actuelles', tailles: [petit, moyen] },
    heures: { nom: 'Prévisions horaires', tailles: [moyen] },
    jours: { nom: 'Prévisions sur 5 jours', tailles: [grand] },
  },
  'prive-serveur': {
    'nexus-resume': { machine: 'nexus', nom: 'Résumé', tailles: [petit, moyen, grand] },
    'nexus-disques': { machine: 'nexus', nom: 'Disques', tailles: [grand, large] },
    'nexus-thermique': { machine: 'nexus', nom: 'Température et ventilation', tailles: [moyen, grand] },
    'nexus-reseau': { machine: 'nexus', nom: 'Réseau', tailles: [moyen, grand] },
    'synology-resume': { machine: 'synology', nom: 'Résumé', tailles: [petit, moyen, grand] },
    'synology-volumes': { machine: 'synology', nom: 'Volumes', tailles: [moyen, grand, large] },
    'synology-disques': { machine: 'synology', nom: 'Disques', tailles: [grand, large] },
    'synology-sante': { machine: 'synology', nom: 'Santé', tailles: [moyen, grand] },
    'freebox-debits': { machine: 'freebox', nom: 'Débits', tailles: [moyen, grand] },
    'freebox-thermique': { machine: 'freebox', nom: 'Températures et ventilateurs', tailles: [moyen, grand] },
    'freebox-stockage': { machine: 'freebox', nom: 'Stockage et appels', tailles: [petit, moyen, grand] },
    'freebox-appareils': { machine: 'freebox', nom: 'Appareils', tailles: [petit, moyen, grand] },
  },
  // Électricité : des lectures distinctes pour la courbe, les coûts et les comparaisons.
  'prive-appareil': {
    'enedis-resume': { appareil: 'enedis', nom: 'Consommation', tailles: [petit, moyen, grand] },
    'enedis-courbe': { appareil: 'enedis', nom: 'Hier / aujourd’hui', tailles: [moyen, grand] },
    'enedis-historique': { appareil: 'enedis', nom: 'Tendance', tailles: [moyen, grand] },
    'enedis-cout': { appareil: 'enedis', nom: 'Coût', tailles: [petit, moyen, grand] },
    'enedis-hchp': { appareil: 'enedis', nom: 'Heures creuses / pleines', tailles: [moyen] },
    'enedis-comparaison-12m': { appareil: 'enedis', nom: '12 mois glissants', tailles: [moyen, grand] },
    'enedis-comparaison-mois': { appareil: 'enedis', nom: 'Ce mois / l’an dernier', tailles: [moyen] },
    'enedis-taxes': { appareil: 'enedis', nom: 'Taxes estimées', tailles: [moyen, grand] },
  },
  disques: {
    nexus: { nom: 'Disques du serveur', tailles: FORMATS_WIDGETS.disques },
    synology: { nom: 'Disques Synology', tailles: [moyen] },   // plus de Petit (2 × 2) depuis le 26/11/2026
  },
});

export function varianteWidget(type, variante) {
  const variantes = VARIANTES_WIDGETS[type];
  return variantes && Object.hasOwn(variantes, variante) ? variantes[variante] : undefined;
}

export const FUSEAU_DEFAUT = 'Europe/Paris';
export const VILLES_DEFAUT = Object.freeze([FUSEAU_DEFAUT, 'America/New_York', 'Asia/Tokyo']);
export const villeDuFuseau = (fuseau) => fuseau.split('/').at(-1).replaceAll('_', ' ');
