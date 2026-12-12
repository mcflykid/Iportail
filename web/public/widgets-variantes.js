import { mesuresConsommation } from './maison-energie.js';
import { FORMATS_WIDGETS } from './formats-widgets.js';

const petit = [2, 2], moyen = [4, 2], grand = [4, 4];
export const FORMATS_APPAREILS_SIGNEES = Object.freeze({
  freebox: [petit, moyen, grand],
  playstation: [moyen],   // décision du propriétaire (25 novembre 2026) : PlayStation n'existe plus qu'en format moyen (4 × 2)
  xbox: [petit, moyen, grand, [4, 6]],
  enedis: [petit, moyen, grand],   // consommation électrique (26 novembre 2026)
  synology: [moyen],   // baies du Synology : plus de Petit (2 × 2), demande du propriétaire du 26/11/2026
});

export const NOMS_SERVEURS = Object.freeze({ nexus: 'Serveur', synology: 'Synology', freebox: 'Freebox' });
const large = [6, 4];

export const VARIANTES_WIDGETS = Object.freeze({
  actualites: { sujet: { nom: 'Sujet', tailles: FORMATS_WIDGETS.actualites } },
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
  'prive-appareil': {
    'synology-resume': { appareil: 'synology', nom: 'Résumé', tailles: [petit, moyen, grand] },
    'synology-volumes': { appareil: 'synology', nom: 'Volumes', tailles: [moyen, grand, large] },
    'synology-disques': { appareil: 'synology', nom: 'Disques', tailles: [grand, large] },
    'synology-sante': { appareil: 'synology', nom: 'Santé', tailles: [moyen, grand] },
    'freebox-debits': { appareil: 'freebox', nom: 'Débits', tailles: [moyen, grand] },
    'freebox-thermique': { appareil: 'freebox', nom: 'Températures et ventilateurs', tailles: [moyen, grand] },
    'freebox-stockage': { appareil: 'freebox', nom: 'Stockage et appels', tailles: [petit, moyen, grand] },
    'freebox-appareils': { appareil: 'freebox', nom: 'Appareils', tailles: [petit, moyen, grand] },
    'enedis-resume': { appareil: 'enedis', nom: 'Consommation', tailles: [petit, moyen, grand] },
    'enedis-courbe': { appareil: 'enedis', nom: 'Puissance', tailles: [moyen, grand],
      description: 'La puissance utilisée au fil de la journée, en kW : utile pour repérer les pointes.' },
    'enedis-heures': { appareil: 'enedis', nom: 'Heure par heure', tailles: [moyen, grand],
      description: 'Ce que vous avez consommé chaque heure du dernier jour relevé, en kWh, avec les heures creuses et l’heure la plus chargée.' },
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
    smart: { nom: 'Santé des disques', tailles: [petit, moyen] },   // santé SMART, widget privé (#753)
  },
});

export function configurationVarianteValide(type, { variante, sujet }) {
  if (typeof variante !== 'string' || !varianteWidget(type, variante)) return false;
  if (type !== 'actualites' || variante !== 'sujet' || sujet === undefined) return true;
  return typeof sujet === 'string' && /^(?:source:[1-9]\d{0,8}|categorie:.{1,100})$/.test(sujet);
}

export function sujetsActualites({ categories = [], sources = [] }) {
  return [...categories.map(nom => ['categorie:' + nom, nom]), ...sources.map(s => ['source:' + s.id, s.titre])];
}

export function varianteWidget(type, variante) {
  const variantes = VARIANTES_WIDGETS[type];
  return variantes && Object.hasOwn(variantes, variante) ? variantes[variante] : undefined;
}

export const FUSEAU_DEFAUT = 'Europe/Paris';
export const VILLES_DEFAUT = Object.freeze([FUSEAU_DEFAUT, 'America/New_York', 'Asia/Tokyo']);
export const villeDuFuseau = (fuseau) => fuseau.split('/').at(-1).replaceAll('_', ' ');

export function widgetPropose(type, energieMaison) {
  return type !== 'prive-consommation' || mesuresConsommation(energieMaison).length > 0;
}

const titresFixes = {
  'media-recents': ['Plex - Ajouts récents', 'Ajouts récents Plex'],
  'media-livres': ['Kavita - Ajouts récents', 'Ajouts récents Kavita'],
  musique: ['Musique - Ajouts récents', 'Musique', 'Ajouts récents Musique'],
  'media-historique': ['Plex - Activité', 'Activité Plex'],
  lecture: ['Plex - Diffusion', 'Plex', 'En cours sur Plex'],
  'media-classement': ['Plex - Classement annuel', 'Classement annuel'],
  sorties: ['Plex - Prochaines sorties', 'Sorties', 'Prochaines sorties'],
  actualites: ['Actualités - À la une', 'Actualités', 'À la une'],
  'prive-stats-freebox': ['Freebox - Débits', 'Débits Freebox', 'Freebox · Débits'],
};
const titresMachine = {
  'prive-stats-cpu': ['Utilisation CPU', 'CPU', 'CPU du serveur', 'Statistiques CPU'],
  'prive-stats-memoire': ['Utilisation RAM', 'RAM', 'Mémoire du serveur', 'Mémoire'],
  'prive-stats-reseau': ['Utilisation LAN', 'LAN', 'Réseau du serveur', 'Statistiques réseau'],
  'prive-stats-disques': ['E/S des disques', 'Disque E/S', 'Disque', 'Disques', 'Statistiques disques'],
  'prive-stats-temperatures': ['Température des disques', 'Disque température', 'Température', 'Températures', 'Températures du serveur', 'Statistiques températures'],
  'prive-stats-temperature-cpu': ['Température CPU'],
  'prive-conteneurs-sante': ['Conteneurs', 'Docker', 'DOCKER', 'Santé des conteneurs'],
  disques: ['État des disques', 'Disques', 'Disques du serveur', 'Disques Synology'],
};

// Ne jamais réécrire un nom personnalisé ni la disposition enregistrée.
export function titreWidget({ type, label, config = {} }, nomServeur) {
  const nom = (label?.trim() || '').replace(/^Débits Freebox · (24 h|7 jours|30 jours)$/, 'Débits Freebox');
  const fixes = titresFixes[type], machine = titresMachine[type];
  let texte = nom;
  if (fixes && (!nom || fixes.includes(nom))) texte = fixes[0];
  if (machine) {
    const [ancien, hote] = nom.split(/ · | - Serveur /);
    if (!nom || machine.includes(ancien) || nom === 'Serveur - ' + machine[0]) {
      const source = (hote !== 'Serveur' && hote) || nomServeur?.trim() || (config.source === 'synology' || nom === 'Disques Synology' ? NOMS_SERVEURS.synology : 'Serveur');
      texte = source + ' - ' + machine[0];
    }
  }
  const v = config.variante;
  const modele = varianteWidget('prive-appareil', v);
  if (modele && ['prive-appareil', 'prive-serveur'].includes(type)) {
    const source = modele.appareil === 'enedis' ? 'Enedis' : NOMS_SERVEURS[modele.appareil];
    if (source && (!nom || [modele.nom, source, 'Électricité', source + ' · ' + modele.nom, 'Électricité · ' + modele.nom].includes(nom))) {
      texte = source + ' - ' + (v === 'enedis-resume' ? 'Électricité' : modele.nom);
    } else if (modele.appareil === 'enedis' && v !== 'enedis-resume' && nom !== source + ' - ' + modele.nom && !nom.endsWith(' · ' + modele.nom)) {
      texte = nom + ' · ' + modele.nom;
    }
  }
  return { texte, title: texte };
}
