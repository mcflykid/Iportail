const noms = ['actualites-transition-titre', 'actualites-transition-image'];

export function creerTransitionArticle(doc, mouvementAutorise) {
  let annulerCourante;

  function annuler() {
    annulerCourante?.();
  }

  function jouer(avant, mettreAJour) {
    annuler();
    if (typeof doc.startViewTransition !== 'function' || !mouvementAutorise() || !avant[0]?.getClientRects().length) {
      mettreAJour();
      return;
    }

    const racine = doc.documentElement;
    let apres = [], transition;
    const effacer = (elements) => elements.forEach((element) => element?.style.removeProperty('view-transition-name'));
    const nommer = (elements) => elements.forEach((element, index) => {
      if (element?.getClientRects().length) element.style.viewTransitionName = noms[index];
    });
    function liberer() {
      if (annulerCourante !== interrompre) return;
      effacer(avant);
      effacer(apres);
      delete racine.dataset.transitionActualites;
      annulerCourante = undefined;
    }
    function interrompre() {
      liberer();
      transition?.skipTransition();
    }

    annulerCourante = interrompre;
    racine.dataset.transitionActualites = '';
    nommer(avant);
    try {
      transition = doc.startViewTransition(() => {
        if (annulerCourante !== interrompre) return;
        effacer(avant);
        apres = mettreAJour();
        nommer(apres);
      });
    } catch {
      liberer();
      mettreAJour();
      return;
    }
    transition.ready.catch(() => {});
    transition.finished.then(liberer, liberer);
  }

  return { jouer, annuler };
}
