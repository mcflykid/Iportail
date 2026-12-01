export function ouvrirFeuilleMaison(feuilles, feuille) {
  const fenetre = feuilles.previousElementSibling;
  const controle = new AbortController();
  function placer() {
    // Safari peut perdre l’ancre CSS lorsque la fenêtre et la feuille sont toutes deux modales.
    const cadre = fenetre?.matches('.maison-fenetre.fenetre-placee:not(.fenetre-plein-ecran)')
      ? fenetre.getBoundingClientRect() : null;
    const { left = 0, top = 0, right = innerWidth, bottom = innerHeight } = cadre ?? {};
    const gauche = Math.max(0, left), haut = Math.max(0, top);
    const droite = Math.min(innerWidth, right), bas = Math.min(innerHeight, bottom);
    feuille.style.setProperty('--maison-feuille-inset', `${haut}px ${innerWidth - droite}px ${innerHeight - bas}px ${gauche}px`);
    feuille.style.setProperty('--maison-feuille-largeur', `${droite - gauche}px`);
    feuille.style.setProperty('--maison-feuille-hauteur', `${bas - haut}px`);
  }
  feuilles.append(feuille);
  placer();
  feuille.showModal();
  window.addEventListener('resize', placer, { signal: controle.signal });
  feuille.addEventListener('close', () => controle.abort(), { once: true });
}
