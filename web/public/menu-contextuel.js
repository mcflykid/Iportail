import { el, lienSur } from './dom.js';
import { iconeTaille, libelleTaille, trierTailles } from './formats-widgets.js';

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
    if (tailles.length) actions.unshift({ texte: 'Taille', formats: trierTailles(tailles.map(({ w, h }) => [w, h])).map(([w, h]) => ({
      w, h, texte: libelleTaille(w, h), coche: tailles.some((t) => t.coche && t.w === w && t.h === h),
      indisponible: tailles.some((t) => t.indisponible && t.w === w && t.h === h),
      action: () => changer('taille', [w, h]),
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
    // Comme sur iPadOS, le menu se pose à côté de l’élément et ne le couvre pas : dessous, sinon dessus, sinon à côté.
    // Il n’apparaît donc pas sous le pointeur, qui surlignerait une ligne au hasard (revue du 8/12/2026).
    const r = ancre && !ancre.classList.contains('page') ? ancre.getBoundingClientRect() : null;
    if (r) {
      const l = menu.offsetWidth, h = menu.offsetHeight, m = 8;
      const gauche = Math.max(m, Math.min(r.left, innerWidth - l - m));
      if (r.bottom + m + h <= innerHeight - m) [x, y] = [gauche, r.bottom + m];
      else if (r.top - m - h >= m) [x, y] = [gauche, r.top - m - h];
      else if (r.right + m + l <= innerWidth - m) [x, y] = [r.right + m, r.top];
      else if (r.left - m - l >= m) [x, y] = [r.left - m - l, r.top];
    }
    menu.style.setProperty('--menu-x', Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px');
    menu.style.setProperty('--menu-y', Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px');
  }
  // Rangée des tailles : le pictogramme et le nom restent visibles quand la place manque.
  function dessinerFormats(formats) {
    return el('div', { classe: 'menu-formats', role: 'group', 'aria-label': 'Taille du widget' }, formats.map((f) =>
      el('button', { type: 'button', tabindex: '-1', 'aria-label': 'Taille ' + f.texte,
        title: f.indisponible ? 'Pas de place sur cette page' : `${f.texte} (${f.w} × ${f.h} cases)`,
        'aria-pressed': String(f.coche), disabled: f.indisponible ? true : null,
        onclick: () => { fermer(true); f.action(); } },
      iconeTaille(f.w, f.h), el('span', { texte: f.texte }))));
  }
  function dessiner(actions, x, y, retourParent) {
    const lignes = actions.flatMap((a) => {
      if (a.formats) return [dessinerFormats(a.formats)];
      const bouton = el('button', {
        type: 'button', role: a.coche === undefined ? 'menuitem' : 'menuitemradio', tabindex: '-1',
        'aria-haspopup': a.enfants ? 'menu' : null, 'aria-checked': a.coche === undefined ? null : String(a.coche),
        onclick: () => {
          if (!a.enfants) { fermer(true); a.action(); return; }
          // Le sous-menu remplace le menu à la même place, avec une ligne « ‹ Retour » en tête (comme sur iPadOS).
          dessiner(a.enfants, x, y, () => {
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
    const retour = retourParent && el('button', { type: 'button', role: 'menuitem', tabindex: '-1', classe: 'menu-retour', onclick: retourParent },
      el('span', { 'aria-hidden': 'true', texte: '‹' }), 'Retour');
    menu.replaceChildren(...[retour, retour && el('div', { role: 'separator' }), ...lignes].filter(Boolean));
    menu.hidden = false;
    // Aucune ligne n’est surlignée par le seul passage du pointeur tant qu’il n’a pas bougé dans le menu.
    menu.classList.add('menu-sans-survol');
    placer(x, y);
    derniereTouche = retourParent;
    (menu.querySelector('.menu-formats [aria-pressed="true"]') ?? menu.querySelector('button:not(.menu-retour):not(:disabled)'))?.focus();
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
  menu.addEventListener('pointermove', () => menu.classList.remove('menu-sans-survol'));
  menu.addEventListener('keydown', (e) => {
    const boutons = [...menu.querySelectorAll('button:not(:disabled)')], rangee = document.activeElement?.closest('.menu-formats');
    // Haut et bas : la rangée des tailles compte pour une seule ligne (on y revient sur la taille actuelle) ; gauche et droite la parcourent.
    const choisie = menu.querySelector('.menu-formats [aria-pressed="true"]') ?? menu.querySelector('.menu-formats button:not(:disabled)');
    const lignes = boutons.filter((b) => !b.closest('.menu-formats') || b === (rangee ? document.activeElement : choisie));
    const index = lignes.indexOf(document.activeElement);
    const delta = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (rangee && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const b = [...rangee.querySelectorAll('button:not(:disabled)')], i = b.indexOf(document.activeElement);
      b[(i + (e.key === 'ArrowRight' ? 1 : -1) + b.length) % b.length]?.focus();
    } else if (delta) lignes[(index + delta + lignes.length) % lignes.length]?.focus();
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
    // Fond d'une page : le clic droit ouvre un petit menu (comme sur un bureau) ; seul l'appui long entre directement en modification.
    ouvrir(n, e.clientX, e.clientY);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    const n = cible(e.target);
    if (!n || !autorise()) return;
    e.preventDefault(); e.stopPropagation();
    const r = n.classList.contains('page') ? { left: innerWidth / 2, bottom: innerHeight / 3 } : n.getBoundingClientRect();
    ouvrir(n, r.left, r.bottom);
  }, true);
  document.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target)) { fermer(); ignorerClic = null; }
    annulerMaintien();
    const n = cible(e.target);
    const fond = Boolean(n?.classList.contains('page')) && typeof surFond === 'function';
    // Comme sur iPadOS : un appui long sur le FOND d'une page entre directement en mode modification (sans menu) ; au toucher et à la souris.
    // Un appui long sur une icône ou un widget (toucher seulement) ouvre son menu.
    if (!n || !e.isPrimary || !autorise() || e.target.closest('.poignee,.redim-widget,.retirer')) return;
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
