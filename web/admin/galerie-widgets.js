// Textes et couleurs de la galerie « Ajouter un widget » (comme la galerie de widgets d'iPadOS :
// une ligne de description sous le titre, un bouton « Ajouter le widget » de la couleur de l'app).

// Ligne de description d'un type de widget (une phrase, ton de l'iPad).
const DESCRIPTIONS = {
  horloge: 'Gardez l’heure sous les yeux, ici ou dans une autre ville.',
  meteo: 'Les conditions du moment et les prévisions des prochains jours.',
  sorties: 'Les prochaines sorties de films, séries et albums, d’un coup d’œil.',
  disques: 'L’état et la température des disques de vos baies.',
  lecture: 'Ce qui est lu en ce moment sur Plex, avec la progression.',
  'media-recents': 'Les derniers films et séries ajoutés à Plex.',
  'media-livres': 'Les derniers livres et bandes dessinées ajoutés à Kavita.',
  'media-classement': 'Ce que vous avez le plus regardé cette année.',
  'media-historique': 'Votre activité de lecture sur les derniers mois.',
  'prive-machines': 'Les machines du serveur et leur état de santé.',
  'prive-conteneurs': 'Tous les conteneurs, avec leur état en direct.',
  'prive-conteneurs-sante': 'Combien de conteneurs vont bien, et lesquels demandent de l’attention.',
  'prive-conteneur': 'L’état d’un conteneur et ses chiffres clés.',
  'prive-consommation': 'La consommation électrique de la maison.',
  'prive-lumieres': 'Allumez, éteignez et réglez vos lumières.',
  'prive-camera': 'Un aperçu de la caméra, avec le direct en un toucher.',
  'prive-appareil': 'L’état d’un appareil du réseau : box, NAS, imprimante, console.',
  'prive-activite': 'Ce que font vos appareils, heure par heure.',
  actualites: 'Les derniers articles de vos flux.',
  musique: 'Les derniers albums ajoutés, et les commandes de lecture pendant l’écoute.',
};
const PAR_PREFIXE = [['prive-stats-', 'Une courbe de l’historique récent, pour repérer ce qui change.']];

export function descriptionWidget(type) {
  return DESCRIPTIONS[type] || PAR_PREFIXE.find(([p]) => type.startsWith(p))?.[1] || 'Un widget de plus pour votre écran d’accueil.';
}

// Couleur du bouton, assez sombre pour que le texte blanc reste lisible. Une famille inconnue reçoit une teinte stable déduite de son nom.
const COULEURS = {
  Plex: '#a36900', Kavita: '#1f7a5a', Calendrier: '#d92d20', Horloge: '#48484f', Météo: '#2f6fd0', Disques: '#566a85',
  Maison: '#b45108', Musique: '#6240c8', Appareils: '#5b66c2', Conteneurs: '#2a62c9', Serveur: '#3d55a5',
};
export function couleurDuGroupe(groupe) {
  if (Object.hasOwn(COULEURS, groupe)) return COULEURS[groupe];
  let h = 0;
  for (const c of String(groupe)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 29%)`;
}

// Libellé d'une entrée de la galerie : un nom connu garde sa graphie (qBittorrent…), les autres prennent une majuscule
// (un conteneur « agregarr » s'affiche « Agregarr »). L'identifiant interne ne change pas.
const NOMS_SERVICES = { qbittorrent: 'qBittorrent', crossseed: 'Cross-seed', cloudflared: 'Cloudflare', homeassistant: 'Home Assistant',
  filebrowser: 'File Browser', beszel: 'Beszel', beszelagent: 'Beszel Agent', appletv: 'Apple TV', playstation: 'PlayStation', xbox: 'Xbox' };
export const nomGroupe = (id) => Object.hasOwn(NOMS_SERVICES, id) ? NOMS_SERVICES[id] : String(id).charAt(0).toUpperCase() + String(id).slice(1);

const ICONES_GALERIE = {
  Plex: 'plex.png', Kavita: 'kavita.svg', Horloge: 'pictos/widget-activite.svg', Météo: 'pictos/meteo-variable.svg',
  Calendrier: 'pictos/widget-sorties.svg', Disques: 'pictos/widget-disques.svg',
  Maison: 'familles/maison.svg', Appareils: 'familles/appareils.svg',
  Conteneurs: 'pictos/widget-conteneur.svg', Serveur: 'familles/serveur.svg', Électricité: 'pictos/widget-activite.svg',
};
const ICONE_PAR_DEFAUT = '/assets/icons-v2/portail.png';

// Icône d'une entrée de la galerie : celle prévue, sinon celle de l'app (native, puis service d'assets/icons), sinon l'icône du portail.
// L'identifiant peut s'écrire de plusieurs façons (« apple-tv », « appletv », « crossseed ») : chaque graphie est essayée.
// `systeme` et `apps` sont ICONES_SYSTEME et ICONES_APPS ; `fichiers` la liste d'assets/icons.
export function iconeGalerie(groupe, id, nomSlug, { fichiers = [], systeme = {}, apps = {} } = {}) {
  if (ICONES_GALERIE[groupe]) return '/assets/icons-v2/' + ICONES_GALERIE[groupe];
  if (['automatisation', 'medias', 'utilitaires'].includes(nomSlug)) return `/assets/icons-v2/familles/${nomSlug}.svg`;
  const candidats = [...new Set([id, nomSlug].flatMap((c) => [c, c.replace(/-/g, '')]))];
  const sansExtension = (f) => f.replace(/\.[^.]*$/, '');   // un nom sans point reste entier
  const fichier = candidats.map((c) => fichiers.find((f) => sansExtension(f) === c)).find(Boolean)
    ?? fichiers.find((f) => sansExtension(f) === id.replace(/-.*$/, ''));
  if (fichier) return '/assets/icons/' + fichier;
  const natif = candidats.find((c) => Object.hasOwn(systeme, c));
  if (natif) return `/assets/icons-v2/${systeme[natif]}/${natif}${systeme[natif] === 'apps' ? '' : '-180'}.png`;
  const tierce = candidats.find((c) => Object.hasOwn(apps, c));
  return tierce ? `/assets/icons-v2/apps/${tierce}.png` : ICONE_PAR_DEFAUT;
}
