import { el } from '/app/socle.js';

const RACINE = '/admin/api/prive/atelier3d/fichiers-cloud/';
const APERCU_IMPRIMANTE = '/admin/api/prive/atelier3d/fichiers-imprimante/apercu';

function adresse(action, reference) {
  return RACINE + action + '?' + new URLSearchParams({ ref: reference });
}

export function lienTelecharger(fichier) {
  return el('a', { classe: 'atelier3d-telecharger', texte: 'Télécharger',
    href: adresse('telechargement', fichier.reference), target: '_blank', rel: 'noopener noreferrer',
    'aria-label': 'Télécharger ' + fichier.nom });
}

export function creerApercuFichier() {
  const titre = el('h2', { id: 'atelier3d-titre-apercu-fichier', texte: 'Aperçu du fichier Cloud' });
  const nom = el('p', {});
  const statut = el('p', { role: 'status' });
  const contenu = el('div', {});
  const fermerBouton = el('button', { type: 'button', autofocus: true, texte: 'Fermer' });
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-apercu-fichier',
    'aria-labelledby': titre.id }, titre, nom, statut, contenu,
    el('div', { classe: 'atelier3d-actions' }, fermerBouton));

  function effacer() {
    contenu.replaceChildren();
    nom.textContent = statut.textContent = '';
  }
  function fermer() {
    if (dialogue.open) dialogue.close();
    effacer();
  }
  fermerBouton.addEventListener('click', fermer);
  dialogue.addEventListener('close', () => { if (!dialogue.open) effacer(); });

  function ouvrir(fichier, bouton, source = null) {
    if (dialogue.open) return;
    titre.textContent = source ? 'Aperçu du fichier' : 'Aperçu du fichier Cloud';
    nom.textContent = fichier.nom;
    statut.textContent = 'Chargement de l’aperçu…';
    const image = el('img', { alt: 'Aperçu de ' + fichier.nom, hidden: true });
    image.addEventListener('load', () => {
      if (!image.isConnected || !dialogue.open) return;
      image.hidden = false;
      statut.textContent = '';
    }, { once: true });
    image.addEventListener('error', () => {
      if (image.isConnected && dialogue.open) statut.textContent = 'Aperçu indisponible pour ce fichier.';
    }, { once: true });
    contenu.replaceChildren(image);
    bouton.focus({ preventScroll: true });
    dialogue.showModal();
    image.src = source ? APERCU_IMPRIMANTE + '?' +
      new URLSearchParams({ source, ref: fichier.reference }) : adresse('apercu', fichier.reference);
  }

  return { dialogue, ouvrir, fermer };
}
