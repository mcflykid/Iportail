// Rubrique « Maintenant » épurée : l’impression en grand (aperçu ou caméra, progression, actions),
// la chauffe et le filament en second plan. La technique reste dans Réglages › Avancé.
import { el } from '/app/socle.js';

const VERSION = new URL(import.meta.url).search;

// Feuille de style propre à la rubrique, chargée une fois à côté de celle de l’Atelier.
function chargerStyleMaintenant() {
  if (document.querySelector('link[data-atelier3d-maintenant]')) return;
  document.head.append(el('link', { rel: 'stylesheet', href: new URL('maintenant.css' + VERSION, import.meta.url).href,
    'data-atelier3d-maintenant': '' }));
}

// Image de la grande carte : l’aperçu de la pièce par défaut, la caméra en direct sur demande.
// « Caméra » est le bouton existant de la visionneuse : il ouvre le flux par sa propre fonction, inchangée.
// Pendant le direct la bascule s’efface (rien sur la vidéo) : « Fermer », dans la barre du lecteur, ramène à l’aperçu.
export function creerMedia({ tuileCamera, boutonCamera, camera, videos }) {
  chargerStyleMaintenant();
  const voirApercu = el('button', { type: 'button', texte: 'Aperçu', 'aria-pressed': 'true' });
  boutonCamera.textContent = 'Caméra';
  // Le nom accessible commence par le libellé visible et garde l’action précise.
  boutonCamera.setAttribute('aria-label', 'Caméra : afficher la caméra en direct');
  boutonCamera.setAttribute('title', 'Afficher la caméra en direct');
  boutonCamera.setAttribute('aria-pressed', 'false');
  boutonCamera.removeAttribute('aria-haspopup');
  const cadre = el('div', { classe: 'atelier3d-media-apercu' });
  const bascule = el('div', { classe: 'atelier3d-media-bascule', role: 'group', 'aria-label': 'Image affichée' },
    voirApercu, boutonCamera, videos.ouvrir);
  const element = el('div', { classe: 'atelier3d-media' }, cadre, tuileCamera, bascule);
  const synchroniser = () => {
    const directe = camera.ouverte();
    voirApercu.setAttribute('aria-pressed', String(!directe));
    boutonCamera.setAttribute('aria-pressed', String(directe));
  };
  new MutationObserver(synchroniser).observe(camera.zone, { attributes: true, attributeFilter: ['hidden'] });
  return {
    element,
    apercu(image) {
      const vide = () => el('p', { texte: 'Aucun aperçu à afficher.' });
      if (image && cadre.firstElementChild?.getAttribute('src') === image.getAttribute('src')) return;
      image?.addEventListener('atelier3d-apercu-indisponible', () => {
        if (image.parentElement === cadre) cadre.replaceChildren(vide());
      }, { once: true });
      cadre.replaceChildren(image ?? vide());
    },
  };
}

// Ventilation, éclairage et vitesse : une ligne « Commandes » sur la carte de l’imprimante, qui ouvre une feuille.
// Chaque réglage garde sa propre feuille de confirmation, ouverte depuis celle-ci.
export function creerCommandes(id = 'atelier3d-titre-commandes') {
  const resume = el('span', { classe: 'atelier3d-commandes-resume' });
  const ouvrir = el('button', { type: 'button', classe: 'atelier3d-ouvrir-commandes', 'aria-haspopup': 'dialog' },
    el('span', { texte: 'Commandes' }), resume);
  const contenu = el('div', { classe: 'atelier3d-commandes-contenu' });
  const terminer = el('button', { type: 'button', texte: 'Terminé' });
  const feuille = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-feuille-commandes',
    'aria-labelledby': id }, el('header', {}, el('h2', { id, texte: 'Commandes de l’imprimante' }), terminer), contenu);
  ouvrir.addEventListener('click', () => feuille.showModal());
  terminer.addEventListener('click', () => feuille.close());
  feuille.addEventListener('close', () => { if (ouvrir.isConnected) ouvrir.focus({ preventScroll: true }); });
  return {
    ouvrir, feuille,
    remplir(mesures, carteVentilation, reglages) {
      resume.textContent = resumerCommandes(mesures);
      const actions = reglages.filter(Boolean);
      contenu.replaceChildren(...[carteVentilation,
        actions.length ? el('div', { classe: 'atelier3d-actions atelier3d-reglages-machine' }, ...actions) : null].filter(Boolean));
      ouvrir.hidden = !contenu.childNodes.length;
      if (ouvrir.hidden && feuille.open) feuille.close();
    },
  };
}

// Une ligne lisible par un débutant : seulement les relevés présents, sans unité technique superflue.
export function resumerCommandes(mesures = {}) {
  const valeur = cle => mesures[cle]?.valeur;
  const morceaux = [
    Number.isFinite(valeur('ventilateur_piece_pct')) && 'Ventilation ' + Math.round(valeur('ventilateur_piece_pct')) + ' %',
    ['allume', 'eteint'].includes(valeur('eclairage')) && 'Éclairage ' + (valeur('eclairage') === 'allume' ? 'allumé' : 'éteint'),
    typeof valeur('mode_vitesse_libelle') === 'string' && 'Vitesse ' + valeur('mode_vitesse_libelle').toLowerCase(),
  ].filter(Boolean);
  return morceaux.length ? morceaux.join(' · ') : 'Ventilation, éclairage et vitesse';
}
