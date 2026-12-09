import { createHash } from 'node:crypto';
import { widgetReservePrive } from '../web/public/widgets-visibilite.js';

// Règles communes pour publier une copie limitée aux widgets posés à l'écran.
const CLE_SENSIBLE = /(?:token|secret|password|mot.?de.?passe|prm|adresse|address|ip|host|url|uri|path|chemin|file|fichier|user|utilisateur|cookie|auth|credential|serial|mac|latitude|longitude|apikey)/i;
const ENUMERATIONS = new Set(['ok', 'attention', 'erreur', 'vide', 'running', 'stopped', 'paused', 'restarting', 'online', 'offline', 'indisponible', 'inconnu', 'connecte', 'deconnecte', 'demo']);
const CHAMPS_BASE = ['etat', 'sante', 'disponible', 'demo', 'valeur', 'valeurs', 'mesure', 'mesures', 'points', 'series', 'serie', 'utilise', 'total', 'libre', 'pourcentage', 'maximum', 'moyenne', 'fenetre', 'debut', 'fin', 'capacite', 'progression', 'restarts', 'demarrages', 'age', 'temps', 'secondes', 'minutes', 'jours', 'historique', 'donnees', 'horodatage', 'timestamp'];
const CHAMPS_APPAREIL_RICHE = [...CHAMPS_BASE, 'cpu', 'cpuPct', 'memoire', 'memoirePct', 'ram', 'rx', 'tx', 'temperature', 'charge', 'stockage', 'volumes', 'disques', 'batterie'];
const CHAMPS_PAR_TYPE = Object.freeze({
  'prive-appareil': ['etat', 'sante', 'disponible', 'demo', 'valeur', 'puissance', 'temperature', 'humidite', 'pression', 'tension', 'courant', 'frequence', 'vitesse', 'batterie', 'elements', 'energieJour', 'energie30Jours', 'points'],
  'prive-conteneur': ['etat', 'sante', 'disponible', 'demo', 'cpu', 'memoire', 'ram', 'cpuPct', 'memoirePct', 'valeur', 'pourcentage', 'restarts', 'demarrages', 'age', 'temps'],
  'prive-conteneurs': ['etat', 'sante', 'disponible', 'demo', 'total', 'conteneurs', 'elements', 'running', 'stopped', 'erreur', 'attention', 'age', 'redemarrages', 'cpu', 'memoire', 'ram', 'cpuPct', 'memoirePct'],
  'prive-conteneurs-sante': ['etat', 'sante', 'disponible', 'demo', 'total', 'conteneurs', 'elements', 'erreur', 'attention', 'age', 'redemarrages'],
  'prive-machines': ['etat', 'sante', 'disponible', 'demo', 'total', 'elements', 'cpu', 'memoire', 'stockage', 'volumes', 'temperature'],
  'prive-services': ['etat', 'sante', 'disponible', 'demo', 'total', 'elements', 'services', 'sauvegardes', 'running', 'stopped', 'erreur', 'attention', 'tempsReponseMs', 'disponibilite24h', 'disponibilite7j', 'observations24h', 'observations7j', 'historique', 'reussites', 'observations', 'ageMs', 'seuilJours', 'ancienne'],
  'prive-catalogue': ['etat', 'sante', 'disponible', 'demo', 'total', 'elements', 'valeur', 'valeurs', 'liste', 'mesure', 'pourcentage', 'progression'],
  'prive-consommation': ['etat', 'disponible', 'demo', 'maison', 'valeur', 'valeurs', 'mesure', 'mesures', 'points', 'series', 'puissance', 'energie', 'consommation', 'historique', 'debut', 'fin', 'horodatage', 'jours', 'wh', 'watts', 'minutes', 'estimee'],
  'prive-actualites': ['etat', 'disponible', 'demo', 'total', 'elements'],
  'prive-activite': ['etat', 'disponible', 'demo', 'maison', 'tableaux', 'elements', 'total', 'valeurs', 'historique', 'horodatage'],
  'prive-lectures': ['etat', 'disponible', 'demo', 'total', 'elements'],
  'prive-telechargements': ['etat', 'disponible', 'demo', 'total', 'elements', 'progression', 'pourcentage', 'vitesse', 'temps'],
  'prive-stats-cpu': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'cpu'],
  'prive-stats-memoire': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'memoire'],
  'prive-stats-reseau': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'rx', 'tx'],
  'prive-stats-disques': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'lecture', 'ecriture'],
  'prive-stats-freebox': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'rx', 'tx'],
  'prive-stats-temperatures': ['etat', 'disponible', 'demo', 'fenetre', 'debut', 'fin', 'moyenne', 'maximum', 'valeurs', 'points', 'series', 'horodatage', 'timestamp', 'temperature'],
});
const LIBELLES = Object.freeze({
  'prive-appareil': 'Appareil', 'prive-conteneur': 'Conteneur',
  'prive-conteneurs': 'Conteneurs', 'prive-conteneurs-sante': 'Santé des conteneurs',
  'prive-machines': 'Machines', 'prive-services': 'Services', 'prive-consommation': 'Électricité',
  'prive-actualites': 'Actualités',
  'prive-activite': 'Activité', 'prive-catalogue': 'Service', 'prive-lectures': 'Lectures',
  'prive-telechargements': 'Téléchargements', 'prive-stats-cpu': 'Processeur',
  'prive-stats-memoire': 'Mémoire', 'prive-stats-reseau': 'Réseau', 'prive-stats-disques': 'Disques',
  'prive-stats-temperatures': 'Températures', 'prive-stats-freebox': 'Débits Freebox',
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
  const enCours = new Map();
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
    partager(cle, charger) {
      if (enCours.has(cle)) return enCours.get(cle);
      if (enCours.size >= maximum) return Promise.resolve(null);
      const lecture = Promise.resolve().then(charger).finally(() => enCours.delete(cle));
      enCours.set(cle, lecture);
      return lecture;
    },
    vider() { elements.clear(); },
  };
}

