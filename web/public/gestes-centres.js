// Gestes et raccourcis des deux centres, comme sur iPadOS (partage convenu avec l'app Notifications, 1er décembre 2026) :
//  - glissement vers le bas depuis le bord supérieur : deux tiers gauches = Centre de notifications, tiers droit = Centre de contrôle
//    (ce dernier geste vit dans centre-controle.js, qui lit la même zone) ;
//  - bouton date et heure de la barre d'état : ouvre le Centre de notifications et porte la pastille des non lues ;
//  - raccourcis à une touche sur l'accueil, hors saisie : N = notifications, C = Centre de contrôle. Ils se coupent dans
//    Réglages > Accessibilité (WCAG 2.1.4, préférence de cet appareil). V verrouille le portail (écran verrouillé, étape 3a).
// Réservé à la vraie session, comme les centres eux-mêmes ; aucune donnée n'est lue ici.
import { el } from './dom.js';
import { raccourcisTouche } from './accessibilite.js';

const BANDEAU_HAUT = 64;      // hauteur (px) de la zone de départ des glissements, comme la barre d'état
const SEUIL_GLISSE = 60;      // distance (px) du glissement vers le bas
const SAISIE = 'input, textarea, select, [role="textbox"], [role="combobox"], [role="searchbox"]';

// Touche → centre à ouvrir, ou null. Jamais pendant une saisie, avec une touche de modification ni en répétition.
export function toucheRaccourci(e, { actifs }) {
  if (!actifs || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return null;
  const cible = e.target;
  if (cible && (cible.isContentEditable || cible.matches?.(SAISIE))) return null;
  const k = typeof e.key === 'string' ? e.key.toLowerCase() : '';
  return k === 'n' ? 'notifications' : k === 'c' ? 'controle' : k === 'v' ? 'verrouiller' : null;
}

// Point de départ d'un glissement → centre visé, ou null hors du bandeau du haut.
export function zoneBordHaut(x, y, largeur) {
  if (!(largeur > 0) || !(y >= 0) || y >= BANDEAU_HAUT) return null;
  return x >= largeur * 2 / 3 ? 'controle' : 'notifications';
}

export function installerGestesCentres({ ouvrirNotifications, ouvrirControle, autorise, verrouiller = null }) {
  let session = false, nonLues = 0, depart = null;
  const ecran = document.getElementById('ecran'), statut = document.getElementById('statut');
  const heure = document.getElementById('st-heure'), date = document.getElementById('st-date');
  // Les deux textes de la barre d'état passent dans un vrai bouton pendant la session ; ils retrouvent ensuite leur place.
  const bouton = el('button', { id: 'bouton-notifications', type: 'button', hidden: true, 'aria-haspopup': 'dialog' });
  // En tête de l'écran : premier élément visible en haut à gauche, il est aussi le premier atteint au clavier.
  ecran.prepend(bouton);
  const etiquette = () => bouton.setAttribute('aria-label', 'Centre de notifications, ' + [heure?.textContent, date?.textContent].filter(Boolean).join(' ')
    + (nonLues ? `, ${nonLues} non lue${nonLues > 1 ? 's' : ''}` : ''));
  bouton.addEventListener('focus', etiquette);
  bouton.addEventListener('pointerenter', etiquette);
  bouton.addEventListener('click', () => { etiquette(); ouvrirNotifications(); });

  const evenements = new AbortController(), options = { signal: evenements.signal };
  addEventListener('keydown', (e) => {
    if (!session || !autorise()) return;
    const centre = toucheRaccourci(e, { actifs: raccourcisTouche() });
    if (!centre || (centre === 'verrouiller' && !verrouiller)) return;
    e.preventDefault();
    if (centre === 'notifications') ouvrirNotifications(); else if (centre === 'controle') ouvrirControle(); else verrouiller();
  }, options);
  ecran.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    depart = session && e.touches.length === 1 && zoneBordHaut(t.clientX, t.clientY, innerWidth) === 'notifications' ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true, ...options });
  ecran.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    if (depart && t.clientY - depart.y > SEUIL_GLISSE && Math.abs(t.clientX - depart.x) < 80 && autorise()) ouvrirNotifications();
    depart = null;
  }, { passive: true, ...options });
  ecran.addEventListener('touchcancel', () => { depart = null; }, { passive: true, ...options });

  function compte(n) {
    nonLues = session ? Math.max(0, Number(n) || 0) : 0;
    bouton.querySelector('.badge-notifications')?.remove();
    if (nonLues) bouton.append(el('span', { classe: 'badge-notifications', 'aria-hidden': 'true', texte: nonLues > 99 ? '99+' : String(nonLues) }));
    etiquette();
  }

  // Place des textes : dans le bouton pendant la session, sauf en modification de l'accueil où la barre d'état reprend ses
  // textes (centrés, date en ellipse, comme avant) ; un observateur suit l'entrée et la sortie du mode édition.
  function placer() {
    const dansBouton = session && !document.body.classList.contains('edition');
    bouton.hidden = !dansBouton;
    const cible = dansBouton ? bouton : statut;
    if (!cible || heure?.parentNode === cible) return;   // déjà en place : la classe de body change souvent (thème…)
    if (dansBouton) bouton.prepend(...[heure, date].filter(Boolean));
    else statut.append(...[heure, date].filter(Boolean));
  }
  const observateur = new MutationObserver(placer);
  observateur.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  return {
    compte,
    actualiser(active, lireNonLues = () => 0) {
      session = active;
      if (!active) depart = null;
      placer();
      compte(active ? lireNonLues() : 0);
    },
    supprimer() { evenements.abort(); observateur.disconnect(); statut?.append(...[heure, date].filter(Boolean)); bouton.remove(); },
  };
}
