import { el, lienSur } from './dom.js';

// Noms des formats de widget (repris par la rangée de pictogrammes et par les tests).
const nomTaille = (w, h) => w === 2 && h === 2 ? 'Petit' : w === 4 && h === 2 ? 'Moyen' : w === 4 && h === 4 ? 'Grand'
  : w === 4 && h === 6 ? 'Très grand' : `${w} × ${h}`;

export function actionsContextuelles({ session, ouvrir, tailles = [], type, changer, biblio = null,
  fenetres = [], supprimable = true, widgetActif, variantes = [], empilable = false, raccourcis = [], etatService }) {
  const actions = ouvrir ? [{ texte: 'Ouvrir', action: ouvrir }] : [];
  if (biblio && session) {
    if (!biblio.placee) actions.push({ texte: 'Ajouter à l’écran d’accueil', action: () => changer('ajouter-accueil') });
    if (!biblio.placee && biblio.placeDock) actions.push({ texte: 'Ajouter au dock', action: () => changer('ajouter-dock') });
    return actions;
  }
  const commande = (texte, nom, danger = false) => ({ texte, action: () => changer(nom), danger });
  const edition = commande('Modifier l’écran d’accueil', 'edition');
  if (session && (type === 'app' || type === 'systeme')) {
    // Comme sur iPadOS : fenêtres ouvertes, puis raccourcis propres à l'app (quand le portail en connaît), puis « Options › »
    // qui range les commandes d'édition (« Supprimer l'app » en rouge). Les fenêtres passent avant, donc on les place ici.
    if (fenetres.length) actions.push(...fenetres.map((f, i) => i ? f : { ...f, groupe: 'Fenêtres ouvertes' }));
    if (raccourcis.length) actions.push(...raccourcis.map((r, i) => ({ ...r, separe: i === 0 })));
    actions.push({ texte: 'Options', separe: true, enfants: [edition, ...(supprimable ? [commande('Supprimer l’app', 'retirer', true)] : [])] });
  } else if (fenetres.length) actions.push(...fenetres.map((f, i) => i ? f : { ...f, groupe: 'Fenêtres ouvertes' }));
  if (session && type === 'dossier') {
    actions.push(commande('Renommer', 'renommer'), edition, commande('Supprimer le dossier', 'retirer', true));
  }
  if (session && (type === 'widget' || type === 'pile')) {
    if (etatService) actions.push({ texte: 'État du service', action: etatService });
    // Comme sur iPadOS : une rangée de pictogrammes de taille en tête du menu (la taille actuelle est cochée).
    if (tailles.length) actions.unshift({ texte: 'Taille', formats: tailles.toSorted((a, b) => a.w * a.h - b.w * b.h).map(({ w, h, coche }) => ({
      w, h, coche, texte: nomTaille(w, h), action: () => changer('taille', [w, h]),
    })) });
    if (type === 'widget') {
      // Variante : une entrée par variante, la variante actuelle cochée (application immédiate, sans panneau).
      if (variantes.length > 1) actions.push({ texte: 'Variante', enfants: variantes.map(({ id, texte, coche }) => ({
        texte, coche: Boolean(coche), action: () => changer('variante', id) })) });
      actions.push(commande('Modifier le widget', 'modifier'));
      if (empilable) actions.push(commande('Empiler avec…', 'empiler'));
    } else {
      if (widgetActif) actions.push(commande(`Modifier « ${widgetActif.label} »`, 'modifier-widget-actif'));
      actions.push(commande('Modifier la pile', 'modifier'), commande('Ajouter un widget à la pile…', 'empiler-dans-pile'), commande('Dépiler', 'depiler'));
    }
    actions.push(edition, commande(type === 'pile' ? 'Supprimer la pile' : 'Supprimer le widget', 'retirer', true));
  }
  return actions;
}

