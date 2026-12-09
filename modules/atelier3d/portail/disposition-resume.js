// Résumé sur deux colonnes (iPad debout, #863) : les statistiques et la file rejoignent la colonne de la
// caméra, pour que les deux colonnes aient une hauteur voisine et tiennent à l’écran au zoom 1. À une ou
// trois colonnes, chaque carte reprend sa place.
export function equilibrerColonnes(grille, deplacements) {
  const placer = () => {
    if (!grille.offsetWidth) return;
    const deux = getComputedStyle(grille).gridTemplateColumns.split(' ').length === 2;
    for (const { bloc, origine, accueil, avant } of deplacements) {
      const parent = deux ? accueil : origine;
      if (bloc.parentNode !== parent) parent.insertBefore(bloc, deux ? avant : null);
    }
  };
  // Déplacement à l’image suivante : changer la taille observée pendant le rappel est signalé en erreur par WebKit.
  new ResizeObserver(() => requestAnimationFrame(placer)).observe(grille);
}
