import { depuisIcone } from './transition-app.js';
import { el } from './dom.js';
import { bornerFenetre, modifierFenetre } from './geometrie-fenetre.js';

const ouvertes = new Set(), reduites = new Map();
const ecran = () => ({ largeur: document.documentElement.clientWidth, hauteur: innerHeight });
const rectangle = (n) => {
  const { left: x, top: y, width: w, height: h } = n.getBoundingClientRect();
  return { x, y, w, h };
};
const interactif = 'button,a,input,select,textarea,label,summary,[contenteditable]';

export const OUVERTURES_APPS = [['plein-ecran', 'Plein écran'], ['fenetres', 'Fenêtres']];
const CLE_OUVERTURE = 'nexus-ouverture-apps';
let choixSansStockage, changementEnCours = false;

export function lireOuvertureApps() {
  let valeur = choixSansStockage;
  if (valeur === undefined) {
    try { valeur = localStorage.getItem(CLE_OUVERTURE); } catch { /* stockage bloqué */ }
  }
  return valeur === 'fenetres' ? valeur : 'plein-ecran';
}

export async function choisirOuvertureApps(mode) {
  if (!OUVERTURES_APPS.some(([valeur]) => valeur === mode) || changementEnCours) return false;
  if (mode === lireOuvertureApps()) return true;
  changementEnCours = true;
  try {
    // Fermer d’abord le dialogue au premier plan et respecter les enregistrements en attente.
    for (const fiche of [...ouvertes].reverse()) {
      if (fiche.fenetre.open && !(await fiche.finir(false))) return false;
    }
    for (const fiche of reduites.values()) fiche.detruire();
    try { localStorage.setItem(CLE_OUVERTURE, mode); choixSansStockage = undefined; }
    catch { choixSansStockage = mode; }
    return true;
  } finally { changementEnCours = false; }
}

export function actualiserFenetresReduites() {
  const dock = document.getElementById('dock');
  if (!dock) return;
  let zone = dock.querySelector('.dock-fenetres-reduites');
  if (!reduites.size) { zone?.remove(); return; }
  if (!zone) {
    zone = el('div', { classe: 'dock-fenetres-reduites', role: 'group', 'aria-label': 'Fenêtres réduites' });
    dock.append(zone);
  }
  zone.replaceChildren(...[...reduites.values()].map(({ titre, restaurer, icone }) =>
    el('button', { type: 'button', classe: 'dock-fenetre-reduite', title: titre, 'aria-label': 'Restaurer ' + titre, onclick: restaurer },
      icone ? icone.cloneNode(true) : el('span', { 'aria-hidden': 'true', texte: titre[0] }))));
}

export function fenetresDeLApp(systeme, session) {
  if (!systeme) return [];
  return [...reduites.values()]
    .filter((f) => f.systeme === systeme && (session || !f.privee))
    .map((f) => ({ texte: f.titre, action: f.restaurer }));
}

export function restaurerFenetre(id) {
  return reduites.get(id)?.restaurer() ?? false;
}

export function fermerFenetreReduite(id) {
  reduites.get(id)?.detruire();
}

export function fermerFenetresPrivees() {
  for (const fiche of new Set([...ouvertes, ...reduites.values()])) if (fiche.privee) fiche.detruire();
}

function animerFenetre(fenetre, cible) {
  if (document.body.classList.contains('reduire-animations')) {
    return fenetre.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: 260, easing: 'ease' });
  }
  const depart = rectangle(fenetre);
  const arrivee = cible?.getBoundingClientRect();
  const x = arrivee?.width ? arrivee.left + arrivee.width / 2 : innerWidth / 2;
  const y = arrivee?.height ? arrivee.top + arrivee.height / 2 : innerHeight - 44;
  const mouvement = `translate(${x - depart.x - depart.w / 2}px, ${y - depart.y - depart.h / 2}px) scale(.08)`;
  const images = [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: mouvement }];
  return fenetre.animate(images, {
    duration: 215,
    easing: 'ease-in',
  });
}

export function animerFermeture(fenetre, cible) {
  return animerFenetre(fenetre, cible).finished.catch(() => {});
}

