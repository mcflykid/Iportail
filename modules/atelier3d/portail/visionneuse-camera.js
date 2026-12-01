import { el } from '/app/dom.js';

const SOURCE = '/admin/api/prive/atelier3d/camera/visionneuse';
const TEXTES = {
  direct: 'Caméra en direct',
  indisponible: 'Vidéo indisponible.',
  interrompue: 'Vidéo interrompue.',
  expiree: 'Session vidéo expirée.',
};

export function creerVisionneuseCamera({ autorise, obtenir, liberer }) {
  const titre = el('h1', { id: 'atelier3d-camera-titre', texte: 'Caméra de la Kobra S1' });
  const fermerBouton = el('button', { type: 'button', autofocus: true, texte: 'Fermer' });
  const statut = el('p', { role: 'status' });
  const ecran = el('div', { classe: 'atelier3d-camera-ecran' });
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-camera',
    'aria-labelledby': titre.id }, titre, statut, ecran,
    el('div', { classe: 'atelier3d-actions' }, fermerBouton));

  let courante = null;

  function couper(lecture) {
    clearTimeout(lecture.attente);
    lecture.cadre.contentWindow?.postMessage({ type: 'atelier3d-camera-fermer' }, location.origin);
    lecture.cadre.remove();
    if (lecture.demandee) {
      lecture.demandee = false;
      void liberer(lecture.imprimante, lecture.id).catch(() => {});
    }
  }

  function fermer() {
    const lecture = courante;
    courante = null;
    if (lecture) couper(lecture);
    if (dialogue.open) dialogue.close();
  }

  function ouvrir(imprimante, origine) {
    if (dialogue.open || !autorise(imprimante)) return;
    const cadre = el('iframe', { title: 'Caméra de la Kobra S1',
      src: SOURCE, referrerpolicy: 'no-referrer', allow: 'autoplay', sandbox: 'allow-scripts allow-same-origin' });
    const lecture = courante = { imprimante, id: crypto.randomUUID(), cadre, demandee: false, attente: null };
    statut.textContent = 'Connexion à la caméra…';
    ecran.replaceChildren(cadre);
    lecture.attente = setTimeout(() => {
      if (courante === lecture) {
        statut.textContent = TEXTES.indisponible;
        couper(lecture);
      }
    }, 20_000);
    origine.focus({ preventScroll: true });
    dialogue.showModal();
  }

  async function recevoir(evenement) {
    const lecture = courante;
    if (!lecture || evenement.origin !== location.origin || evenement.source !== lecture.cadre.contentWindow ||
        !autorise(lecture.imprimante)) return;
    if (evenement.data?.type === 'atelier3d-camera-prete' && !lecture.demandee) {
      lecture.demandee = true;
      const session = await obtenir(lecture.imprimante, lecture.id).catch(() => null);
      if (courante !== lecture || !lecture.cadre.isConnected) return;
      if (!session) {
        couper(lecture);
        statut.textContent = TEXTES.indisponible;
        return;
      }
      lecture.cadre.contentWindow.postMessage({ type: 'atelier3d-camera-ouvrir', session }, location.origin);
    }
    const etat = evenement.data?.etat;
    if (evenement.data?.type === 'atelier3d-camera-etat' && Object.hasOwn(TEXTES, etat)) {
      statut.textContent = TEXTES[etat];
      if (etat === 'direct') clearTimeout(lecture.attente);
      else couper(lecture);
    }
  }

  function visibilite() {
    if (document.hidden) fermer();
  }

  fermerBouton.addEventListener('click', fermer);
  dialogue.addEventListener('close', fermer);
  window.addEventListener('message', recevoir);
  window.addEventListener('pagehide', fermer);
  document.addEventListener('visibilitychange', visibilite);
  function detruire() {
    fermer();
    window.removeEventListener('message', recevoir);
    window.removeEventListener('pagehide', fermer);
    document.removeEventListener('visibilitychange', visibilite);
    dialogue.remove();
  }
  return { dialogue, ouvrir, fermer, detruire };
}
