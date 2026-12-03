import { el } from '/app/dom.js';
import { api, lireCsrf } from '/app/connexion.js';

const SOURCE = '/admin/api/prive/atelier3d/camera/visionneuse';
const TEXTES = {
  direct: 'Caméra en direct',
  indisponible: 'Vidéo indisponible.',
  interrompue: 'Vidéo interrompue.',
  expiree: 'Session vidéo expirée.',
  occupee: 'Une caméra est déjà ouverte ou vient de se fermer.',
  journal_indisponible: 'Journal indisponible. La caméra n’a pas été ouverte.',
};

function chargerStyleAtelier() {
  if (document.querySelector('link[data-atelier3d]')) return;
  const version = new URL(import.meta.url).search;
  document.head.append(el('link', { rel: 'stylesheet',
    href: new URL('atelier3d.css' + version, import.meta.url).href, 'data-atelier3d': '' }));
}

// integree : le lecteur s’affiche dans la tuile du résumé (élément « zone ») au lieu d’une fenêtre modale.
// La demande de session, le maintien de présence, les délais et les arrêts automatiques sont les mêmes.
export function creerVisionneuseCamera({ autorise, surCommande = () => {}, integree = false }) {
  chargerStyleAtelier();
  const titre = 'Caméra de la Kobra S1';
  const fermerBouton = el('button', { type: 'button', autofocus: true, texte: 'Fermer' });
  const statut = el('p', { role: 'status' });
  const ecran = el('div', { classe: 'atelier3d-camera-ecran' });
  const dialogue = integree ? el('dialog', { classe: 'atelier3d-camera', 'aria-label': titre })
    : el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-camera',
      'aria-label': titre }, el('h1', { texte: titre }), statut, ecran,
    el('div', { classe: 'atelier3d-actions' }, fermerBouton));
  const zone = el('div', { classe: 'atelier3d-camera-integree', role: 'group', 'aria-label': titre, hidden: true },
    integree ? [el('div', { classe: 'atelier3d-camera-barre' }, statut, fermerBouton), ecran] : []);
  const ouverte = () => integree ? !zone.hidden : dialogue.open;
  let origineFocus = null;
  function montrer(origine) {
    if (!integree) return dialogue.showModal();
    origineFocus = origine;
    zone.hidden = false;
    fermerBouton.focus({ preventScroll: true });
  }

  let courante = null;

  async function obtenir(imprimante, lecteur) {
    const r = await api('prive/atelier3d/camera/ouvrir', { method: 'POST', corps: { imprimante, lecteur } });
    surCommande();
    return r.ok ? r.donnees : null;
  }

  async function maintenir(lecteur) {
    const r = await api('prive/atelier3d/camera/presence', { method: 'POST', corps: { lecteur } });
    return r.ok ? r.donnees?.etat : null;
  }

  async function liberer(lecteur) {
    const csrf = lireCsrf();
    if (!csrf) return;
    await fetch('/admin/api/prive/atelier3d/camera/fermer', { method: 'POST', keepalive: true, credentials: 'same-origin',
      headers: { 'X-CSRF': csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ lecteur }) });
    surCommande();
  }

  function couper(lecture) {
    clearTimeout(lecture.attente);
    clearInterval(lecture.presence);
    lecture.cadre.contentWindow?.postMessage({ type: 'atelier3d-camera-fermer' }, location.origin);
    lecture.cadre.remove();
    if (lecture.demandee) {
      lecture.demandee = false;
      void liberer(lecture.id).catch(() => {});
    }
  }

  function fermer() {
    const lecture = courante;
    courante = null;
    if (lecture) couper(lecture);
    if (dialogue.open) dialogue.close();
    if (integree && !zone.hidden) {
      // Safari ne donne pas le focus au bouton cliqué : il reste sur la page ou sur un conteneur de la tuile
      // (la fenêtre de l’app). Dans ces cas aussi, il revient au bouton d’origine. Ailleurs (arrêt automatique
      // pendant une autre action), il n’est pas déplacé.
      const actif = document.activeElement;
      const rendre = !actif || actif === document.body || zone.contains(actif) || actif.contains(zone);
      zone.hidden = true;
      if (rendre && origineFocus?.isConnected) origineFocus.focus({ preventScroll: true });
    }
  }

  function ouvrir(imprimante, origine) {
    if (ouverte() || !autorise(imprimante)) return;
    if (!window.isSecureContext || typeof crypto.randomUUID !== 'function') {
      statut.textContent = 'La caméra exige une connexion HTTPS.';
      montrer(origine);
      return;
    }
    const cadre = el('iframe', { title: 'Caméra de la Kobra S1',
      src: SOURCE, referrerpolicy: 'no-referrer', allow: 'autoplay', sandbox: 'allow-scripts allow-same-origin' });
    const lecture = courante = { imprimante, id: crypto.randomUUID().replaceAll('-', ''), cadre,
      demandee: false, attente: null, presence: null };
    statut.textContent = 'Connexion à la caméra…';
    ecran.replaceChildren(cadre);
    lecture.attente = setTimeout(() => {
      if (courante === lecture) {
        statut.textContent = TEXTES.indisponible;
        couper(lecture);
      }
    }, 20_000);
    origine.focus({ preventScroll: true });
    montrer(origine);
  }

  async function recevoir(evenement) {
    const lecture = courante;
    if (!lecture || evenement.origin !== location.origin || evenement.source !== lecture.cadre.contentWindow ||
        !autorise(lecture.imprimante)) return;
    if (evenement.data?.type === 'atelier3d-camera-prete' && !lecture.demandee) {
      lecture.demandee = true;
      const reponse = await obtenir(lecture.imprimante, lecture.id).catch(() => null);
      if (courante !== lecture || !lecture.cadre.isConnected) return;
      if (!reponse?.session) {
        couper(lecture);
        statut.textContent = Object.hasOwn(TEXTES, reponse?.etat) ? TEXTES[reponse.etat] : TEXTES.indisponible;
        return;
      }
      lecture.cadre.contentWindow.postMessage({ type: 'atelier3d-camera-ouvrir', session: reponse.session }, location.origin);
      lecture.presence = setInterval(async () => {
        if (courante !== lecture || !lecture.cadre.isConnected) return;
        const etat = await maintenir(lecture.id).catch(() => null);
        if (courante === lecture && etat !== 'ouverte') {
          statut.textContent = TEXTES.interrompue;
          couper(lecture);
        }
      }, 20_000);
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
    zone.remove();
  }
  return { dialogue, zone, ouvrir, fermer, detruire, ouverte, actualiser(imprimante) {
    if (courante && courante.imprimante !== imprimante) fermer();
  } };
}
