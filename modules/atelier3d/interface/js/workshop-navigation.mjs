import { tr } from './workshop-ui.mjs';

/** Gère la navigation responsive : colonne à gauche dès 1100 px, menu Sections en dessous (#544). */
export function initializeWorkshopNavigation() {
  const toggle = document.getElementById('section-menu-toggle');
  const navigation = document.getElementById('atelier-tabs');
  const shell = document.querySelector('.printer-shell');
  if (!toggle || !navigation || !shell || toggle.dataset.initialized === 'true') return;
  toggle.dataset.initialized = 'true';
  const menuName = tr('Sections');
  toggle.setAttribute('aria-label', menuName);
  const compact = window.matchMedia('(max-width: 1099px)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  navigation.dataset.open = 'false';
  navigation.dataset.phase = '';
  const tabs = [...navigation.querySelectorAll('[data-tab]')];
  tabs.forEach((tab, index) => {
    tab.style.setProperty('--tile-index', index);
    tab.style.setProperty('--tile-exit-index', tabs.length - index - 1);
  });
  let phase = 0, closeTimer = 0;
  let mobileLabel = document.getElementById('section-menu-current');
  if (!mobileLabel) {
    mobileLabel = document.createElement('span');
    mobileLabel.id = 'section-menu-current';
    mobileLabel.className = 'section-menu-current';
    mobileLabel.setAttribute('aria-hidden', 'true');
    toggle.append(mobileLabel);
  }
  const currentButton = () => navigation.querySelector('[data-tab][aria-current="page"]');
  // Le trait est hors du flux. Il suit le bouton actif sans redimensionner la navigation.
  const markerLayer = document.createElement('span');
  markerLayer.className = 'atelier-navigation-marker-layer';
  markerLayer.setAttribute('aria-hidden', 'true');
  const marker = document.createElement('span');
  marker.className = 'atelier-navigation-marker';
  markerLayer.append(marker);
  navigation.append(markerLayer);
  const placeMarker = () => {
    const current = currentButton();
    if (!current || !marker.getClientRects().length) return;
    const navBox = navigation.getBoundingClientRect();
    const activeBox = current.getBoundingClientRect();
    // Dans la colonne, le trait se pose sur le bord gauche de l’entrée active.
    marker.style.blockSize = activeBox.height + 'px';
    marker.style.translate =
      (activeBox.left - navBox.left) + 'px ' + (activeBox.top - navBox.top) + 'px';
    // La première mesure doit placer le trait directement sur la section d’accueil.
    navigation.dataset.markerReady = 'true';
  };
  const navigationSize = new ResizeObserver(placeMarker);
  navigationSize.observe(navigation);
  tabs.forEach((tab) => navigationSize.observe(tab));
  const updateCurrentLabel = () => {
    const label = currentButton()?.querySelector('span')?.textContent?.trim();
    mobileLabel.textContent = label || '';
  };
  new MutationObserver(() => {
    placeMarker();
    updateCurrentLabel();
  }).observe(navigation, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-current'],
  });
  const finishClose = (token) => {
    // Un jeton empêche le minuteur d’une ancienne fermeture de masquer un menu rouvert.
    if (token !== phase || toggle.getAttribute('aria-expanded') === 'true') return;
    navigation.dataset.open = 'false';
    navigation.dataset.phase = '';
    navigation.inert = false;
    clearTimeout(closeTimer);
  };
  const close = (restoreFocus = false) => {
    if (toggle.getAttribute('aria-expanded') !== 'true') return;
    const token = ++phase;
    clearTimeout(closeTimer);
    toggle.setAttribute('aria-expanded', 'false');
    if (restoreFocus) toggle.focus();
    if (reducedMotion.matches || !compact.matches) {
      finishClose(token);
      return;
    }
    // La vague reste visible, mais les tuiles fermées quittent aussitôt le parcours clavier.
    navigation.inert = true;
    navigation.dataset.phase = 'closing';
    const first = navigation.querySelector('[data-tab]');
    if (!first) return finishClose(token);
    // Le délai couvre la vague de sortie même si animationend ne remonte pas du dernier bouton.
    closeTimer = window.setTimeout(() => finishClose(token), 900);
  };
  const open = () => {
    ++phase;
    clearTimeout(closeTimer);
    navigation.dataset.open = 'true';
    navigation.dataset.phase = '';
    navigation.inert = false;
    toggle.setAttribute('aria-expanded', 'true');
    if (compact.matches && !reducedMotion.matches) {
      void navigation.offsetWidth;
      navigation.dataset.phase = 'opening';
    }
    (currentButton() || navigation.querySelector('[data-tab]:not(:disabled)'))?.focus();
  };
  toggle.onclick = () => {
    if (toggle.getAttribute('aria-expanded') === 'true') close(true);
    else open();
  };
  toggle.disabled = false;
  navigation.addEventListener('click', event => {
    const tab = event.target.closest('[data-tab]');
    if (!tab) return;
    if (compact.matches) close(true);
  });
  navigation.addEventListener('animationend', event => {
    const tabs = navigation.querySelectorAll('[data-tab]:not([hidden])');
    if (event.animationName === 'tile-enter' && event.target === tabs[tabs.length - 1] &&
      navigation.dataset.phase === 'opening') navigation.dataset.phase = '';
    if (event.animationName === 'tile-exit' && event.target === tabs[0] &&
      navigation.dataset.phase === 'closing') finishClose(phase);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && compact.matches && toggle.getAttribute('aria-expanded') === 'true') {
      event.preventDefault();
      close(true);
    }
  });
  document.addEventListener('pointerdown', event => {
    if (compact.matches && toggle.getAttribute('aria-expanded') === 'true' &&
      !event.target.closest('.atelier-navigation')) close();
  });
  compact.addEventListener('change', event => {
    if (event.matches) return;
    if (navigation.dataset.phase === 'closing') finishClose(phase);
    else close();
  });
  reducedMotion.addEventListener('change', event => {
    if (!event.matches) return;
    if (navigation.dataset.phase === 'opening') navigation.dataset.phase = '';
    if (navigation.dataset.phase === 'closing') finishClose(phase);
  });

  updateCurrentLabel();
}
