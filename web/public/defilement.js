export function effetPage(position, index) {
  const distance = Math.min(1, Math.abs(position - index));
  return { echelle: 1 - .08 * distance, opacite: 1 - .18 * distance, flou: 1.8 * distance };
}

export function suivreDefilement(pages, afficherPoints) {
  let image = null, precedentes = new Set();
  function dessiner() {
    image = null;
    afficherPoints();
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
}
