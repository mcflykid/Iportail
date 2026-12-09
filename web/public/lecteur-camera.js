// Lecteur plein écran commun à toutes les caméras (pièces de Maison, imprimante de l'Atelier 3D, #875).
// Il fournit la fenêtre, la scène noire et la barre de commandes : Fermer, l'audio s'il existe, le plein écran.
// La source (image, vidéo, iframe) et ses messages sont posés par l'appelant dans la scène.
import { el, fermerAuClicExterieur, svg } from './dom.js';
import { equiperFenetre, fermerFenetreReduite } from './fenetres.js';

let courant = null;

// Un seul direct ouvert à la fois, quelle que soit la source.
export function fermerLecteurCamera() {
  courant?.close();
}

export function lecteurCameraOuvert() {
  return Boolean(courant?.open);
}

const icone = (...traces) => svg('svg', { viewBox: '0 0 24 24', class: 'camera-son-ico', 'aria-hidden': 'true' },
  ...traces.map((d) => svg('path', { d })));

export function ouvrirLecteurCamera({ titre, source, rappel, contenu = [], audio = null, video = null, surFermeture = () => {} }) {
  fermerFenetreReduite('camera');
  fermerLecteurCamera();
  // Un dialogue ne peut pas être la cible de requestFullscreen : c'est la scène qui passe en plein écran.
  const scene = el('div', { classe: 'camera-direct-scene' }, ...contenu);
  const demanderPleinEcran = scene.requestFullscreen || scene.webkitRequestFullscreen;
  const pleinEcran = el('button', { type: 'button', classe: 'camera-direct-plein-ecran', 'aria-label': 'Plein écran', title: 'Plein écran',
    hidden: !demanderPleinEcran && typeof video?.webkitEnterFullscreen !== 'function' },
  icone('M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'));
  // Barre de contrôles toujours visible, y compris en plein écran où la barre de fenêtre est masquée (#510).
  const fermerDirect = el('button', { type: 'button', classe: 'camera-direct-fermer', 'aria-label': 'Fermer le direct', title: 'Fermer' },
    icone('M6 6l12 12', 'M18 6L6 18'));
  // Les commandes sans objet pour cette source (le son d'une caméra muette) ne sont pas créées.
  scene.append(el('div', { classe: 'camera-direct-commandes', role: 'group', 'aria-label': 'Commandes du direct' },
    fermerDirect, el('span', { classe: 'camera-direct-espace' }), ...(audio ? [audio] : []), pleinEcran));
  const barre = el('header', { classe: 'detail-entete camera-barre' });
  const dialogue = el('dialog', { classe: 'camera-direct', 'aria-label': titre }, barre, scene);
  fermerDirect.addEventListener('click', () => dialogue.close());
  // Plein écran du navigateur ; Safari utilise l'écriture préfixée, l'iPhone le plein écran natif de la vidéo.
  const enPleinEcran = () => document.fullscreenElement || document.webkitFullscreenElement;
  const sortirPleinEcran = () => {
    try { Promise.resolve((document.exitFullscreen || document.webkitExitFullscreen)?.call(document)).catch(() => {}); } catch { /* déjà sorti */ }
  };
  pleinEcran.addEventListener('click', () => {
    if (enPleinEcran()) sortirPleinEcran();
    else if (demanderPleinEcran) { try { Promise.resolve(demanderPleinEcran.call(scene)).catch(() => {}); } catch { /* refusé par le navigateur */ } }
    else if (video && !video.hidden) video.webkitEnterFullscreen?.();
  });
  dialogue.addEventListener('close', () => {
    if (enPleinEcran()) sortirPleinEcran();
    if (courant === dialogue) courant = null;
    surFermeture();
    dialogue.remove();
  }, { once: true });
  fermerAuClicExterieur(dialogue);
  document.body.append(dialogue);
  courant = dialogue;
  equiperFenetre(dialogue, barre, { id: 'camera', titre, privee: true, conserver: false, source, rappel });
  return { dialogue, scene, pleinEcran, fermerDirect };
}
