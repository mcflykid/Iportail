import { el } from './dom.js';

export function renommerDossier(disposition, id, nom) {
  if (typeof nom !== 'string' || !Object.hasOwn(disposition.dossiers, id)) return false;
  const label = nom.trim();
  if (!label || label.length > 40) return false;
  disposition.dossiers[id].label = label;
  return true;
}

export function sortirAppDuDossier(disposition, id, app, p, place) {
  const dossier = disposition.dossiers[id], page = disposition.pages[p];
  if (!dossier?.enfants.includes(app) || !page?.elements.some((it) => it.type === 'dossier' && it.id === id) ||
      !place || !Number.isInteger(place.col) || !Number.isInteger(place.lig) ||
      place.col < 0 || place.col >= 12 || place.lig < 0 || place.lig >= 16 ||
      page.elements.some((it) => it.col <= place.col && it.col + it.w > place.col && it.lig <= place.lig && it.lig + it.h > place.lig)) return false;
  dossier.enfants = dossier.enfants.filter((a) => a !== app);
  page.elements.push({ type: 'app', id: app, col: place.col, lig: place.lig, w: 1, h: 1 });
  if (!dossier.enfants.length) {
    delete disposition.dossiers[id];
    for (const page of disposition.pages) page.elements = page.elements.filter((it) => it.type !== 'dossier' || it.id !== id);
  }
  return true;
}

export function ajouterAppAuDossier(disposition, source, cible, nouvelId) {
  const { id, page } = source;
  const app = disposition.apps[id];
  const elements = disposition.pages[page]?.elements;
  const placement = elements?.find((it) => it.type === 'app' && it.id === id);
  if (!app || cible === placement || !(page === undefined ? disposition.dock.includes(id) : placement)) return null;
  if (cible.type === 'dossier') {
    const dossier = disposition.dossiers[cible.id];
    if (!dossier || dossier.enfants.includes(id)) return null;
    dossier.enfants.push(id);
  } else {
    const autre = disposition.apps[cible.id];
    if (cible.type !== 'app' || !autre || cible.id === id || Object.hasOwn(disposition.dossiers, nouvelId)) return null;
    const proposition = autre.label + ' et ' + app.label;
    const label = proposition.length <= 40 ? proposition : autre.label.slice(0, 40).trim();
    disposition.dossiers[nouvelId] = { label, enfants: [cible.id, id] };
    Object.assign(cible, { type: 'dossier', id: nouvelId });
  }
  if (page === undefined) disposition.dock = disposition.dock.filter((a) => a !== id);
  else disposition.pages[page].elements = elements.filter((it) => it !== placement);
  return cible.id;
}

// Le titre et le panneau partagent le même dialogue et la même fermeture modale.
export function ouvrirDialogueDossier({ label, titre, grille, message, depuis, edition = false }) {
  const zone = document.getElementById('dossier');
  const entete = el('header', { classe: 'dossier-entete' }, titre);
  const panneau = el('div', { classe: 'dossier-panneau' }, grille, message);
  const dialog = el('dialog', { classe: 'dossier-carte dossier-accueil', 'aria-label': label, closedby: 'any' }, entete, panneau);
  if (depuis) {
    const r = depuis.getBoundingClientRect();
    dialog.style.setProperty('--origine', `calc(${r.left + r.width / 2}px - (100vw - 100%) / 2) calc(${r.top + r.height / 2}px - (100dvh - 100%) / 2)`);
  }
  let dehors = false;
  dialog.addEventListener('pointerdown', (e) => { dehors = e.target === dialog; });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && dehors || !edition && entete.contains(e.target)) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (zone.firstElementChild !== dialog) return;
    document.body.classList.remove('dossier-ouvert');
    zone.hidden = true;
    dialog.remove();
    const ancre = depuis?.isConnected ? depuis : document.getElementById('pages');
    ancre?.focus({ preventScroll: true });
  }, { once: true });
  zone.hidden = false;
  zone.replaceChildren(dialog);
  dialog.showModal();
  document.body.classList.add('dossier-ouvert');
  dispatchEvent(new Event('dossier-ouvert'));
  return { dialog, panneau };
}
