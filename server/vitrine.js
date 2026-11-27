import { createHash } from 'node:crypto';
import { widgetReservePrive } from '../web/public/widgets-visibilite.js';

// Règles communes pour publier une copie limitée aux widgets posés à l'écran.
const CLE_SENSIBLE = /(?:token|secret|password|mot.?de.?passe|prm|adresse|address|ip|host|url|uri|path|chemin|file|fichier|user|utilisateur|cookie|auth|credential|serial|mac|latitude|longitude|apikey)/i;
const ENUMERATIONS = new Set(['ok', 'attention', 'erreur', 'vide', 'running', 'stopped', 'paused', 'restarting', 'online', 'offline', 'indisponible', 'inconnu', 'connecte', 'deconnecte', 'demo']);
const CHAMPS_BASE = ['etat', 'sante', 'disponible', 'demo', 'valeur', 'valeurs', 'mesure', 'mesures', 'points', 'series', 'serie', 'utilise', 'total', 'libre', 'pourcentage', 'maximum', 'moyenne', 'fenetre', 'debut', 'fin', 'capacite', 'progression', 'restarts', 'demarrages', 'age', 'temps', 'secondes', 'minutes', 'jours', 'historique', 'donnees', 'horodatage', 'timestamp'];
const CHAMPS_PAR_TYPE = Object.freeze({
  'prive-serveur': [...CHAMPS_BASE, 'cpu', 'cpuPct', 'memoire', 'memoirePct', 'ram', 'rx', 'tx', 'temperature', 'charge', 'stockage', 'volumes', 'disques', 'batterie'],
  'prive-appareil': ['etat', 'sante', 'disponible', 'demo', 'valeur', 'puissance', 'temperature', 'humidite', 'pression', 'tension', 'courant', 'frequence', 'vitesse', 'batterie', 'elements', 'energieJour', 'energie30Jours', 'points'],
  'prive-conteneur': ['etat', 'sante', 'disponible', 'demo', 'cpu', 'memoire', 'ram', 'cpuPct', 'memoirePct', 'valeur', 'pourcentage', 'restarts', 'demarrages', 'age', 'temps'],
  'prive-conteneurs': ['etat', 'sante', 'disponible', 'demo', 'total', 'conteneurs', 'elements', 'running', 'stopped', 'erreur', 'attention', 'age', 'redemarrages', 'cpu', 'memoire', 'ram', 'cpuPct', 'memoirePct'],
  'prive-conteneurs-sante': ['etat', 'sante', 'disponible', 'demo', 'total', 'conteneurs', 'elements', 'erreur', 'attention', 'age', 'redemarrages'],
  'prive-machines': ['etat', 'sante', 'disponible', 'demo', 'total', 'elements', 'cpu', 'memoire', 'stockage', 'volumes', 'temperature'],
  'prive-services': ['etat', 'sante', 'disponible', 'demo', 'total', 'elements', 'services', 'sauvegardes', 'running', 'stopped', 'erreur', 'attention', 'tempsReponseMs', 'disponibilite24h', 'disponibilite7j', 'observations24h', 'observations7j', 'historique', 'reussites', 'observations', 'ageMs', 'seuilJours', 'ancienne'],
  'prive-catalogue': ['etat', 'sante', 'disponible', 'demo', 'total', 'elements', 'valeur', 'valeurs', 'liste', 'mesure', 'pourcentage', 'progression'],
  'prive-consommation': ['etat', 'disponible', 'demo', 'maison', 'valeur', 'valeurs', 'mesure', 'mesures', 'points', 'series', 'puissance', 'energie', 'consommation', 'historique', 'debut', 'fin', 'horodatage', 'jours', 'wh', 'watts', 'minutes', 'estimee'],
  'prive-imprimante3d': ['etat', 'sante', 'disponible', 'demo', 'valeur', 'pourcentage', 'progression', 'temperature', 'buse', 'plateau', 'vitesse', 'temps', 'secondes'],
  'prive-ace': ['etat', 'sante', 'disponible', 'demo', 'valeur', 'pourcentage', 'humidite', 'temperature', 'elements'],
  'prive-actualites': ['etat', 'disponible', 'demo', 'total', 'elements'],
  'prive-activite': ['etat', 'disponible', 'demo', 'maison', 'tableaux', 'elements', 'total', 'valeurs', 'historique', 'horodatage'],
  'prive-lectures': ['etat', 'disponible', 'demo', 'total', 'elements'],
  'prive-telechargements': ['etat', 'disponible', 'demo', 'total', 'elements', 'progression', 'pourcentage', 'vitesse', 'temps'],
  'prive-stats-cpu': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'cpu'],
  'prive-stats-memoire': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'memoire'],
  'prive-stats-reseau': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'rx', 'tx'],
  'prive-stats-disques': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'lecture', 'ecriture'],
  'prive-stats-freebox': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'rx', 'tx'],
  'prive-stats-equipements': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'temperature', 'humidite'],
  'prive-stats-buse': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'temperature'],
  'prive-stats-plateau': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'temperature'],
  'prive-stats-ace-humidite': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'humidite'],
  'prive-stats-ace-temperature': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'temperature'],
  'prive-stats-temperatures': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'temperature'],
});
const LIBELLES = Object.freeze({
  'prive-serveur': 'Serveur', 'prive-appareil': 'Appareil', 'prive-conteneur': 'Conteneur',
  'prive-conteneurs': 'Conteneurs', 'prive-conteneurs-sante': 'Santé des conteneurs',
  'prive-machines': 'Machines', 'prive-services': 'Services', 'prive-consommation': 'Électricité',
  'prive-imprimante3d': 'Imprimante 3D', 'prive-ace': 'ACE 2 Pro', 'prive-actualites': 'Actualités',
  'prive-activite': 'Activité', 'prive-catalogue': 'Service', 'prive-lectures': 'Lectures',
  'prive-telechargements': 'Téléchargements', 'prive-stats-cpu': 'Processeur',
  'prive-stats-memoire': 'Mémoire', 'prive-stats-reseau': 'Réseau', 'prive-stats-disques': 'Disques',
  'prive-stats-temperatures': 'Températures', 'prive-stats-freebox': 'Débits Freebox',
  'prive-stats-equipements': 'Équipements', 'prive-stats-buse': 'Buse', 'prive-stats-plateau': 'Plateau',
  'prive-stats-ace-humidite': 'Humidité ACE 2 Pro', 'prive-stats-ace-temperature': 'Température ACE 2 Pro',
});

