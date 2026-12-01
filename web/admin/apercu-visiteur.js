import { $, allerPage, appliquerFond, majPoints, pageCourante, rendre } from '/app/affichage.js';
import { suivreDefilement } from '/app/defilement.js';
import { definirModules } from '/app/modules-apps.js';
import { definirRegion, formaterHeure, fuseauReglages, localeReglages } from '/app/region.js';

let disposition;
function afficher() {
  const page = pageCourante();
  rendre(disposition, { session: false, privees: false, masquees: new Set() });
  allerPage(Math.min(page, $('pages').querySelectorAll('.page').length), 'instant');
}

addEventListener('message', ({ source, origin, data }) => {
  if (source !== window.parent || source === window || origin !== location.origin ||
      data?.type !== 'disposition-apercu-visiteur' || disposition) return;
  disposition = data.disposition;
  definirModules(disposition.modulesActifs);
  definirRegion(disposition.reglages);
  appliquerFond(disposition.reglages, disposition);
  const maintenant = new Date();
  $('st-heure').textContent = formaterHeure(maintenant);
  $('st-date').textContent = maintenant.toLocaleDateString(localeReglages(), {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: fuseauReglages(),
  });
  afficher();
  suivreDefilement($('pages'), majPoints);
  addEventListener('resize', afficher);
  window.parent.postMessage('apercu-visiteur-pret', location.origin);
});

$('page-precedente').onclick = () => allerPage(pageCourante() - 1);
$('page-suivante').onclick = () => allerPage(pageCourante() + 1);
for (const type of ['click', 'auxclick', 'contextmenu']) {
  document.addEventListener(type, (e) => {
    if (e.target.closest?.('a')) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, { capture: true });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    window.parent.postMessage('fermer-apercu-visiteur', location.origin);
  }
});
