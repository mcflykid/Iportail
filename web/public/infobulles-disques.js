const visibles = new Map();
let observateur;
let ecouteInitialisee = false;

export function masquerBulleDisque(bulle) {
  visibles.delete(bulle);
  if (typeof bulle.hidePopover === 'function' && bulle.matches(':popover-open')) bulle.hidePopover();
  bulle.hidden = true;
  bulle.remove();
  if (!visibles.size) { observateur?.disconnect(); observateur = null; }
}

// La couche supérieure échappe aux cadres rognés et transformés des widgets.
export function montrerBulleDisque(bulle, cible) {
  if (!ecouteInitialisee) {
    addEventListener('resize', fermerBulles, { passive: true });
    addEventListener('scroll', fermerBulles, { passive: true, capture: true });
    addEventListener('keydown', e => { if (e.key === 'Escape') fermerBulles(); });
    ecouteInitialisee = true;
  }
  for (const autre of [...visibles.keys()]) if (autre !== bulle) masquerBulleDisque(autre);
  bulle.classList.add('bulle-disque-flottante');
  bulle.setAttribute('popover', 'manual');
  document.body.append(bulle);
  bulle.hidden = false;
  if (typeof bulle.showPopover === 'function' && !bulle.matches(':popover-open')) bulle.showPopover();
  const cadre = cible.getBoundingClientRect();
  const largeur = bulle.getBoundingClientRect().width, hauteur = bulle.getBoundingClientRect().height;
  const x = Math.max(8, Math.min(innerWidth - largeur - 8, cadre.left + cadre.width / 2 - largeur / 2));
  const y = cadre.top >= hauteur + 12 ? cadre.top - hauteur - 8 : Math.min(innerHeight - hauteur - 8, cadre.bottom + 8);
  bulle.style.setProperty('--bulle-disque-x', x + 'px');
  bulle.style.setProperty('--bulle-disque-y', Math.max(8, y) + 'px');
  visibles.set(bulle, cible);
  if (!observateur) {
    observateur = new MutationObserver(() => {
      for (const [b, c] of visibles) if (!c.isConnected) masquerBulleDisque(b);
    });
    observateur.observe(document.body, { childList: true, subtree: true });
  }
}

function fermerBulles() { for (const bulle of [...visibles.keys()]) masquerBulleDisque(bulle); }
