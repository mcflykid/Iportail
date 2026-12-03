import { el, svg } from './dom.js';
import { api, lireCsrf } from './connexion.js';

const NOMS = Object.freeze({ appletv: 'Apple TV', 'freebox-player': 'Freebox Player' });
const ETATS = Object.freeze({ allumee: 'Allumée', veille: 'En veille', inconnu: 'État inconnu' });
const CLAVIER = Object.freeze({
  ArrowUp: 'haut', ArrowDown: 'bas', ArrowLeft: 'gauche', ArrowRight: 'droite',
  Enter: 'selection', Escape: 'retour', ' ': 'lecture-pause', '+': 'volume-plus', '-': 'volume-moins',
});
const ICONES = {
  fermer: 'M6 6l12 12M18 6L6 18',
  retour: 'm14 5-7 7 7 7',
  accueil: 'M3 5h18v12H3zM8 21h8',
  menu: 'M5 6h14M5 12h14M5 18h14',
  'lecture-pause': 'M5 5v14l9-7zM17 6v12M21 6v12',
  muet: 'M3 9h4l5-4v14l-5-4H3zM16 9l5 6m0-6-5 6',
  alimentation: 'M12 3v9m5-6a8 8 0 1 1-10 0',
  'volume-plus': 'M5 12h14M12 5v14',
  'volume-moins': 'M5 12h14',
  haut: 'm7 13 5-5 5 5', bas: 'm7 11 5 5 5-5',
  gauche: 'm13 7-5 5 5 5', droite: 'm11 7 5 5-5 5',
  distance: 'M9 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm1 5h4m-4 5h4m-4 4h1',
};

const icone = (nom) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none',
  stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
svg('path', { d: ICONES[nom] }));

const autorise = () => Boolean(lireCsrf()) && document.body.classList.contains('session-ouverte');
const ROUTE = 'prive/telecommande';
const EXPLICATION_FREEBOX = {
  incompatible: 'Ce Player n’accepte pas la télécommande réseau',
  'code-refuse': 'Le Player a refusé le code de télécommande réseau.',
  indisponible: 'Freebox Player injoignable.',
};

async function lireTelecommandes() {
  const r = await api(ROUTE);
  if (r.statut === 401) dispatchEvent(new CustomEvent('session-expiree'));
  return r.ok ? r.donnees : null;
}

export function etatTelecommande(appareil) {
  return ETATS[appareil.etat] ?? ETATS.inconnu;
}

export function messageFreebox(etat) {
  return Object.hasOwn(EXPLICATION_FREEBOX, etat) ? EXPLICATION_FREEBOX[etat] : '';
}

export function boutonTelecommande(appareil, { compact = false, surFermeture } = {}) {
  if (!autorise()) return null;
  return el('button', { type: 'button', classe: 'telecommande-raccourci', 'aria-label': 'Télécommande ' + NOMS[appareil],
    title: 'Télécommande ' + NOMS[appareil], 'aria-haspopup': 'dialog',
    onclick(e) {
      e.stopPropagation();
      if (document.body.classList.contains('edition')) return;
      const feuille = ouvrirTelecommande(appareil);
      if (surFermeture) feuille?.addEventListener('close', surFermeture, { once: true });
    },
  }, icone('distance'), compact ? null : 'Télécommande');
}

function suivrePointeur(bouton, { debut, fin, annuler }) {
  let pointeur = null;
  function terminer(e, action) {
    if (e.pointerId !== pointeur) return;
    pointeur = null;
    action(e);
  }
  bouton.addEventListener('pointerdown', (e) => {
    if (pointeur !== null || !e.isPrimary || e.button !== 0 || bouton.disabled) return;
    pointeur = e.pointerId;
    bouton.setPointerCapture(pointeur);
    debut(e);
  });
  bouton.addEventListener('pointerup', (e) => terminer(e, fin));
  bouton.addEventListener('pointercancel', (e) => terminer(e, annuler));
  bouton.addEventListener('lostpointercapture', (e) => terminer(e, annuler));
}

