// Correspondance entre une notification et l’app qui la concerne. Partagée par le volet (centre-notifications.js)
// et l’app Notifications : une même notification ouvre la même app depuis les deux.
const APP_PAR_SOURCE = {
  serveur: 'nexus', conteneurs: 'dockhand', reseau: 'gluetun', stockage: 'synology',
  'impressions-3d': 'atelier3d', maintenance: 'nexus', bilans: 'nexus', sauvegardes: 'fichiers', securite: 'reglages', echeances: 'reglages',
};
const APP_PAR_TYPE = {
  montages: 'synology', freebox: 'freebox', imprimante: 'hp', camera: 'maison',
  'service-imprimante': 'hp', 'sauvegarde-synology': 'synology', 'sauvegarde-homeassistant': 'homeassistant',
};
export const ALIAS_APPS = { nexus: 'admin' };

let destinationParType = new Map();

// Le serveur ne projette que les déclarations des modules actifs. En cas de doublon, aucune contribution n'est choisie.
export function definirContributionsNotifications(contributions) {
  const destinations = new Map();
  if (!contributions || Object.getPrototypeOf(contributions) !== Object.prototype) { destinationParType = destinations; return; }
  for (const definitions of Object.values(contributions)) {
    if (!definitions || Object.getPrototypeOf(definitions) !== Object.prototype) continue;
    for (const [type, declaration] of Object.entries(definitions ?? {})) {
      if (!declaration || Object.getPrototypeOf(declaration) !== Object.prototype
        || !/^[a-z][a-z0-9-]{0,39}$/.test(type) || !/^[a-z][a-z0-9-]{0,39}$/.test(declaration.destination ?? '')) continue;
      if (destinations.has(type)) destinations.set(type, null);
      else destinations.set(type, declaration.destination);
    }
  }
  destinationParType = destinations;
}

export function sourceEffective(entree) {
  return entree.source === 'services' || entree.source === 'appareils' ? entree.type : entree.source;
}

// La destination reste disponible si la pastille a été désactivée dans Réglages.
export function appLiee(entree) {
  return entree.app || destinationParType.get(entree.type) || APP_PAR_TYPE[entree.type] ||
    (entree.source === 'services' ? entree.type.slice('service-'.length) : APP_PAR_SOURCE[entree.source]);
}

// On utilise exclusivement les destinations que le portail a déjà rendues pour cette session.
export function destination(entree) {
  const app = appLiee(entree);
  if (app) {
    for (const id of [app, ALIAS_APPS[app]].filter(Boolean)) {
      const cle = CSS.escape(id);
      const cible = document.querySelector(`[data-dock="${cle}"], .app[data-type="app"][data-id="${cle}"],
        [data-biblio-app="${cle}"], [data-biblio-app="systeme:${cle}"], .app[data-systeme="${cle}"]`);
      if (cible) return cible;
    }
  }
  // Jamais le cadenas : le « cliquer » ouvrait le mode modification de l'écran d'accueil (bug signalé le 25 novembre 2026).
  return document.querySelector('[data-dock="reglages"], .app[data-systeme="reglages"]');
}
