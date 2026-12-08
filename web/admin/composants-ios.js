import { el } from '/app/dom.js';
import { estCompact } from '/app/seuils.js';

export function groupe(titre, lignes, pied, { panneau = false, nomChoix = titre } = {}) {
  const description = typeof pied === 'string' && pied ? el('p', { classe: 'ios-pied', texte: pied }) : pied || null;
  // Options à coche (#538) : toujours dans un radiogroup nommé. Si toute la liste est faite d’options, c’est la liste elle-même ;
  // si elle mêle options et autres lignes (une action « Nouvelle catégorie… », un interrupteur…), chaque suite d’options
  // consécutives est enveloppée dans son propre radiogroup et les autres lignes restent dehors (#563).
  const elements = [lignes].flat().filter(Boolean);
  const estOption = (l) => l.getAttribute?.('role') === 'radio';
  const toutes = elements.length > 0 && elements.every(estOption);
  const nom = nomChoix || null;
  if (toutes) {
    const liste = el('div', { classe: 'ios-liste verre-reflet reflet-seul', role: 'radiogroup', 'aria-label': nom }, elements);
    clavierChoix(liste, elements);
    return section(liste);
  }
  const enfants = [];
  for (const l of elements) {
    const precedent = enfants.at(-1);
    if (!estOption(l)) enfants.push(l);
    else if (precedent?.classList?.contains('ios-choix-options')) precedent.append(l);
    else enfants.push(el('div', { classe: 'ios-choix-options', role: 'radiogroup', 'aria-label': nom }, l));
  }
  for (const g of enfants) if (g.classList?.contains('ios-choix-options')) clavierChoix(g, [...g.children]);
  return section(el('div', { classe: 'ios-liste verre-reflet reflet-seul' }, enfants));
  function section(liste) {
    return el('section', { classe: 'ios-groupe' + (panneau ? ' bloc' : '') },
      titre ? el('h3', { classe: 'ios-titre-groupe', texte: titre }) : null, liste, description);
  }
}

// Groupe d’options au clavier (motif « radio group ») : un seul arrêt de tabulation (l’option choisie),
// flèches haut/bas (ou gauche/droite) pour passer à l’option voisine en bouclant, Début/Fin pour la première ou la dernière.
// Comme pour un bouton radio natif, aller sur une option la choisit. Le choix redessine souvent le panneau :
// le focus est alors rendu à la même option de la liste reconstruite (même nom de groupe, même rang).
function clavierChoix(liste, options) {
  const active = options.findIndex((o) => o.getAttribute('aria-checked') === 'true');
  // Les lignes sont des <button>, déjà focalisables : l’option active garde son ordre naturel, les autres sortent de la tabulation.
  options.forEach((o, i) => { if (i === Math.max(active, 0)) o.removeAttribute('tabindex'); else o.setAttribute('tabindex', '-1'); });
  liste.addEventListener('keydown', (e) => {
    const i = options.indexOf(e.target.closest?.('[role="radio"]'));
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const n = options.length;
    const cible = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: n - 1 }[e.key];
    if (cible === undefined) return;
    e.preventDefault();
    const rang = (cible + n) % n, nom = liste.getAttribute('aria-label'), racine = liste.getRootNode();
    options[rang].click();
    const suite = options[rang].isConnected ? options[rang]
      : nom && racine.querySelectorAll?.(`[role="radiogroup"][aria-label="${CSS.escape(nom)}"] [role="radio"]`)[rang];
    suite?.focus({ preventScroll: true });
  });
}

