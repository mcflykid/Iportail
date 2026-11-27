import { el } from '/app/dom.js';
import { curseurLumiere, temperatureLumiere } from '/app/curseur-lumiere.js';
import { libelleEtatLumiere, libelleCauseLumiere, reglerCurseur } from '/app/maison-modele.js';

const DUREE_APPUI = 550;
const PAUSE_REGLAGE = 180;
let appuisWidget;

function isolerAppuiWidget(bouton, commencer) {
  if (!appuisWidget) {
    appuisWidget = new WeakMap();
    // Le menu de l'accueil écoute le document en capture. La lampe a son propre geste.
    // Tous les pointeurs (doigt, souris, trackpad, stylet) : limité au doigt, un clic maintenu à la souris sur une lampe ouvrait
    // le mode modification de l'accueil au lieu de ses réglages (signalé le 26 novembre 2026).
    window.addEventListener('pointerdown', (e) => {
      const appui = appuisWidget.get(e.target.closest?.('button'));
      if (!appui || !appui(e)) return;
      e.stopPropagation();
    }, true);
  }
  appuisWidget.set(bouton, commencer);
}

// Pointer Events gardent le même comportement à la souris, au stylet et au doigt.
export function installerAppuiLong(bouton, ouvrir, { widget = false, autorise = () => true } = {}) {
  let minuteur, point, clavier = false, ignorerClic = false;
  const arreter = () => { clearTimeout(minuteur); point = null; clavier = false; };
  const ouvrirSurAppui = () => {
    arreter();
    if (bouton.disabled || !bouton.isConnected) return;
    ignorerClic = true;
    ouvrir();
  };
  bouton.setAttribute('aria-haspopup', 'dialog');
  function commencer(e) {
    if (!e.isPrimary || e.button !== 0 || bouton.disabled || !autorise()) return false;
    arreter();
    ignorerClic = false;
    point = { id: e.pointerId, x: e.clientX, y: e.clientY };
    minuteur = setTimeout(ouvrirSurAppui, DUREE_APPUI);
    return true;
  }
  if (widget) isolerAppuiWidget(bouton, commencer);
  bouton.addEventListener('pointerdown', commencer);
  bouton.addEventListener('pointermove', (e) => {
    if (point?.id === e.pointerId && Math.hypot(e.clientX - point.x, e.clientY - point.y) > 10) arreter();
  });
  for (const evenement of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) bouton.addEventListener(evenement, arreter);
  bouton.addEventListener('contextmenu', (e) => {
    if (bouton.disabled || !autorise()) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.button !== 2 && ignorerClic && !point) return;
    ouvrirSurAppui();
  });
  bouton.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') { ignorerClic = false; return; }
    e.preventDefault();
    if (clavier || e.repeat) return;
    arreter();
    ignorerClic = false;
    clavier = true;
    minuteur = setTimeout(ouvrirSurAppui, DUREE_APPUI);
  });
  bouton.addEventListener('keyup', (e) => {
    if (e.key !== 'Enter' || !clavier) return;
    e.preventDefault();
    arreter();
    bouton.click();
  });
  bouton.addEventListener('click', (e) => {
    if (!ignorerClic || !e.detail) return;
    ignorerClic = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, { capture: true });
}

const PALETTE = [
  ['Rouge', 0, 'maison-teinte-rouge'], ['Orange', 32, 'maison-teinte-orange'],
  ['Jaune', 55, 'maison-teinte-jaune'], ['Vert', 130, 'maison-teinte-vert'],
  ['Cyan', 185, 'maison-teinte-cyan'], ['Bleu', 224, 'maison-teinte-bleu'],
  ['Violet', 274, 'maison-teinte-violet'], ['Rose', 322, 'maison-teinte-rose'],
];