// La fenêtre reste un dialogue natif. Réduire libère sa couche modale, mais conserve son contenu.
export function equiperFenetre(fenetre, barre, { id, titre, systeme, privee = false, conserver = true,
  parent, rappel, focusInitial, autorise = () => true, avantFermer = () => true, surVisibilite = () => {}, source = document.activeElement, ouvrir = true } = {}) {
  const cle = 'nexus-fenetre-' + id;
  const iconeDock = () => systeme && document.querySelector(`#dock [data-systeme="${systeme}"] .tuile`);
  const origine = () => source?.isConnected && source !== document.body ? source.closest('.app')?.querySelector('.tuile') || source : iconeDock();
  const icone = (iconeDock() || source?.closest('.app')?.querySelector('.tuile'))?.cloneNode(true);
  let cadre, plein = false, modePlein = false, occupee = false, fermetureReduction = false, animationEntree;
  let focusReduit;
  try { cadre = bornerFenetre(JSON.parse(localStorage.getItem(cle)), ecran()); } catch { /* stockage bloqué */ }

  function poser(valeur, sauver = false) {
    if (!valeur) return;
    cadre = bornerFenetre(valeur, ecran());
    for (const [c, n] of Object.entries(cadre)) fenetre.style.setProperty('--fenetre-' + c, n + 'px');
    fenetre.classList.add('fenetre-placee');
    if (sauver) try { localStorage.setItem(cle, JSON.stringify(cadre)); } catch { /* stockage bloqué */ }
  }

  const groupe = el('div', { classe: 'commandes-fenetre', role: 'group', 'aria-label': 'Commandes de la fenêtre' });
  const commande = (nom, classe, signe, onclick) => el('button', {
    type: 'button', classe: 'commande-fenetre', 'data-commande': classe, title: nom, 'aria-label': nom, onclick,
  }, el('span', { 'aria-hidden': 'true', texte: signe }));
  const fermer = commande('Fermer', 'fermer', '×', () => void finir(false));
  const reduire = commande('Réduire vers le dock', 'reduire', '−', () => void finir(true));
  const agrandir = commande('Agrandir ou restaurer', 'agrandir', '⤢', basculerPlein);
  agrandir.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown');
  groupe.append(fermer, reduire, agrandir);
  const capsule = el('button', { type: 'button', classe: 'capsule-fenetre', 'aria-label': 'Afficher les commandes de la fenêtre',
    'aria-expanded': 'false', onclick: () => afficherCommandes(groupe.hidden) },
  el('span', { 'aria-hidden': 'true', texte: '•••' }));
  const flottantes = el('div', { classe: 'commandes-flottantes' }, capsule, groupe);
  // En mode agrandi, le bord supérieur révèle la capsule au survol ou au toucher.
  flottantes.addEventListener('pointerdown', (e) => {
    if (plein && e.target === flottantes) capsule.focus({ preventScroll: true });
  });
  fenetre.prepend(flottantes);
  // Canevas : la barre d’app porte toujours une fermeture à gauche. Les apps qui ont déjà la leur la gardent.
  const debut = barre?.classList.contains('barre-app') && barre.querySelector(':scope > .barre-app-debut');
  if (debut && !barre.querySelector('[aria-label^="Fermer "]')) debut.prepend(el('button', { type: 'button', classe: 'barre-app-fermer',
    'aria-label': 'Fermer ' + titre, title: 'Fermer ' + titre, texte: '×', onclick: () => void finir(false) }));
  barre?.classList.add('barre-fenetre');
  fenetre.classList.add('fenetre-portail');

  function afficherCommandes(afficher) {
    groupe.hidden = !afficher;
    capsule.setAttribute('aria-expanded', String(afficher));
    if (afficher) fermer.focus({ preventScroll: true });
  }
  fenetre.addEventListener('pointerdown', (e) => {
    if (!flottantes.contains(e.target)) afficherCommandes(false);
  });

  function basculerPlein() {
    if (occupee || modePlein) return;
    plein = !plein;
    fenetre.classList.toggle('fenetre-plein-ecran', plein);
    agrandir.setAttribute('aria-pressed', String(plein));
    afficherCommandes(false);
    if (plein) fenetre.focus({ preventScroll: true });
    else { poser(cadre); capsule.focus({ preventScroll: true }); }
  }
  const dansHaut = ({ clientX, clientY }) => {
    const { top, left, right } = fenetre.getBoundingClientRect();
    return clientX >= left && clientX <= right && clientY >= top && clientY <= top + 24;
  };
  fenetre.addEventListener('dblclick', (e) => {
    if (dansHaut(e) && document.body.classList.contains('apps-double-clic') && !e.target.closest(interactif)) basculerPlein();
  });

  function saisir(n, direction) {
    let depart;
    n.addEventListener('pointerdown', (e) => {
      if ((direction === 'deplacer' && (!dansHaut(e) || e.target === prise)) || !e.isPrimary || e.button !== 0 || modePlein || plein || occupee || e.target.closest(interactif)) return;
      e.preventDefault();
      const cadreInitial = rectangle(fenetre);
      depart = { cadre: cadreInitial, x: e.clientX, y: e.clientY, id: e.pointerId, bouge: false };
      n.setPointerCapture(e.pointerId);
    });
    n.addEventListener('pointermove', (e) => {
      if (depart?.id !== e.pointerId) return;
      const dx = e.clientX - depart.x, dy = e.clientY - depart.y;
      if (!depart.bouge && Math.hypot(dx, dy) < 4) return;
      depart.bouge = true;
      poser(modifierFenetre(depart.cadre, direction, dx, dy, ecran()));
    });
    const terminer = (e) => {
      if (depart?.id !== e.pointerId) return;
      if (depart.bouge && fenetre.open) poser(cadre, true);
      depart = null;
    };
    for (const evenement of ['pointerup', 'pointercancel', 'lostpointercapture']) n.addEventListener(evenement, terminer);
  }

  saisir(fenetre, 'deplacer');
  fenetre.addEventListener('scroll', () => {
    fenetre.style.setProperty('--fenetre-defilement', fenetre.scrollTop + 'px');
  }, { passive: true });
  const prise = el('span', { classe: 'fenetre-prise', 'data-prise': 'se', 'aria-hidden': 'true' });
  fenetre.append(prise);
  saisir(prise, 'se');
  // Les mêmes opérations géométriques restent possibles depuis les boutons au clavier.
  groupe.addEventListener('keydown', (e) => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!delta || !e.altKey || e.ctrlKey || e.metaKey || modePlein || plein || occupee) return;
    e.preventDefault();
    const [x, y] = delta;
    const direction = e.shiftKey ? (x ? 'e' : 's') : 'deplacer';
    poser(modifierFenetre(rectangle(fenetre), direction, x * 16, y * 16, ecran()), true);
  });

  const accueil = el('button', { type: 'button', classe: 'trait-accueil', 'aria-label': 'Accueil', title: 'Retour à l’accueil' });
  if (accueil.showPopover) accueil.setAttribute('popover', 'manual');
  else accueil.classList.add('trait-accueil-repli');
  fenetre.append(accueil);
  let glissement;
  accueil.addEventListener('pointerdown', (e) => {
    if (e.isPrimary && e.button === 0) { glissement = { id: e.pointerId, y: e.clientY }; accueil.setPointerCapture(e.pointerId); }
  });
  accueil.addEventListener('pointerup', (e) => {
    if (glissement?.id === e.pointerId && (glissement.y - e.clientY > 24 || Math.abs(glissement.y - e.clientY) < 6)) void rejoindreAccueil();   // glissement vers le haut ou simple clic : retour à l'accueil
    glissement = null;
  });
  accueil.addEventListener('pointercancel', () => { glissement = null; });
  accueil.addEventListener('click', () => void rejoindreAccueil());

  async function rejoindreAccueil() {
    if (occupee) return;
    const minimiser = lireOuvertureApps() === 'fenetres';
    for (const f of [...ouvertes].reverse()) {
      if (f.fenetre.open && !(await f.finir(minimiser))) return;
    }
    if (document.querySelector('.bibliotheque-active')) document.querySelector('.biblio-fermer')?.click();
    if (document.body.classList.contains('edition')) document.querySelector('.pastille-barre .ok')?.click();
  }

  function fermerTrait() {
    if (accueil.hidePopover && accueil.matches(':popover-open')) accueil.hidePopover();
  }

  const fiche = { fenetre, titre, icone, privee, systeme: systeme || parent?.systeme, finir, restaurer, detruire };
  const redimensionner = () => { if (!modePlein && cadre && fenetre.open) poser(cadre); };
  function montrer() {
    modePlein = lireOuvertureApps() === 'plein-ecran';
    if (modePlein) plein = false;
    fenetre.classList.toggle('app-plein-ecran', modePlein);
    fenetre.classList.toggle('fenetre-plein-ecran', modePlein || plein);
    agrandir.setAttribute('aria-pressed', String(plein));
    // En plein écran, la capsule disparaît : on sort par la croix de la barre ou par le trait d'accueil.
    flottantes.hidden = modePlein;
    afficherCommandes(false);
    if (modePlein) fermetureReduction = false;
    else poser(cadre);
    // Replace le trait au-dessus du dialogue, même si son événement close est encore en attente.
    fermerTrait();
    fenetre.showModal();
    surVisibilite(true);
    addEventListener('resize', redimensionner);
    ouvertes.add(fiche);
    animationEntree = depuisIcone(origine(), fenetre);
    accueil.showPopover?.();
    if (modePlein && barre && (focusInitial || !document.activeElement?.hasAttribute('autofocus'))) {
      // La croix peut disparaître en plein écran. Poser le focus sur un élément qui survit au premier rendu.
      const cible = focusInitial ?? barre.querySelector('h1') ?? fenetre.querySelector('h1');
      if (cible) {
        if (!focusInitial && !cible.hasAttribute('tabindex')) cible.setAttribute('tabindex', '-1');
        cible.focus({ preventScroll: true });
      }
    }
  }

  async function finir(minimiser) {
    if (occupee || !fenetre.open) return false;
    occupee = true;
    try {
      if (!(await avantFermer(minimiser))) return false;
      if (!fenetre.open) return true;
      const focus = document.activeElement;
      focusReduit = fenetre.contains(focus) && !groupe.contains(focus) ? focus : null;
      fermerTrait();
      animationEntree?.cancel();
      await animerFermeture(fenetre, modePlein ? origine() : iconeDock() || (minimiser ? document.getElementById('dock') : source));
      if (!fenetre.open) return true;
      if (minimiser && document.querySelector('.bibliotheque-active')) document.querySelector('.biblio-fermer')?.click();
      if (minimiser && (conserver || rappel) && document.getElementById('dock')) {
        const precedente = reduites.get(id);
        if (precedente && precedente !== fiche) precedente.detruire();
        fermetureReduction = conserver;
        reduites.set(id, fiche);
      }
      fenetre.close();
      surVisibilite(false);
      ouvertes.delete(fiche);
      removeEventListener('resize', redimensionner);
      if (minimiser) actualiserFenetresReduites();
      // WebKit ne rend pas toujours le focus à l'élément qui avait ouvert le dialogue : on le restitue au lanceur.
      if ((document.activeElement === document.body || document.activeElement?.id === 'pages' || fenetre.contains(document.activeElement)) && source?.isConnected && source !== document.body && source.id !== 'pages') source.focus({ preventScroll: true });
      if (document.activeElement === document.body) document.getElementById('pages')?.focus({ preventScroll: true });
      return true;
    } finally { occupee = false; }
  }

  function restaurer() {
    if (occupee || !reduites.has(id)) return false;
    if (document.querySelector('dialog[open]') && !parent?.fenetre.open) return false;
    if (!autorise() || !rappel && !fenetre.isConnected) { detruire(); return false; }
    if (parent && !parent.fenetre.open && !restaurerFenetre(parent.id)) return false;
    reduites.delete(id);
    if (rappel && !conserver) {
      actualiserFenetresReduites();
      rappel();
      return true;
    }
    montrer();
    if (focusReduit?.isConnected && focusReduit !== accueil) focusReduit.focus({ preventScroll: true });
    actualiserFenetresReduites();
    return true;
  }

  function detruire() {
    if (reduites.get(id) === fiche) reduites.delete(id);
    const dejaNettoyee = !conserver && !fenetre.open;
    fermetureReduction = false;
    if (fenetre.open) fenetre.close();
    else if (!dejaNettoyee) fenetre.dispatchEvent(new Event('close'));
    actualiserFenetresReduites();
  }

  fenetre.addEventListener('cancel', (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    void finir(false);
  });
  fenetre.addEventListener('close', (e) => {
    // Le navigateur envoie close à l’image suivante. Les nettoyages métier ne s’exécutent qu’à la vraie fermeture.
    if (fermetureReduction && e.isTrusted) {
      fermetureReduction = false;
      if (!fenetre.open) ouvertes.delete(fiche);
      e.stopImmediatePropagation();
      return;
    }
    // Une réouverture peut précéder la livraison de l’événement close.
    if (fenetre.open) return;
    animationEntree?.cancel();
    fermerTrait();
    surVisibilite(false);
    ouvertes.delete(fiche);
    removeEventListener('resize', redimensionner);
  }, true);
  if (ouvrir) montrer();
  return { montrer, fermer: () => finir(false) };
}