export function rangee({
  titre, sousTitre, valeur, icone, avant, controle, onclick, surTitre, destination,
  chevron, coche, rouge, accent, choisie, desactive, classe = '',
}) {
  if (controle?.getAttribute('role') === 'switch') controle.setAttribute('aria-label', titre);
  const actionTitre = surTitre ? { role: 'button', tabindex: '0', onclick: surTitre, onkeydown: (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); surTitre(); }
  } } : {};
  return el(onclick || desactive ? 'button' : 'div', {
    type: onclick || desactive ? 'button' : null, disabled: desactive === true, classe: 'ios-ligne' + (icone ? ' avec-icone' : '') + (rouge ? ' rouge' : '')
      + (accent ? ' accent' : '') + (choisie ? ' choisie' : '') + (classe ? ' ' + classe : ''),
    onclick, 'data-destination': destination, 'aria-current': destination && choisie ? 'page' : null,
    // Ligne à coche : une option, annoncée « sélectionnée » ou non (la coche dessinée reste décorative), #538.
    role: typeof coche === 'boolean' ? 'radio' : null, 'aria-checked': typeof coche === 'boolean' ? String(coche) : null,
  }, icone, avant, el('span', { classe: 'ios-texte', ...actionTitre },
    el('span', { classe: 'ios-titre', texte: titre }), sousTitre ? el('span', { classe: 'ios-sous', texte: sousTitre }) : null),
  valeur != null ? el('span', { classe: 'ios-valeur', texte: valeur }) : null, controle,
  coche ? el('span', { classe: 'ios-coche', 'aria-hidden': 'true', texte: '✓' }) : null,
  chevron ? el('span', { classe: 'ios-chevron', 'aria-hidden': 'true' }) : null);
}

export function interrupteur(actif, change) {
  return el('input', { type: 'checkbox', role: 'switch', classe: 'ios-switch', checked: actif === true,
    onchange: change ? (e) => change(e.currentTarget.checked) : null });
}

export function segmente(libelle, options, valeur, changer, {
  classe = '', classeBouton = '', onglets = false, radios = false, controles,
} = {}) {
  const noeud = el('div', { classe: 'ios-segmente ' + classe,
    role: onglets ? 'tablist' : radios ? 'radiogroup' : 'group', 'aria-label': libelle });
  const boutons = options.map(([id, titre, icone]) => el('button', {
    type: 'button', role: onglets ? 'tab' : radios ? 'radio' : null, classe: classeBouton,
    'aria-controls': controles, onclick: () => choisir(id),
  }, icone, titre));
  function selectionner(id) {
    valeur = id;
    boutons.forEach((bouton, i) => {
      const actif = options[i][0] === valeur;
      bouton.classList.toggle(radios ? 'actif' : 'choisie', actif);
      bouton.setAttribute(onglets ? 'aria-selected' : radios ? 'aria-checked' : 'aria-pressed', String(actif));
      if (onglets || radios) bouton.tabIndex = actif ? 0 : -1;
    });
  }
  function choisir(id) {
    selectionner(id);
    changer(id);
  }
  if (onglets || radios) noeud.addEventListener('keydown', (e) => {
    const index = boutons.indexOf(e.target);
    if (index < 0) return;
    const suivant = { ArrowLeft: (index + boutons.length - 1) % boutons.length,
      ArrowRight: (index + 1) % boutons.length, Home: 0, End: boutons.length - 1 }[e.key];
    if (suivant === undefined) return;
    e.preventDefault();
    boutons[suivant].focus();
    choisir(options[suivant][0]);
  });
  noeud.append(...boutons);
  selectionner(valeur);
  return noeud;
}

export function bordFeuille(rect, largeur, largeurFeuille, marge = 12) {
  if (!rect || estCompact(largeur)) return 'droite';
  const chevauche = (gauche) => Math.max(0, Math.min(rect.right, gauche + largeurFeuille) - Math.max(rect.left, gauche));
  return chevauche(marge) < chevauche(largeur - marge - largeurFeuille) ? 'gauche' : 'droite';
}

export function horsRectangle({ clientX, clientY }, { left, right, top, bottom }) {
  return clientX < left || clientX > right || clientY < top || clientY > bottom;
}

