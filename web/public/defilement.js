export function effetPage(position, index) {
  const distance = Math.min(1, Math.abs(position - index));
  return { echelle: 1 - .08 * distance, opacite: 1 - .18 * distance, flou: 1.8 * distance };
}

export function suivreDefilement(pages, afficherPoints) {
  let image = null, precedentes = new Set();
  function dessiner() {
    image = null;
    const zone = pages.clientWidth;
    const actifs = new Set();
    if (zone > 0 && !document.body.matches('.edition,.reduire-animations')) {
      const position = pages.scrollLeft / zone;
      const sections = pages.querySelectorAll('.page[data-p]');
      for (const i of new Set([Math.floor(position), Math.ceil(position)])) {
        const p = sections[i];
        if (!p || Math.abs(position - i) < .001) continue;
        const { echelle, opacite, flou } = effetPage(position, i);
        p.style.setProperty('--page-echelle', String(echelle));
        p.style.setProperty('--page-opacite', String(opacite));
        p.style.setProperty('--page-flou', flou.toFixed(2) + 'px');
        if (!precedentes.has(p)) p.classList.add('defilement-actif');
        actifs.add(p);
      }
    }
    for (const p of precedentes) if (!actifs.has(p)) p.classList.remove('defilement-actif');
    precedentes = actifs;
  }
  function prevoir() {
    if (image === null) image = requestAnimationFrame(dessiner);
  }
  pages.addEventListener('scroll', prevoir, { passive: true });

  // Le point actif et le focus suivent la page stabilisée après l’accroche native.
  if ('onscrollend' in pages) {
    pages.addEventListener('scrollend', afficherPoints);
  } else {
    let repos;
    pages.addEventListener('scroll', () => {
      clearTimeout(repos);
      repos = setTimeout(afficherPoints, 150);
    }, { passive: true });
  }
}

export function suivrePageAuRedimensionnement(pages, vue, { lirePage, restaurerPage }) {
  const geometrie = () => `${vue.innerWidth}:${vue.innerHeight}:${pages.clientWidth}`;
  let cadre = geometrie(), pageRegardee = lirePage(), attente = null;

  pages.addEventListener('navigation-page', (e) => { pageRegardee = e.detail; });
  vue.addEventListener('resize', () => {
    clearTimeout(attente);
    attente = setTimeout(() => {
      attente = null;
      restaurerPage(pageRegardee);
      cadre = geometrie();
      if (attente === null) pageRegardee = lirePage();
    }, 150);
  });

  return () => {
    // Le navigateur peut signaler le scroll de la rotation avant l’événement resize.
    if (attente !== null || geometrie() !== cadre) return false;
    pageRegardee = lirePage();
    return true;
  };
}

// Barre d’état sur téléphone : quand la page visible défile sous l’heure et la date, la barre prend un fond de verre opaque
// (comme le bord de défilement d’iOS) pour que le texte reste lisible en clair comme en sombre (revue du 8 décembre 2026).
// Chaque page défile seule : un écouteur en capture lit la page regardée, sans frise de défilement CSS.
export function suivreVoileStatut(pages, corps = document.body) {
  let image = null;
  function mettreAJour() {
    image = null;
    const zone = pages.clientWidth;   // pages masquées (largeur nulle) : pas de bandeau
    const page = zone > 0 ? pages.children[Math.round(pages.scrollLeft / zone)] : null;
    corps.classList.toggle('statut-voile', Boolean(page?.matches('.page[data-p]') && page.scrollTop > 2));
  }
  pages.addEventListener('scroll', () => { if (image === null) image = requestAnimationFrame(mettreAJour); }, { passive: true, capture: true });
  return mettreAJour;
}
