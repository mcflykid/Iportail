// Feuille « Personnaliser » façon iPadOS : une feuille basse flottante en verre, posée sur l'écran d'accueil.
// L'écran d'accueil reste visible derrière : chaque choix s'applique en direct aux icônes ET aux widgets.
// Elle ne crée aucun réglage propre : elle écrit dans `reglages.icones` (style, teinte, luminosité, grandes)
// et `reglages.apparence` (Clair / Sombre / Automatique), validés par le serveur (server/disposition.js).
import { el, svg } from '/app/dom.js';
import { segmente } from './composants-ios.js';
import { hexDepuisTeinte, teinteDepuisHex } from './couleur-teinte.js';

const STYLES = [['automatique', 'Par défaut'], ['sombre', 'Sombre'], ['transparent', 'Transparent'], ['teinte', 'Teinté']];

export function creerPersonnaliser({ reglages, modifier, surFermeture }) {
  const feuille = el('div', { id: 'feuille-perso', classe: 'feuille-perso', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'feuille-perso-titre' });
  let ouverte = false;
  // Toujours relire les réglages : annuler / rétablir remplacent l'objet `modele` tout entier.
  const ic = () => reglages().icones;

  const miniature = (style) => {
    const sombre = style === 'sombre' || (style === 'automatique' && document.body.classList.contains('sombre'));
    return el('span', { classe: 'ios-icones-miniature perso-miniature', 'data-style-apercu': style },
      el('span', { classe: 'tuile' }, el('img', { src: `/assets/icons-v2/systeme/maison${sombre ? '-sombre' : ''}.png`, alt: '' })));
  };

  function dessiner(focus) {
    const r = reglages(), icones = r.icones;
    const choisi = icones.style === 'clair' ? 'automatique' : icones.style;
    const titre = el('h2', { id: 'feuille-perso-titre', classe: 'perso-titre', texte: 'Personnaliser' });
    const fermer = el('button', { type: 'button', classe: 'perso-fermer', 'aria-label': 'Fermer', onclick: fermerFeuille },
      svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M6 6l12 12M18 6L6 18' })));

    // Choix du style : s'applique aux icônes et aux widgets.
    const styles = el('div', { classe: 'perso-styles', role: 'radiogroup', 'aria-label': 'Style des icônes et des widgets' },
      ...STYLES.map(([id, nom]) => el('button', { type: 'button', role: 'radio', classe: 'perso-style' + (id === choisi ? ' choisie' : ''),
        'aria-checked': String(id === choisi), 'data-style': id, onclick: () => { ic().style = id; modifier(); dessiner(`[data-style="${id}"]`); } },
      miniature(id), el('span', { classe: 'perso-style-nom', texte: nom }))));

    const blocs = [styles];

    if (icones.style === 'teinte') {
      const hue = el('input', { type: 'range', min: 0, max: 360, value: teinteDepuisHex(icones.teinte), classe: 'perso-curseur perso-teinte', 'aria-label': 'Teinte' });
      hue.addEventListener('input', () => { ic().teinte = hexDepuisTeinte(Number(hue.value)); couleur.value = ic().teinte; modifier(); });
      const lum = el('input', { type: 'range', min: 0, max: 100, value: icones.luminosite ?? 50, classe: 'perso-curseur perso-luminosite', 'aria-label': 'Luminosité' });
      lum.addEventListener('input', () => { ic().luminosite = Number(lum.value); modifier(); });
      const couleur = el('input', { type: 'color', value: icones.teinte, classe: 'perso-couleur', 'aria-label': 'Choisir une couleur' });
      couleur.addEventListener('input', () => { ic().teinte = couleur.value; hue.value = String(teinteDepuisHex(couleur.value)); modifier(); });
      blocs.push(el('div', { classe: 'perso-teinte-reglages' }, hue, lum,
        el('div', { classe: 'perso-palette' }, el('label', { classe: 'perso-palette-bouton', title: 'Choisir une couleur' }, couleur))));
    }

    // Taille des icônes : réglage déjà présent dans le portail (grandes icônes sans noms).
    const taille = segmente('Taille des icônes', [['petites', 'Petites'], ['grandes', 'Grandes']], icones.grandes ? 'grandes' : 'petites',
      (v) => { ic().grandes = v === 'grandes'; modifier(); }, { classe: 'perso-segment perso-taille' });
    // Clair / Sombre / Automatique : le même réglage que Réglages > Apparence.
    const mode = segmente('Apparence', [['clair', 'Clair'], ['sombre', 'Sombre'], ['automatique', 'Automatique']], r.apparence,
      (v) => { reglages().apparence = v; modifier(); }, { classe: 'perso-segment perso-mode', radios: true });
    blocs.push(el('div', { classe: 'perso-rangee' }, el('span', { classe: 'perso-etiquette', texte: 'Taille' }), taille),
      el('div', { classe: 'perso-rangee' }, el('span', { classe: 'perso-etiquette', texte: 'Mode' }), mode));

    feuille.replaceChildren(el('div', { classe: 'perso-entete' }, titre, fermer), ...blocs,
      el('p', { classe: 'perso-aide', texte: 'Le style s’applique aux icônes et aux widgets.' }));
    if (focus) feuille.querySelector(focus)?.focus({ preventScroll: true });
  }

  const dehors = (e) => { if (ouverte && !feuille.contains(e.target)) fermerFeuille(); };
  const clavier = (e) => { if (ouverte && e.key === 'Escape') { e.preventDefault(); fermerFeuille(); } };

  function ouvrir() {
    if (ouverte) return;
    ouverte = true;
    dessiner();
    document.body.append(feuille);
    document.body.classList.add('perso');
    // On attend le tour suivant : le clic qui a ouvert la feuille ne doit pas la refermer.
    setTimeout(() => document.addEventListener('pointerdown', dehors, true), 0);
    addEventListener('keydown', clavier);
    feuille.querySelector('.perso-style.choisie')?.focus({ preventScroll: true });
  }
  function fermerFeuille() {
    if (!ouverte) return;
    ouverte = false;
    document.removeEventListener('pointerdown', dehors, true);
    removeEventListener('keydown', clavier);
    document.body.classList.remove('perso');
    feuille.remove();
    surFermeture?.();
  }
  // Après annuler / rétablir : on redessine la feuille d'après le nouvel état (sans voler le focus).
  const rafraichir = () => { if (ouverte) dessiner(); };
  return { ouvrir, fermer: fermerFeuille, rafraichir, estOuverte: () => ouverte };
}