// Le dialogue natif conserve le focus dans la feuille. Le délai ne sert qu’à jouer la sortie.
export function piloterFeuille(dialog, apresFermeture) {
  let minuterie, pressionExterieure = false;
  function fermer(immediat = false) {
    if (!dialog.open) return;
    if (immediat || document.body.classList.contains('reduire-animations') || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      clearTimeout(minuterie);
      minuterie = undefined;
      dialog.close();
    } else if (minuterie === undefined) {
      dialog.classList.add('sortie');
      minuterie = setTimeout(() => fermer(true), 200);
    }
  }
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); fermer(); });
  if (!('closedBy' in dialog)) {
    const dehors = (e) => e.target === dialog && horsRectangle(e, dialog.getBoundingClientRect());
    dialog.addEventListener('pointerdown', (e) => { pressionExterieure = dehors(e); });
    dialog.addEventListener('pointerup', (e) => {
      if (pressionExterieure && dehors(e)) fermer();
      pressionExterieure = false;
    });
    dialog.addEventListener('pointercancel', () => { pressionExterieure = false; });
  }
  dialog.addEventListener('close', () => {
    if (dialog.open) return; // la même feuille peut avoir été rouverte avant l’événement.
    dialog.classList.remove('sortie');
    apresFermeture();
  });
  return {
    ouvrir() {
      clearTimeout(minuterie);
      minuterie = undefined;
      dialog.classList.remove('sortie');
      if (!dialog.open) dialog.showModal();
    },
    fermer,
    poignee() {
      const n = el('div', { classe: 'poignee-feuille', 'aria-hidden': 'true' });
      let depart;
      n.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        depart = { y: e.clientY, id: e.pointerId };
        n.setPointerCapture(e.pointerId);
      });
      n.addEventListener('pointermove', (e) => {
        if (depart?.id === e.pointerId) dialog.style.setProperty('--tirage-feuille', Math.max(0, e.clientY - depart.y) + 'px');
      });
      const terminer = (e) => {
        if (depart?.id !== e.pointerId) return;
        if (e.type === 'pointerup' && e.clientY - depart.y >= 64) fermer();
        depart = undefined;
        dialog.style.removeProperty('--tirage-feuille');
      };
      n.addEventListener('pointerup', terminer);
      n.addEventListener('pointercancel', terminer);
      return n;
    },
  };
}

// Le dialogue garde le focus dans la feuille et le restitue au bouton à la fermeture.
export function menuChoix(titre, options, valeur, changer = () => {}, { recherche = false } = {}) {
  const texte = el('span', { classe: 'choix-ios-valeur' });
  const bouton = el('button', { type: 'button', classe: 'choix-ios-bouton', 'aria-haspopup': 'dialog' },
    texte, el('span', { 'aria-hidden': 'true', texte: '⌄' }));
  const maj = () => {
    const option = options.find((o) => o.id === valeur);
    texte.textContent = option?.court ?? option?.nom ?? '';
    bouton.setAttribute('aria-label', titre + (texte.textContent ? ' : ' + texte.textContent : ''));
  };
  maj();
  bouton.addEventListener('click', () => {
    const liste = el('div', { classe: 'choix-ios-liste' });
    const fermer = el('button', { type: 'button', 'aria-label': 'Fermer', texte: '×', onclick: () => dialogue.close() });
    const libelleRecherche = typeof recherche === 'string' ? recherche : 'Rechercher un service';
    const filtre = recherche ? el('input', { type: 'search', placeholder: libelleRecherche, 'aria-label': libelleRecherche }) : null;
    const dialogue = el('dialog', { classe: 'choix-ios-dialogue', 'aria-label': titre },
      el('header', {}, el('strong', { texte: titre }), fermer), filtre, liste);
    const cle = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
    const dessiner = () => {
      const visibles = options.filter((o) => cle(o.nom).includes(cle(filtre?.value ?? '')));
      liste.replaceChildren(...visibles.map((o) => el('button', {
        type: 'button', 'aria-pressed': String(o.id === valeur), onclick: () => {
          valeur = o.id; maj(); dialogue.close(); changer(valeur);
        },
      }, o.icone ? el('img', { src: o.icone, alt: '' }) : null,
      el('span', { texte: o.nom }), o.id === valeur ? el('b', { texte: '✓', 'aria-hidden': 'true' }) : null)));
      if (!visibles.length) liste.append(el('p', { role: 'status', texte: 'Aucun résultat.' }));
    };
    filtre?.addEventListener('input', dessiner);
    const proprietaire = bouton.closest('dialog') ?? document.body;
    const retirer = () => { proprietaire.removeEventListener('close', retirer); dialogue.remove(); };
    proprietaire.addEventListener('close', retirer, { once: true });
    dialogue.addEventListener('close', () => {
      retirer();
      if (bouton.isConnected) bouton.focus({ preventScroll: true });
    }, { once: true });
    // Rattaché au contrôle pour disparaître avec la rangée lors d’un nouveau rendu.
    bouton.parentElement.append(dialogue);
    dessiner();
    dialogue.showModal();
    (filtre ?? liste.querySelector('[aria-pressed="true"]') ?? fermer).focus();
  });
  return { bouton, get value() { return valeur; } };
}
