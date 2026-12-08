import { depuisIcone, transitionPossible } from './transition-app.js';
import { el, lienSur } from './dom.js';

let ouverture;

export function animeOuverture({ button, ctrlKey, metaKey, shiftKey, altKey, defaultPrevented }, { edition, reduire }) {
  return button === 0 && !ctrlKey && !metaKey && !shiftKey && !altKey && !defaultPrevented && !edition && !reduire;
}

export function ouvrirAppAnimee(e) {
  const ancre = e.currentTarget;
  const href = lienSur(ancre.href);
  const reduire = !transitionPossible();
  if (!href || !animeOuverture(e, { edition: document.body.classList.contains('edition'), reduire })) return;
  e.preventDefault();
  if (ouverture) { ouverture.fermer(); return; }

  const tuile = ancre.querySelector('.tuile'), photo = tuile?.querySelector('img');
  if (!tuile || !photo) { window.open(href, '_blank', 'noopener,noreferrer'); return; }
  const panneau = el('div', { classe: 'zoom-application', role: 'status', 'aria-label': 'Ouverture de ' + ancre.title },
    el('img', { src: photo.getAttribute('src'), alt: '' }));
  panneau.classList.add('zoom-visible');
  const ecoutes = new AbortController(), options = { signal: ecoutes.signal };
  let minuteur, retour;
  function fermer() {
    if (!ouverture || ouverture.panneau !== panneau) return;
    ouverture = null;
    clearTimeout(minuteur); clearTimeout(retour);
    ecoutes.abort();
    transition?.cancel();
    panneau.classList.remove('zoom-visible');
    panneau.classList.add('zoom-fermeture');
    setTimeout(() => panneau.remove(), 320);
  }
  ouverture = { panneau, fermer };
  document.body.append(panneau);
  const transition = depuisIcone(tuile, panneau);
  panneau.addEventListener('click', (clic) => { if (!clic.target.closest('a, button')) fermer(); }, options);
  window.addEventListener('keydown', (touche) => {
    if (touche.key === 'Escape') { touche.preventDefault(); fermer(); }
  }, options);

  // Onglet bloqué : le lien reste à toucher, avec un bouton Fermer visible (revue du 8 décembre 2026 : seul un toucher
  // dans le vide ou Échap ramenait à l’accueil, sans que rien ne l’indique).
  function proposerLien() {
    panneau.setAttribute('role', 'dialog');
    panneau.setAttribute('aria-label', 'Ouvrir ' + ancre.title);
    panneau.append(el('a', { href, target: '_blank', rel: 'noopener noreferrer', texte: 'Ouvrir ' + ancre.title, onclick: fermer }),
      el('button', { type: 'button', classe: 'zoom-application-fermer', texte: 'Fermer', onclick: fermer }));
    panneau.querySelector('a').focus();
  }
  minuteur = setTimeout(() => {
    // Garder le contexte vide le temps de supprimer opener, puis naviguer avec un lien sans référent.
    const onglet = window.open('about:blank', '_blank');
    if (!onglet) { proposerLien(); return; }
    try {
      onglet.opener = null;
      const lien = onglet.document.createElement('a');
      lien.href = href;
      lien.target = '_self';
      lien.rel = 'noopener noreferrer';
      lien.referrerPolicy = 'no-referrer';
      onglet.document.body.append(lien);
      lien.click();
    } catch {
      onglet.close();
      proposerLien();
      return;
    }
    window.addEventListener('focus', fermer, options);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) fermer(); }, options);
    // Un navigateur peut ouvrir en arrière-plan et ne déclencher aucun changement de focus.
    retour = setTimeout(() => { if (document.hasFocus() && !document.hidden) fermer(); }, 500);
  }, 285);
}
