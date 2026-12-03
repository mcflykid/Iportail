// Le dialogue est déjà ouvert pour le clavier. Seule son apparition à l'écran attend la capture de l'icône.
let courante;
export function transitionPossible() {
  return typeof document.startViewTransition === 'function' && !document.body.classList.contains('reduire-animations') &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function depuisIcone(icone, destination) {
  if (!transitionPossible() || courante || !icone?.isConnected || !destination?.isConnected ||
      !icone.getBoundingClientRect().width || icone === destination || destination.contains(icone)) return null;
  const nom = 'ouverture-depuis-icone', racine = document.documentElement;
  const liberer = () => {
    destination.classList.remove('ouverture-en-attente');
    destination.style.removeProperty('view-transition-name');
    icone.style.removeProperty('view-transition-name');
    racine.classList.remove('transition-app');
    courante = null;
  };
  racine.classList.add('transition-app');
  icone.style.viewTransitionName = nom;
  destination.classList.add('ouverture-en-attente');
  try {
    const transition = document.startViewTransition(() => {
      icone.style.removeProperty('view-transition-name');
      destination.classList.remove('ouverture-en-attente');
      if (destination.isConnected) destination.style.viewTransitionName = nom;
    });
    courante = transition;
    transition.ready.catch(()=>{});
    transition.finished.then(liberer, liberer);
    return { cancel: () => transition.skipTransition() };
  } catch { liberer(); return null; }
}
