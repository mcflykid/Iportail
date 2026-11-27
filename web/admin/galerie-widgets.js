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
  'prive-serveur': 'Les chiffres du serveur : processeur, mémoire, disques et réseau.',
  'prive-activite': 'Ce que font vos appareils, heure par heure.',
  'prive-reseau': 'Les appareils connectés à votre réseau.',
  actualites: 'Les derniers articles de vos flux.',
  'prive-imprimante3d': 'L’avancement de l’impression en cours.',
  'prive-ace': 'L’état du séchoir et des bobines.',
};
const PAR_PREFIXE = [['prive-stats-', 'Une courbe de l’historique récent, pour repérer ce qui change.']];

export function descriptionWidget(type) {
  return DESCRIPTIONS[type] || PAR_PREFIXE.find(([p]) => type.startsWith(p))?.[1] || 'Un widget de plus pour votre écran d’accueil.';
}

// Couleur du bouton, assez sombre pour que le texte blanc reste lisible. Une famille inconnue reçoit une teinte stable déduite de son nom.
const COULEURS = {
  Plex: '#a86a00', Kavita: '#1f7a5a', Calendrier: '#d92d20', Horloge: '#48484f', Météo: '#2f6fd0', Disques: '#566a85',
  Maison: '#d1620a', Appareils: '#5b66c2', Conteneurs: '#2a62c9', Serveur: '#3d55a5',
};
export function couleurDuGroupe(groupe) {
  if (COULEURS[groupe]) return COULEURS[groupe];
  let h = 0;
  for (const c of String(groupe)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 55% 38%)`;
}