// Routes publiques des widgets. Baies de disques (Serveur, Synology) : les pastilles d'état seulement, avec ou sans session. Le modèle et la température
// de chaque disque restent sur la route privée, qui exige une vraie session.
const ETATS_BAIE = new Set(['ok', 'attention', 'erreur', 'vide']);
export function projeterWidgetPublic(nom, source, donnees) {
  if (nom !== 'disques') return donnees;
  const baies = Array.isArray(donnees?.baies) ? donnees.baies.slice(0, 32) : [];
  return {
    demo: donnees?.demo === true,
    nom: source === 'synology' ? 'Synology' : 'Serveur',
    baies: baies.flatMap((baie) => Number.isSafeInteger(baie?.numero) && baie.numero > 0
      ? [{ numero: baie.numero, etat: ETATS_BAIE.has(baie.etat) ? baie.etat : 'inconnu' }] : []),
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
  const appareilRiche = widget.type === 'prive-appareil' && widget.config?.variante && ['freebox', 'synology'].includes(widget.config.appareil);
  const autorises = new Set(appareilRiche ? CHAMPS_APPAREIL_RICHE : CHAMPS_PAR_TYPE[widget.type] ?? []);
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
export function presenterVitrine(widget, donnees) {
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

// Widgets publics alimentés par une source configurée dans le coffre (#802).
// En rôle `tout`, les accès Plex, Kavita, Tautulli, Sonarr et Radarr vivent dans le coffre : un visiteur
// n'en lit les données (déjà réduites aux champs publics) que pour une source dont le widget est posé sur
// une page publique. Sinon, il garde le lecteur du conteneur et sa démonstration.
const WIDGET_PAR_SOURCE = Object.freeze({ recents: 'media-recents', livres: 'media-livres', sorties: 'sorties',
  lecture: 'lecture', classement: 'media-classement', historique: 'media-historique' });

export function creerSourcesVisiteur({ lireDisposition, projeter, medias, mediasCoffre, sources, sourcesCoffre }) {
  const types = new WeakMap();
  const publiee = (source) => {
    if (!mediasCoffre || !Object.hasOwn(WIDGET_PAR_SOURCE, source)) return false;
    const disposition = lireDisposition();
    if (!types.has(disposition)) types.set(disposition, new Set(Object.values(projeter(disposition).widgets).map(w => w?.type)));
    return types.get(disposition).has(WIDGET_PAR_SOURCE[source]);
  };
  return {
    medias: (sorte) => publiee(sorte) ? mediasCoffre() : medias,
    widgets: (nom) => publiee(nom) ? sourcesCoffre : sources,
    // Une affiche du coffre n'est servie que si elle figure dans une liste publiée (identifiant opaque, jamais d'URL).
    // Chaque source n'est cherchée que chez son lecteur : pas de double relecture du même service.
    async image(id) {
      const [coffre, conteneur] = ['recents', 'livres'].reduce(([c, e], s) => publiee(s) ? [[...c, s], e] : [c, [...e, s]], [[], []]);
      const lectures = ['lecture', 'classement'].filter(publiee).length;
      return (coffre.length ? await mediasCoffre().image(id, coffre) : null)
        ?? (conteneur.length ? await medias.image(id, conteneur) : null)
        ?? (lectures ? await sourcesCoffre.image(id) : null)
        ?? (lectures < 2 ? await sources.image(id) : null);
    },
  };
}
