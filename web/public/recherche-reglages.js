import { moduleDisponible } from './modules-apps.js';
// Index des pages de Réglages pour la recherche rapide : chaque entrée garde son chemin (« Notifications › Salons Discord »).
// Réservé à la session administrateur : les Réglages complets ne sont pas offerts aux visiteurs.
// `section` et `sous` sont les identifiants compris par la fenêtre Réglages (voir web/admin/fenetre-reglages.js).
// Les pages Sauvegardes, Fond d’écran et Actualités n'existent plus dans Réglages : leurs entrées faisaient planter la fenêtre
// (relevé du 26 novembre 2026). Toute nouvelle entrée doit viser une page de `detail` dans fenetre-reglages.js.
// Texte, Animation, Verre et Programmation ne sont plus des pages : `ANCIENNES_PAGES` (fenetre-reglages.js) ouvre leur rubrique.
const CHEMINS = [
  [['Général'], 'general', null, 'langue région date fuseau réinitialiser version'],
  [['Général', 'Informations'], 'informations', null, 'version conteneurs stockage place inventaire'],
  [['Général', 'Langue et région'], 'langue', null, 'heure 24 h 12 h format semaine premier jour lundi dimanche unités température celsius fahrenheit exemple'],
  [['Général', 'Réinitialiser'], 'reinitialisation', null, 'réinitialiser pages publiques'],
  [['Accessibilité'], 'accessibilite', null, 'contraste transparence étiquettes'],
  [['Accessibilité', 'Taille du texte'], 'texte', null, 'gras taille police vision zoom'],
  [['Accessibilité', 'Mouvement'], 'animation', null, 'réduire animation'],
  [['Apparence'], 'apparence', null, 'clair sombre verre icônes style teinte'],
  [['Apparence', 'Verre'], 'verre', null, 'transparence flou'],
  [['Apparence', 'Apparence automatique'], 'programmation', null, 'clair sombre soleil horaires programme'],
  [['Écran d’accueil'], 'accueil', null, 'icônes pastilles étiquettes bibliothèque'],
  [['Écran d’accueil', 'Pages'], 'pages', null, 'pages privées publiques'],
  [['Écran d’accueil', 'Dock'], 'dock', null, 'taille survol masquer bibliothèque'],
  [['Multitâche et fenêtres'], 'multitache', null, 'plein écran double clic'],
  [['Recherche'], 'recherche', null, 'Spotlight suggestions recherches récentes'],
  [['Notifications'], 'notifications', null, 'alerte supervision bannière silence ne pas déranger'],
  [['Notifications', 'Salons Discord'], 'notifications', 'discord', 'webhook salon alertes équipements'],
  // Le parcours Réseau est dans l’app Freebox : le résultat y mène (voir `ouvrirReglages` dans main.js) et exige la session privée.
  [['Freebox', 'Réseau'], 'reseau', null, 'appareils Wi-Fi Ethernet topologie'],
  [['Compte et sécurité'], 'securite', null, 'code mot de passe connexion double authentification codes secours contrôle administrateur compte session déconnexion'],
  [['Compte et sécurité', 'Mot de passe'], 'motdepasse', null, 'changer demander code accès'],
  [['Compte et sécurité', 'Sessions actives'], 'sessions', null, 'appareils navigateurs connectés révoquer déconnecter'],
  // Sécurité et données : rubriques de premier niveau depuis la refonte du 8/12/2026.
  [['Confidentialité'], 'confidentialite', null, 'internet réseau local coffre accès apps'],
  [['Coffre et transfert'], 'coffre', null, 'export import sauvegarde phrase archive restaurer secrets'],
  [['Accès et échéances'], 'echeances', null, 'renouvellement certificat jeton domaine expire'],
  [['Apps'], 'apps', null, 'applications placer retirer'],
  [['Conteneurs'], 'conteneurs', null, 'docker services'],
  [['Appareils et services'], 'appareils', null, 'apple tv freebox synology xbox playstation imprimante netgear accès'],
];

const nettoyer = (texte) => texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/g, ' ').trim();

export const REGLAGES_RECHERCHABLES = CHEMINS.map(([chemin, section, sous, mots]) => ({
  type: 'Réglage', id: section + (sous ? '/' + sous : ''), label: chemin.at(-1), chemin, section, sous,
  cle: nettoyer(chemin.join(' ') + ' ' + mots),
}));

let reglagesModules = [];

// Reçoit exclusivement les contributions projetées par le serveur pour les modules actifs de la session.
export function definirContributionsReglages(contributions) {
  reglagesModules = Array.isArray(contributions) ? contributions.filter((entree) =>
    entree && Object.getPrototypeOf(entree) === Object.prototype
    && Reflect.ownKeys(entree).every((cle) => typeof cle === 'string' && Object.hasOwn(Object.getOwnPropertyDescriptor(entree, cle) ?? {}, 'value'))
    && /^[a-z][a-z0-9-]{0,39}$/.test(entree.module ?? '')
    && /^[a-z][a-z0-9-]{0,39}$/.test(entree.id ?? '')
    && typeof entree.titre === 'string' && entree.titre.trim().length <= 60
    && Array.isArray(entree.motsCles) && entree.motsCles.length <= 12
    && entree.motsCles.every((mot) => typeof mot === 'string' && mot.length <= 40)
    && ['publique', 'privee'].includes(entree.portee)
    && entree.entree === entree.module && (entree.cible === undefined || entree.cible === 'reglages')).map((entree) => ({
      type: 'Réglage', id: 'module/' + entree.module + '/' + entree.id, label: entree.titre,
      chemin: [entree.titre], section: entree.entree, sous: null, module: entree.module, cible: entree.cible,
      cle: nettoyer(entree.titre + ' ' + entree.motsCles.join(' ')), portee: entree.portee,
    })) : [];
}

export function cibleReglage(entree) {
  if (!entree || entree.type !== 'Réglage') return null;
  if (entree.module && entree.cible === 'reglages') return { type: 'reglages', section: entree.section, sous: entree.sous ?? null };
  if (entree.module) return { type: 'app', id: entree.module };
  return { type: 'reglages', section: entree.section, sous: entree.sous ?? null };
}

// Entrées dont tous les mots de la requête figurent dans le chemin ou les mots-clés ; le titre exact passe en premier.
// L’entrée « Freebox › Réseau » exige la session privée ET l’app Freebox : sinon elle fermerait la recherche sans rien ouvrir.
// Les pages de réglages des apps sont ajoutées depuis les contributions des modules actifs.
export function reglagesCorrespondants(requete, { session = false, privees = true, appVisible = () => true } = {}) {
  if (!session) return [];
  const mots = nettoyer(requete).split(/\s+/).filter(Boolean);
  if (!mots.length) return [];
  const cle = nettoyer(requete);
  const rang = (r) => { const t = nettoyer(r.label); return t === cle ? 0 : t.startsWith(cle) ? 1 : r.chemin.length; };
  const offerte = (r) => {
    if (r.section === 'confidentialite') return privees;
    if (r.module) return appVisible(r.module) && (r.portee !== 'privee' || privees);
    return r.section !== 'reseau' || (privees && moduleDisponible('freebox') && appVisible('freebox'));
  };
  return [...REGLAGES_RECHERCHABLES, ...reglagesModules].filter((r) => offerte(r)
    && mots.every((mot) => r.cle.includes(mot))).sort((a, b) => rang(a) - rang(b));
}