export function installerMenuContextuel({ options, autorise, surFond = null }) {
  const menu = el('div', { classe: 'menu-contextuel', role: 'menu', 'aria-label': 'Actions de l’élément', hidden: true });
  document.body.append(menu);
  let ancre, derniereTouche, maintien, ignorerClic, version = 0;
  const cible = (n) => n.closest?.('.element:is([data-type="app"],[data-type="widget"],[data-type="pile"],[data-type="dossier"],[data-type="systeme"]), #dock :is(a[data-dock], button[data-systeme]), .bibliotheque [data-biblio-app]')
    || (document.body.classList.contains('session-ouverte') && !document.body.classList.contains('edition') ? n.closest?.('.page[data-p]') : null);   // fond d'une page : « Modifier l'écran d'accueil » (appui long, comme sur iPadOS)
  const annulerMaintien = () => { clearTimeout(maintien?.minuteur); maintien = null; };
  function fermer(retour = false) {
    version++;
    menu.hidden = true;
    menu.replaceChildren();
    ancre?.classList.remove('menu-ancre');
    if (retour) ancre?.focus({ preventScroll: true });
    ancre = null;
  }
  function placer(x, y) {
    menu.style.setProperty('--menu-x', Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px');
    menu.style.setProperty('--menu-y', Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px');
  }
  // Rangée de pictogrammes de taille (un bouton radio par format, la forme du pictogramme suit le rapport largeur/hauteur).
  function dessinerFormats(formats) {
    const rangee = el('div', { classe: 'menu-formats', role: 'group', 'aria-label': 'Taille du widget' }, formats.map((f) => {
      const icone = el('span', { classe: 'menu-format-icone', 'aria-hidden': 'true' });
      icone.style.width = Math.round(24 * f.w / Math.max(f.w, f.h)) + 'px';
      icone.style.height = Math.round(24 * f.h / Math.max(f.w, f.h)) + 'px';
      return el('button', { type: 'button', role: 'menuitemradio', tabindex: '-1', 'aria-label': f.texte, title: f.texte,
        'aria-checked': String(f.coche), onclick: () => { fermer(true); f.action(); } }, icone);
    }));
    return rangee;
  }
  function dessiner(actions, x, y, retourParent) {
    const lignes = actions.flatMap((a) => {
      if (a.formats) return [dessinerFormats(a.formats)];
      const bouton = el('button', {
        type: 'button', role: a.coche === undefined ? 'menuitem' : 'menuitemradio', tabindex: '-1',
        'aria-haspopup': a.enfants ? 'menu' : null, 'aria-checked': a.coche === undefined ? null : String(a.coche),
        onclick: () => {
          if (!a.enfants) { fermer(true); a.action(); return; }
          const r = menu.getBoundingClientRect();
          const sousX = r.right + r.width + 12 <= innerWidth ? r.right + 4 : r.left - r.width - 4 >= 8 ? r.left - r.width - 4 : x;
          dessiner(a.enfants, sousX, r.top, () => {
            dessiner(actions, x, y, retourParent);
            [...menu.querySelectorAll('button')][actions.indexOf(a)]?.focus();
          });
        },
        texte: a.coche ? `✓ ${a.texte}` : a.texte,
      }, a.enfants ? el('span', { 'aria-hidden': 'true', texte: '›' }) : null);
      if (a.danger) bouton.classList.add('menu-danger');
      if (a.groupe) return [el('div', { role: 'separator' }), el('p', { classe: 'menu-groupe', texte: a.groupe }), bouton];
      return a.separe ? [el('div', { role: 'separator' }), bouton] : [bouton];
    });
    menu.replaceChildren(...lignes);
    menu.hidden = false;
    placer(x, y);
    derniereTouche = retourParent;
    (menu.querySelector('.menu-formats [aria-checked="true"]') ?? menu.querySelector('button'))?.focus();
  }
  async function ouvrir(n, x, y) {
    fermer();
    const demande = version;
    const actions = await options(n);
    if (demande !== version || !n.isConnected || !autorise() || !actions.length) return;
    ancre = n;
    if (!n.classList.contains('page')) n.classList.add('menu-ancre');
    dessiner(actions, x, y);
  }
  menu.addEventListener('keydown', (e) => {
    const boutons = [...menu.querySelectorAll('button')], index = boutons.indexOf(document.activeElement);
    const delta = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const rangee = document.activeElement?.closest('.menu-formats');
    if (rangee && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const b = [...rangee.children], i = b.indexOf(document.activeElement);
      b[(i + (e.key === 'ArrowRight' ? 1 : -1) + b.length) % b.length]?.focus();
    } else if (delta) boutons[(index + delta + boutons.length) % boutons.length]?.focus();
    else if (e.key === 'Escape' || e.key === 'ArrowLeft' && derniereTouche) {
      if (derniereTouche) derniereTouche(); else fermer(true);
    } else if (e.key === 'Home') boutons[0]?.focus();
    else if (e.key === 'End') boutons.at(-1)?.focus();
    else if (e.key === 'ArrowRight' && document.activeElement?.hasAttribute('aria-haspopup')) document.activeElement.click();
    else if (e.key === 'Tab') { fermer(true); return; }
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  document.addEventListener('contextmenu', (e) => {
    const n = cible(e.target);
    if (!n || !autorise()) return;
    e.preventDefault(); annulerMaintien();
    // Fond d'une page : comme l'appui long, on entre directement en mode modification (pas de menu intermédiaire).
    if (n.classList.contains('page') && typeof surFond === 'function') { surFond(); return; }
    ouvrir(n, e.clientX, e.clientY);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    const n = cible(e.target);
    if (!n || !autorise()) return;
    e.preventDefault(); e.stopPropagation();
    if (n.classList.contains('page') && typeof surFond === 'function') { surFond(); return; }
    const r = n.getBoundingClientRect(); ouvrir(n, r.left, r.bottom);
  }, true);
  document.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target)) { fermer(); ignorerClic = null; }
    annulerMaintien();
    const n = cible(e.target);
    const fond = Boolean(n?.classList.contains('page')) && typeof surFond === 'function';
    // Comme sur iPadOS : un appui long sur le FOND d'une page entre directement en mode modification (sans menu) ; au toucher et à la souris.
    // Un appui long sur une icône ou un widget (toucher seulement) ouvre son menu.
    if (!n || !e.isPrimary || !autorise() || e.target.closest('.poignee,.retirer')) return;
    if (e.pointerType !== 'touch' && !(fond && e.pointerType === 'mouse' && e.button === 0)) return;
    const x = e.clientX, y = e.clientY;
    maintien = { x, y, minuteur: setTimeout(() => {
      ignorerClic = { n, x, y, jusque: performance.now() + 1200 };
      if (fond) { maintien = null; surFond(); } else ouvrir(n, x, y);
    }, fond && e.pointerType === 'mouse' ? 650 : 500) };
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (maintien && Math.hypot(e.clientX - maintien.x, e.clientY - maintien.y) > 8) annulerMaintien();
    if (ignorerClic && Math.hypot(e.clientX - ignorerClic.x, e.clientY - ignorerClic.y) > 8 && !menu.hidden) fermer();
  }, true);
  for (const evenement of ['pointerup', 'pointercancel']) document.addEventListener(evenement, annulerMaintien, true);
  document.addEventListener('click', (e) => {
    if (ignorerClic && performance.now() < ignorerClic.jusque && ignorerClic.n.contains(e.target)) {
      e.preventDefault(); e.stopImmediatePropagation(); ignorerClic = null;
    }
  }, true);
  addEventListener('resize', () => fermer());
  addEventListener('glisser-accueil', () => fermer());
  return fermer;
}

export function ouvertureContextuelle(n) {
  const actif = n.dataset.type === 'pile' ? n.querySelector('.pile-element.actif') : n;
  const url = lienSur(actif?.dataset.lienWidget || n.getAttribute('href'));
  if (url) return () => window.open(url, '_blank', 'noopener,noreferrer');
  if (n.matches?.('button[data-systeme], .cliquable, [role="button"]') || n.dataset.type === 'dossier') return () => n.click();
  return null;
}
