export function equiperBalayage(etat, ligne, article, bouton, panneau, surAppuiLong) {
  let depart, ignorerClic = false;

  function fermer() {
    if (panneau.contains(panneau.ownerDocument.activeElement)) bouton.focus({ preventScroll: true });
    panneau.hidden = true;
    bouton.setAttribute('aria-expanded', 'false');
    etat.fermer = undefined;
  }

  function ouvrir() {
    if (etat.fermer === fermer) return;
    etat.fermer?.();
    panneau.hidden = false;
    bouton.setAttribute('aria-expanded', 'true');
    etat.fermer = fermer;
  }

  bouton.addEventListener('click', () => panneau.hidden ? ouvrir() : fermer());
  ligne.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panneau.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    fermer();
  });

  // Le navigateur garde le défilement vertical et le zoom. Seul un geste terminé ouvre le panneau.
  article.addEventListener('pointerdown', (event) => {
    ignorerClic = false;
    depart = event.pointerType === 'touch' && event.isPrimary
      ? { id: event.pointerId, x: event.clientX, y: event.clientY, instant: event.timeStamp } : undefined;
  });
  if (surAppuiLong) article.addEventListener('pointermove', (event) => {
    if (depart?.id === event.pointerId && Math.hypot(event.clientX - depart.x, event.clientY - depart.y) > 10)
      depart.instant = undefined;
  });
  const annuler = () => { depart = undefined; };
  article.addEventListener('pointercancel', annuler);
  article.addEventListener('lostpointercapture', annuler);
  article.addEventListener('pointerup', (event) => {
    if (depart?.id !== event.pointerId) return;
    const dx = event.clientX - depart.x;
    const dy = event.clientY - depart.y;
    const duree = event.timeStamp - depart.instant;
    annuler();
    if (surAppuiLong && duree >= 500 && Math.hypot(dx, dy) <= 10) {
      ignorerClic = true;
      surAppuiLong();
      return;
    }
    if (Math.abs(dx) < 40 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
    ignorerClic = true;
    if (dx < 0) ouvrir();
    else if (!panneau.hidden) fermer();
  });
  article.addEventListener('click', (event) => {
    if (!ignorerClic || !event.detail) return;
    ignorerClic = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