export function ouvrirTelecommande(prefere) {
  if (!autorise() || document.querySelector('.telecommande-feuille[open]')) return;
  const feuille = el('dialog', { classe: 'telecommande-feuille', 'aria-labelledby': 'telecommande-titre' });
  const fermer = el('button', { type: 'button', classe: 'telecommande-fermer',
    'aria-label': 'Fermer la télécommande', onclick: () => feuille.close() }, icone('fermer'));
  const selecteur = el('div', { classe: 'telecommande-selecteur', role: 'group', 'aria-label': 'Appareil à commander' });
  const retour = el('p', { classe: 'telecommande-statut', role: 'status', texte: 'Chargement des appareils…' });
  const commandes = el('section', { classe: 'telecommande-commandes', 'aria-label': 'Commandes', hidden: true });
  const pave = el('button', { type: 'button', classe: 'telecommande-pave', 'aria-label': 'Pavé tactile, sélectionner',
    'aria-describedby': 'telecommande-geste', onclick: (e) => { if (e.detail === 0) void envoyer('selection'); } },
  ...['haut', 'gauche', 'droite', 'bas'].map((sens) => icone(sens)),
  el('span', { texte: 'OK', 'aria-hidden': 'true' }));
  const clavier = el('input', { type: 'text', id: 'telecommande-texte', autocomplete: 'off', spellcheck: 'false' });
  const soumettre = el('button', { type: 'submit', texte: 'Envoyer', disabled: true });
  const saisie = el('form', { classe: 'telecommande-saisie', onsubmit: async (e) => {
    e.preventDefault();
    const texte = clavier.value;
    if (texte.trim() && [...texte].length <= 64 && await envoyer('texte', texte) && clavier.value === texte) {
      clavier.value = '';
      verifierTexte();
    }
  } }, el('label', { for: clavier.id, texte: 'Texte à saisir sur la TV' }), clavier, soumettre);
  const verifierTexte = () => {
    soumettre.disabled = clavier.disabled || !clavier.value.trim() || [...clavier.value].length > 64;
    clavier.setCustomValidity([...clavier.value].length > 64 ? '64 caractères maximum.' : '');
  };
  clavier.addEventListener('input', verifierTexte);

  const boutons = new Map();
  const ligne = el('div', { classe: 'telecommande-boutons' });
  const volume = el('div', { classe: 'telecommande-volume', role: 'group', 'aria-label': 'Volume' });
  for (const [touche, libelle] of [
    ['retour', 'Retour'], ['accueil', 'Accueil'], ['menu', 'Menu'], ['lecture-pause', 'Lecture ou pause'],
    ['muet', 'Muet'], ['alimentation', 'Marche ou veille'], ['volume-plus', 'Augmenter le volume'], ['volume-moins', 'Baisser le volume'],
  ]) {
    const bouton = el('button', { type: 'button', 'aria-label': libelle, title: libelle }, icone(touche));
    boutons.set(touche, bouton);
    if (touche.startsWith('volume-')) {
      volume.append(bouton);
      suivrePointeur(bouton, {
        debut() { maintien = Symbol(touche); void repeter(maintien); },
        fin: arreterMaintien,
        annuler: arreterMaintien,
      });
      async function repeter(geste) {
        await envoyer(touche);
        if (maintien === geste && feuille.open && autorise() && prises.has(touche)) {
          repetition = setTimeout(repeter, 280, geste);
        }
      }
      bouton.addEventListener('click', (e) => { if (e.detail === 0) void envoyer(touche); });
    } else {
      ligne.append(bouton);
      bouton.addEventListener('click', () => void envoyer(touche === 'alimentation' ? alimentation() : touche));
    }
  }

  const corps = el('div', { classe: 'telecommande-grille' }, pave, volume, ligne);
  commandes.append(corps, el('p', { id: 'telecommande-geste', classe: 'telecommande-geste',
    texte: 'Glissez pour naviguer, touchez pour sélectionner.' }), saisie);
  feuille.append(el('div', { classe: 'telecommande-poignee', 'aria-hidden': 'true' }),
    el('header', { classe: 'telecommande-entete' }, el('h1', { id: 'telecommande-titre', autofocus: true, tabindex: -1, texte: 'Télécommande' }), fermer),
    selecteur, commandes, retour);

  let appareil = null, prises = new Set(), debutGeste, repetition, maintien, attente = false, dernierEnvoi = -Infinity, noteFreebox = '';
  const alimentation = () => appareil?.id === 'appletv' ? (appareil.etat === 'allumee' ? 'veille' : 'reveil') : 'alimentation';
  suivrePointeur(pave, {
    debut(e) { debutGeste = [e.clientX, e.clientY, performance.now()]; },
    fin(e) {
      const [x, y, depart] = debutGeste;
      const dx = e.clientX - x, dy = e.clientY - y;
      const touche = Math.max(Math.abs(dx), Math.abs(dy)) >= 22
        ? (Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'droite' : 'gauche') : (dy > 0 ? 'bas' : 'haut'))
        : (performance.now() - depart >= 500 && prises.has('selection-longue') ? 'selection-longue' : 'selection');
      void envoyer(touche);
    },
    annuler() {},
  });

  feuille.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.target === clavier) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('button')) return;
    const touche = Object.hasOwn(CLAVIER, e.key) ? CLAVIER[e.key] : null;
    if (!touche || !appareil || !prises.has(touche)) return;
    e.preventDefault();
    if (e.key === 'Escape') e.stopPropagation();
    void envoyer(touche);
  });

  function arreterMaintien() {
    maintien = null;
    clearTimeout(repetition);
  }

  function choisir(cible) {
    arreterMaintien();
    if (appareil?.id !== cible?.id) clavier.value = '';
    appareil = cible;
    prises = new Set(cible?.touches ?? []);
    commandes.hidden = !cible;
    pave.disabled = !prises.has('selection');
    for (const [touche, bouton] of boutons) bouton.disabled = !prises.has(touche === 'alimentation' ? alimentation() : touche);
    const marche = boutons.get('alimentation');
    const libelle = cible?.id !== 'appletv' ? 'Marche ou veille' : cible.etat === 'allumee' ? 'Mettre en veille' : 'Réveiller';
    marche.title = libelle;
    marche.setAttribute('aria-label', libelle);
    clavier.disabled = !prises.has('texte');
    if (clavier.disabled) clavier.value = '';
    verifierTexte();
    for (const bouton of selecteur.children) bouton.setAttribute('aria-pressed', String(bouton.dataset.appareil === cible?.id));
    retour.textContent = noteFreebox;
  }

  async function charger(id, conserverRetour = '') {
    const liste = await lireTelecommandes();
    if (!feuille.open || !autorise()) return;
    const appareils = liste?.appareils ?? [];
    noteFreebox = messageFreebox(liste?.freebox);
    const focus = document.activeElement?.dataset.appareil;
    selecteur.replaceChildren(...appareils.map((a) => el('button', { type: 'button', 'data-appareil': a.id,
      onclick: () => choisir(a),
    }, el('span', { classe: 'telecommande-appareil-nom', texte: NOMS[a.id] }),
    el('span', { classe: 'telecommande-appareil-etat', 'data-etat': a.etat, texte: etatTelecommande(a) }))));
    choisir(appareils.find((a) => a.id === id) ?? appareils[0]);
    if (focus) [...selecteur.children].find((b) => b.dataset.appareil === focus)?.focus();
    retour.textContent = conserverRetour || noteFreebox || (appareils.length ? '' :
      liste ? 'Aucun appareil configuré.' : 'Télécommande indisponible.');
  }

  async function envoyer(touche, texte) {
    if (!feuille.open || !autorise() || !prises.has(touche) || attente || performance.now() - dernierEnvoi < 250) return false;
    const cible = appareil;
    attente = true;
    dernierEnvoi = performance.now();
    retour.textContent = noteFreebox;
    const r = await api(ROUTE, { method: 'POST', corps: { appareil: cible.id, touche, ...(texte !== undefined ? { texte } : {}) } });
    attente = false;
    if (r.statut === 401) {
      if (feuille.open) feuille.close();
      dispatchEvent(new CustomEvent('session-expiree'));
      return false;
    }
    if (!feuille.open || !autorise() || appareil !== cible) return false;
    if (cible.id === 'freebox-player' && [409, 422].includes(r.statut)) {
      await charger(null, messageFreebox(r.statut === 422 ? 'incompatible' : 'code-refuse'));
    }
    else if (!r.ok) retour.textContent = r.statut === 429 ? 'Réessayez dans un instant.'
      : r.statut === 409 && touche === 'texte' ? 'Ouvrez un champ de texte sur l’Apple TV.'
      : 'Commande indisponible.';
    else if (['veille', 'reveil'].includes(touche)) await charger(cible.id);
    return r.ok;
  }

  const fermerSiVerrouille = () => { if (!autorise() && feuille.open) feuille.close(); };
  const controle = new AbortController();
  addEventListener('blur', arreterMaintien, { signal: controle.signal });
  const observation = new MutationObserver(fermerSiVerrouille);
  observation.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  addEventListener('session-expiree', () => { if (feuille.open) feuille.close(); }, { signal: controle.signal });
  feuille.addEventListener('close', () => {
    arreterMaintien();
    controle.abort();
    observation.disconnect();
    clavier.value = '';
    feuille.remove();
  }, { once: true });

  document.body.append(feuille);
  feuille.showModal();
  void charger(prefere);
  return feuille;
}
