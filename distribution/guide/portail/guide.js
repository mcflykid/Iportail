// Guide Iportail : app officielle optionnelle, autonome (aucune route serveur ni donnée enregistrée).
import { el } from '/app/dom.js';
import { equiperFenetre, restaurerFenetre } from '/app/fenetres.js';

// Rubriques du guide : titre court, puis une liste de repères. Le texte reste statique et n’interroge aucune source.
export const RUBRIQUES = [
  { id: 'catalogue', titre: 'Le catalogue d’apps', points: [
    'Ouvrez l’App Store depuis l’accueil ou la bibliothèque d’apps (ou depuis Réglages, puis Apps) : il présente Découvrir, Catégories, Recherche, Installées et Nouveautés.',
    'Une app peut être disponible, installée et active, installée et désactivée, ou indisponible avec son motif.',
    'Installer ajoute une app proposée avec Iportail ; Activer et Désactiver changent sa disponibilité ; Ouvrir la lance. Désinstaller retire une app optionnelle en conservant ses données.',
  ] },
  { id: 'desactiver', titre: 'Désactiver sans rien perdre', points: [
    'Une app désactivée disparaît de la recherche, de l’accueil et de la bibliothèque, mais ses réglages et ses données restent en place.',
    'Les widgets qui lisent des sources partagées continuent d’afficher leurs mesures ; seul leur lien vers l’app est retiré.',
    'Une app désactivée par la configuration du serveur ne peut pas être réactivée depuis le catalogue.',
  ] },
  { id: 'raccourcis', titre: 'Raccourcis et accueil', points: [
    'Placer une app sur l’accueil ou dans le Dock est un réglage distinct : il ne l’installe ni ne l’active.',
    'Une app absente ou désactivée garde sa place enregistrée et la retrouve quand elle revient.',
  ] },
  { id: 'navigation', titre: 'Navigation', points: [
    'Le bouton Retour revient à l’écran précédent ; la barre Accueil en bas ramène à l’accueil d’Iportail.',
    'Au clavier, Tab parcourt les commandes, Entrée ou Espace les active et Échap ferme une fenêtre.',
  ] },
];

function chargerStyle(href, marque) {
  if (document.querySelector(`link[${marque}]`)) return;
  document.head.append(el('link', { rel: 'stylesheet', href, [marque]: '' }));
}

export function ouvrirApp({ source, autorise = () => true } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('guide')) return document.querySelector('[data-app-guide]');
  chargerStyle('/app/app-source.css', 'data-app-source-style');
  chargerStyle('/app/modules/guide/guide.css', 'data-guide-style');
  const contenu = el('main', { classe: 'app-source-contenu guide-contenu' },
    ...RUBRIQUES.map((r) => el('section', { classe: 'guide-rubrique', 'aria-labelledby': 'guide-' + r.id },
      el('h2', { id: 'guide-' + r.id, texte: r.titre }),
      el('ul', {}, ...r.points.map((p) => el('li', { texte: p }))))));
  const dialogue = el('dialog', { classe: 'app-source-fenetre', 'data-app-guide': '', 'aria-label': 'Guide Iportail' },
    el('header', { classe: 'app-source-barre' }, el('h1', { texte: 'Guide Iportail' })), contenu);
  document.body.append(dialogue);
  equiperFenetre(dialogue, dialogue.querySelector('.app-source-barre'), { id: 'guide', titre: 'Guide Iportail', systeme: 'guide', source, autorise });
  dialogue.addEventListener('close', () => dialogue.remove(), { once: true });
  return dialogue;
}
