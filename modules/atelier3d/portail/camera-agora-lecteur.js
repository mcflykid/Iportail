import { creerReceptionAgora } from './reception-agora.js';

const video = document.querySelector('video');
const message = document.querySelector('[role="status"]');
const origine = location.origin;
const TEXTES = {
  direct: 'Caméra en direct',
  indisponible: 'Lecteur vidéo non chargé. Réessayez dans un instant.',
  ouverture_impossible: 'Impossible d’ouvrir la session vidéo.',
  sans_image: 'Connectée, mais aucune image reçue.',
  interrompue: 'Vidéo interrompue.',
  expiree: 'Session vidéo expirée.',
};
const reception = creerReceptionAgora({
  sdk: globalThis.AgoraRTC,
  image(piste, prete) {
    video.hidden = !piste;
    // loadeddata signale que la première image est disponible sur l’élément vidéo.
    video.onloadeddata = piste ? () => {
      if (!video.videoWidth || !video.videoHeight) return;
      video.onloadeddata = null;
      prete();
    } : null;
    video.srcObject = piste ? new MediaStream([piste]) : null;
    if (piste) void video.play().catch(() => {});
  },
  etat(etat) {
    message.textContent = TEXTES[etat];
    message.hidden = etat === 'direct';
    parent.postMessage({ type: 'atelier3d-camera-etat', etat }, origine);
  },
});

if (window !== parent) {
  window.addEventListener('message', evenement => {
    if (evenement.origin !== origine || evenement.source !== parent) return;
    if (evenement.data?.type === 'atelier3d-camera-ouvrir' && evenement.data.session) {
      void reception.ouvrir(evenement.data.session);
    }
  });
  document.addEventListener('atelier3d-camera-fermer', () => void reception.fermer());
  window.addEventListener('pagehide', () => void reception.fermer());
  if (typeof globalThis.AgoraRTC?.createClient === 'function') {
    parent.postMessage({ type: 'atelier3d-camera-prete' }, origine);
  } else {
    message.textContent = TEXTES.indisponible;
    parent.postMessage({ type: 'atelier3d-camera-etat', etat: 'indisponible' }, origine);
  }
} else {
  message.textContent = 'Ouvrez la caméra depuis l’Atelier 3D.';
}