export function creerFeuilleLampe({ file, commander, source, autorise, signal }) {
  const lampe = file.etat();
  const titre = el('h2', { texte: lampe.nom || 'Lumière' });
  const etat = el('p', { classe: 'maison-detail-etat', role: 'status' });
  const fermer = el('button', { type: 'button', classe: 'maison-detail-fermer', 'aria-label': 'Fermer les réglages de la lampe', autofocus: true, texte: '✕' });
  const controles = el('div', { classe: 'maison-detail-controles' });
  const nuances = el('div', { classe: 'maison-detail-nuances' });
  const actions = el('div', { classe: 'maison-detail-actions' });
  const message = el('p', { classe: 'maison-detail-message', role: 'status' });
  const dialogue = el('dialog', { classe: 'maison-detail-lampe', 'aria-label': titre.textContent, closedby: 'closerequest' },
    el('header', { classe: 'maison-detail-entete' }, titre, fermer, etat), controles, actions, message);
  const actualisations = [];
  const disponible = () => autorise() && file.etat().etat !== 'indisponible';
  let derniereCommande = 0;
  async function envoyer(action, valeur, pause) {
    if (!disponible()) return;
    if (['luminosite', 'couleur', 'blanc'].includes(action) && file.etat().capacites?.[action] !== true) return;
    const revision = ++derniereCommande;
    message.textContent = '';
    if (await commander(action, valeur, pause) === false && revision === derniereCommande) {
      message.textContent = 'La commande a échoué.';
    }
  }

  function curseur(zone, options, action, lire) {
    const formater = options.formater ?? ((v) => v + ' %');
    const ordre = (valeur) => {
      if (lire(file.etat()) !== valeur) void envoyer(action, valeur, PAUSE_REGLAGE);
    };
    const valeur = reglerCurseur(lire(lampe), options.min, options.max);
    const label = curseurLumiere({ ...options, valeur, formater, action: ordre });
    const input = label.querySelector('input');
    const sortie = label.querySelector('output');
    input.addEventListener('input', () => ordre(reglerCurseur(input.value, options.min, options.max)));
    actualisations.push((courant, bloque) => {
      const prochaine = reglerCurseur(lire(courant), options.min, options.max);
      input.disabled = bloque;
      if (Number(input.value) !== prochaine) input.value = prochaine;
      const texte = formater(Number(input.value));
      if (sortie.textContent !== texte) sortie.textContent = texte;
    });
    zone.append(label);
  }
  if (lampe.capacites?.luminosite) {
    const vertical = el('div', { classe: 'maison-detail-vertical' });
    curseur(vertical, { legende: 'Luminosité', min: 1, max: 100 }, 'luminosite', (l) => l.luminosite ?? 100);
    controles.append(vertical);
  }
  if (lampe.capacites?.couleur) {
    const palette = el('fieldset', { classe: 'maison-detail-palette' }, el('legend', { texte: 'Couleur' }));
    for (const [nom, h, classe] of PALETTE) {
      const b = el('button', { type: 'button', classe: 'maison-detail-teinte ' + classe, title: nom, 'aria-label': nom, 'aria-pressed': 'false',
        onclick: () => void envoyer('couleur', { h, s: 100 }, PAUSE_REGLAGE) });
      actualisations.push((courant, bloque) => {
        b.disabled = bloque;
        b.setAttribute('aria-pressed', String(courant.teinte?.h === h && courant.teinte?.s === 100));
      });
      palette.append(b);
    }
    nuances.append(palette);
  }
  if (lampe.capacites?.blanc) {
    const min = lampe.kelvin?.min || 2000, max = lampe.kelvin?.max || 6500;
    curseur(nuances, { legende: 'Blanc', min, max, formater: temperatureLumiere }, 'blanc', (l) => l.kelvin?.actuel ?? min);
    nuances.append(el('div', { classe: 'maison-detail-temperature' }, el('span', { texte: 'Chaud' }), el('span', { texte: 'Froid' })));
  }
  if (nuances.childElementCount) controles.append(nuances);
  if (!controles.childElementCount) controles.hidden = true;
  for (const [action, texte, cible] of [['allumer', 'Allumer', 'on'], ['eteindre', 'Éteindre', 'off']]) {
    const b = el('button', { type: 'button', texte, onclick: () => void envoyer(action) });
    actualisations.push((courant, bloque) => { b.disabled = bloque || courant.etat === cible; });
    actions.append(b);
  }
  function actualiser() {
    const courant = file.etat(), bloque = !disponible();
    const texte = [courant.piece || 'Pièce non renseignée', libelleEtatLumiere(courant), libelleCauseLumiere(courant)].filter(Boolean).join(' · ');
    if (etat.textContent !== texte) etat.textContent = texte;
    for (const maj of actualisations) maj(courant, bloque);
  }
  const fermerFeuille = () => { if (dialogue.open) dialogue.close(); };
  fermer.addEventListener('click', fermerFeuille);
  {
    const dehors = (e) => {
      const { left, right, top, bottom } = dialogue.getBoundingClientRect();
      return e.target === dialogue && (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom);
    };
    let appuiDehors = false;
    dialogue.addEventListener('pointerdown', (e) => { appuiDehors = dehors(e); });
    dialogue.addEventListener('click', (e) => { if (appuiDehors && dehors(e)) fermerFeuille(); });
  }
  signal?.addEventListener('abort', fermerFeuille, { once: true });
  dialogue.addEventListener('close', () => {
    signal?.removeEventListener('abort', fermerFeuille);
    dialogue.remove();
    if (source.isConnected && !signal?.aborted) source.focus({ preventScroll: true });
  }, { once: true });
  // Un appui commencé avant l'ouverture ne peut pas fermer la feuille au relâchement.
  for (const evenement of ['click', 'pointerdown', 'pointerup', 'keydown']) {
    dialogue.addEventListener(evenement, (e) => e.stopPropagation());
  }
  actualiser();
  return { dialogue, actualiser };
}

let cssEnCours = null;
export function chargerFeuilleMaison() {
  let lien = document.querySelector('link[href="/app/modules/maison/maison.css"]');
  if (cssEnCours) return cssEnCours;
  if (lien?.sheet) return Promise.resolve();
  lien ??= el('link', { rel: 'stylesheet', href: '/app/modules/maison/maison.css' });
  cssEnCours = new Promise((resolve, reject) => {
    lien.addEventListener('load', resolve, { once: true });
    lien.addEventListener('error', () => { lien.remove(); reject(new Error('Styles Maison indisponibles')); }, { once: true });
    if (!lien.isConnected) document.head.append(lien);
  }).finally(() => { cssEnCours = null; });
  return cssEnCours;
}