export function widgetsPosesPublics(disposition) {
  const ids = new Set();
  for (const page of disposition.pages) {
    if (page.prive) continue;
    for (const placement of page.elements) {
      if (placement.type === 'widget' && disposition.widgets[placement.id]?.type.startsWith('prive-') && !widgetReservePrive(disposition.widgets[placement.id])) ids.add(placement.id);
      if (placement.type === 'pile') {
        for (const id of disposition.piles?.[placement.id]?.widgets ?? []) {
          if (disposition.widgets[id]?.type.startsWith('prive-') && !widgetReservePrive(disposition.widgets[id])) ids.add(id);
        }
      }
    }
  }
  return ids;
}

export function identifiantVitrine(id, widget) {
  return createHash('sha256').update(JSON.stringify([id, widget])).digest('hex').slice(0, 24);
}

export function trouverWidgetVitrine(disposition, identifiant) {
  for (const id of widgetsPosesPublics(disposition)) {
    const widget = disposition.widgets[id];
    if (identifiantVitrine(id, widget) === identifiant) return { id, widget };
  }
  return null;
}

export function creerCacheVitrine({ delai = 15_000, horloge = Date.now } = {}) {
  const elements = new Map();
  const maximum = 256;
  return {
    lire(cle) {
      const element = elements.get(cle);
      if (!element || horloge() >= element.expire) { elements.delete(cle); return null; }
      return element.valeur;
    },
    ecrire(cle, valeur) {
      if (!elements.has(cle) && elements.size >= maximum) elements.delete(elements.keys().next().value);
      elements.set(cle, { valeur, expire: horloge() + delai });
    },
    vider() { elements.clear(); },
  };
}

export function libelleVitrine(type) { return LIBELLES[type] ?? 'Données'; }

// Seules les mesures numériques et les états connus survivent à la copie vitrine.
export function nettoyerVitrine(widget, valeur, profondeur = 0) {
  if (profondeur > 8 || valeur === null) return null;
  if (typeof valeur === 'number') return Number.isFinite(valeur) ? valeur : null;
  if (typeof valeur === 'boolean') return valeur;
  if (typeof valeur === 'string') return ENUMERATIONS.has(valeur.toLowerCase()) ? valeur.toLowerCase() : null;
  if (Array.isArray(valeur)) return valeur.slice(0, 64).map((element) => nettoyerVitrine(widget, element, profondeur + 1)).filter((element) => element !== null);
  if (typeof valeur !== 'object' || !widget?.type.startsWith('prive-')) return null;
  const autorises = new Set(CHAMPS_PAR_TYPE[widget.type] ?? []);
  if (!autorises.size) return null;
  const resultat = {};
  for (const [cle, contenu] of Object.entries(valeur).slice(0, 128)) {
    if (CLE_SENSIBLE.test(cle) || !autorises.has(cle)) continue;
    const propre = nettoyerVitrine(widget, contenu, profondeur + 1);
    if (propre !== null) resultat[cle] = propre;
  }
  return Object.keys(resultat).length ? resultat : null;
}

