// Tuiles de l’écran Maison : toucher allume ou éteint, appui long (clic droit, touche Menu) ouvre les réglages.
import { el, svg } from '/app/socle.js';
import { installerAppuiLong } from '/app/maison-lampe.js';
import { libelleCauseLumiere, libelleEtatLumiere } from '/app/maison-modele.js';

const AMPOULE = 'M9.5 17.5h5M10 21h4M12 3a6 6 0 00-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0012 3z';
const ALERTE = 'M12 3l10 18H2zM12 10v5m0 3h.01';
const dessin = (classe, d) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: classe }, svg('path', { d }));

export function creerTuileLampe({ lampe, file, bloquee, basculer, ouvrir, surActualisation }) {
  const etat = el('small', { classe: 'maison-tuile-etat' });
  const nom = lampe.nom || 'Lumière';
  const bouton = el('button', { type: 'button', classe: 'maison-tuile verre-reflet', title: 'Maintenir pour régler' },
    el('span', { classe: 'maison-tuile-picto' }, dessin('maison-tuile-ampoule', AMPOULE), dessin('maison-tuile-alerte', ALERTE)),
    el('span', { classe: 'maison-tuile-texte' }, el('strong', { texte: nom }), etat));
  installerAppuiLong(bouton, () => ouvrir(bouton));
  const enAttente = () => file.enCours() || file.enAttenteAffichee();
  bouton.addEventListener('click', () => {
    // Une lampe injoignable ne se commande pas : le toucher en explique la cause.
    if (file.etat().etat === 'indisponible') ouvrir(bouton);
    else if (!enAttente()) basculer();
  });
  function actualiser() {
    const courant = file.etat();
    const injoignable = courant.etat === 'indisponible';
    const attente = enAttente();
    for (const [classe, present] of [['etat-on', courant.etat === 'on'],
      // Tuile allumée : fond opaque, donc reflet sans flou (WebKit la peindrait au mauvais endroit en défilant).
      ['reflet-seul', courant.etat === 'on'], ['etat-indisponible', injoignable], ['envoi', attente]]) {
      bouton.classList.toggle(classe, present);
    }
    bouton.disabled = bloquee();
    if (injoignable) bouton.removeAttribute('aria-pressed');
    else bouton.setAttribute('aria-pressed', String(courant.etat === 'on'));
    bouton.setAttribute('aria-disabled', String(attente || bouton.disabled));
    const texte = attente ? 'Envoi…' : injoignable ? 'Injoignable'
      : courant.etat === 'on' && Number.isFinite(courant.luminosite) ? `${Math.round(courant.luminosite)} %` : libelleEtatLumiere(courant);
    if (etat.textContent !== texte) etat.textContent = texte;
    etat.title = libelleCauseLumiere(courant);
    surActualisation?.();
  }
  actualiser();
  return { noeud: bouton, actualiser };
}