const LIBELLES_MESURES = Object.freeze({
  cpu: 'Processeur', cpuPct: 'Processeur', memoire: 'Mémoire', memoirePct: 'Mémoire', ram: 'Mémoire',
  rx: 'Réception', tx: 'Envoi', wh: 'Énergie', watts: 'Puissance', temperature: 'Température',
  tempsReponseMs: 'Temps de réponse', disponibilite24h: 'Disponibilité · 24 h', disponibilite7j: 'Disponibilité · 7 j',
  observations24h: 'Contrôles · 24 h', observations7j: 'Contrôles · 7 j', redemarrages: 'Redémarrages', age: 'Âge',
  ageMs: 'Âge', total: 'Total', libre: 'Libre', utilise: 'Utilisé', pourcentage: 'Pourcentage',
  energieJour: 'Énergie · hier', energie30Jours: 'Énergie · 30 jours',
  moyenne: 'Moyenne', maximum: 'Maximum', reussites: 'Réussis', observations: 'Contrôles', etat: 'État',
  sante: 'Santé', disponible: 'Disponible', ancienne: 'Ancienne', estimee: 'Estimée',
});

// L'API ne renvoie que les lignes réellement présentées et une courte série pour le graphe.
// L'atelier fournit des tableaux de présentation privée. La copie publique garde
// les libellés fixes et les mesures numériques de la seule carte choisie.
function presenterAtelierPublic(type, donnees) {
  const imprimante = type === 'prive-imprimante3d';
  const source = imprimante ? donnees?.kobra : donnees?.ace;
  if (!Array.isArray(source)) return null;
  const mesures = new Map(source.filter(Array.isArray).map(([nom, valeur]) => [nom, valeur]));
  const disponibilites = { offline: 'Hors ligne', stale: 'Relevé périmé', unavailable: 'Cloud indisponible',
    unknown: 'Inconnu', unmonitored: 'Non suivie' };
  const etats = imprimante
    ? ['En impression', 'Préchauffage', 'En pause', 'Terminée', 'Inactive', 'Arrêtée', 'En erreur', 'Échec',
      'Téléchargement', 'Vérification', 'Préparation', 'Nivellement', 'Inconnue']
    : ['En cours', 'Inactif'];
  const caracteristique = imprimante ? 'État' : 'Séchage';
  const etat = mesures.get(caracteristique);
  const disponible = donnees.availability === 'online' && !donnees.diagnostic;
  let valeurEtat = 'Indisponible';
  if (disponible) valeurEtat = etats.includes(etat) ? etat : '—';
  else if (!donnees.diagnostic && Object.hasOwn(disponibilites, donnees.availability)) valeurEtat = disponibilites[donnees.availability];
  const lignes = [{ nom: disponible ? caracteristique : 'État', valeur: valeurEtat }];
  const unites = imprimante ? [['Avancement', '%'], ['Restant', 'min'], ['Buse', '°C'], ['Plateau', '°C']]
    : [['Temp.', '°C'], ['Humidité', '%'], ['Restant', 'min']];
  for (const [nom, unite] of unites) {
    const valeur = mesures.get(nom);
    lignes.push({ nom, valeur: disponible && Number.isFinite(valeur) ? `${valeur} ${unite}` : '—' });
  }
  return { lignes };
}

export function presenterVitrine(widget, donnees) {
  if ((widget?.type === 'prive-imprimante3d' && Array.isArray(donnees?.kobra))
      || (widget?.type === 'prive-ace' && Array.isArray(donnees?.ace))) {
    return presenterAtelierPublic(widget.type, donnees);
  }
  const propre = nettoyerVitrine(widget, donnees);
  if (propre === null) return null;
  const lignes = [];
  function parcourir(valeur, chemin = [], cleValeur = '') {
    if (lignes.length >= 6 || valeur === null) return;
    if (Array.isArray(valeur)) {
      valeur.slice(0, 6).forEach((element, index) => parcourir(element, [...chemin, `Élément ${index + 1}`], cleValeur));
    } else if (typeof valeur === 'object') {
      for (const [cle, contenu] of Object.entries(valeur)) {
        if (lignes.length >= 6 || cle === 'points' || cle === 'series' || cle === 'historique' || cle === 'demo') continue;
        parcourir(contenu, [...chemin, LIBELLES_MESURES[cle] ?? 'Mesure'], cle);
      }
    } else if (typeof valeur === 'number' || typeof valeur === 'boolean' || typeof valeur === 'string') {
      const unite = { cpu: ' %', cpuPct: ' %', memoirePct: ' %', disponibilite24h: ' %', disponibilite7j: ' %',
        tempsReponseMs: ' ms', temperature: ' °C', watts: ' W', wh: ' Wh', energieJour: ' Wh', energie30Jours: ' Wh',
        rx: ' o/s', tx: ' o/s' }[cleValeur] ?? '';
      lignes.push({ nom: chemin.slice(-2).join(' · ') || libelleVitrine(widget.type), valeur: typeof valeur === 'number' ? `${valeur}${unite}` : String(valeur) });
    }
  }
  parcourir(propre);
  const sourcePoints = Array.isArray(propre.points) ? propre.points : [];
  const points = sourcePoints.slice(-24).map((point) => {
    if (Array.isArray(point?.valeurs)) return point.valeurs.find(Number.isFinite) ?? null;
    return Number.isFinite(point?.valeur) ? point.valeur : null;
  }).filter(Number.isFinite);
  return { lignes, ...(points.length >= 2 ? { points } : {}) };
}
