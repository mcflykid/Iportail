import { el, api, lireCsrf, ouvrirLecteurCamera } from '/app/socle.js';
import { capturerImage, reglerZoom } from './image-camera.js';
import { expliquerEtapes } from './etapes-camera.js';

const SOURCE = '/admin/api/prive/atelier3d/camera/visionneuse';
const TEXTES = {
  direct: 'Caméra en direct',
  indisponible: 'Lecteur vidéo non chargé. Réessayez dans un instant.',
  ouverture_impossible: 'Impossible d’ouvrir la session vidéo.',
  sans_image: 'Connectée, mais aucune image reçue.',
  interrompue: 'Vidéo interrompue.',
  expiree: 'Session vidéo expirée.',
  transport_non_pris_en_charge: 'Cette caméra envoie son image par un flux de type Kinesis, que l’Atelier ne sait pas lire.',
  identifiants_absents: 'Anycubic n’a pas fourni les accès au flux vidéo. Une autre session caméra du compte est peut-être ouverte.',
  reponse_inattendue: 'Le Cloud Anycubic a refusé la demande ou répondu de façon inattendue.',
  arret_en_cours: 'La caméra est en cours de fermeture.',
  occupee: 'Une caméra est déjà ouverte ou vient de se fermer.',
  journal_indisponible: 'Journal indisponible. La caméra n’a pas été ouverte.',
  injoignable: 'Caméra injoignable.',
  // Explications tirées des étapes relevées côté imprimante (#892), à la place du constat générique.
  imprimante_muette: 'L’imprimante n’a pas répondu à la demande de vidéo. Vérifiez qu’elle est allumée et connectée à Internet, puis réessayez.',
  imprimante_en_echec: 'L’imprimante n’a pas pu démarrer sa caméra. Réessayez ; si cela continue, redémarrez l’imprimante.',
  flux_bloque: 'L’imprimante envoie la vidéo, mais elle n’arrive pas jusqu’ici. Le réseau bloque peut-être le service vidéo.',
};
// Délai borné entre la demande et la première image : au-delà, le lecteur le dit au lieu de rester sur « Connexion… » (#875).
const DELAI_DIRECT = 25_000;
// Échecs signalés au journal du portail : un identifiant fixe, jamais d’adresse ni de jeton.
const ECHECS_JOURNAL = ['injoignable', 'sans_image', 'ouverture_impossible', 'interrompue', 'indisponible'];

// Étapes de démarrage du flux : identifiants fixes venus du serveur, libellés choisis ici.
const ETAPES = {
  demande: 'Demande envoyée au Cloud',
  session: 'Accès vidéo reçus',
  acquittee: 'Demande acquittée par l’imprimante',
  initialisee: 'Vidéo initialisée par l’imprimante',
  canal_rejoint: 'Canal vidéo rejoint',
  envoi_demarre: 'Envoi de la vidéo démarré',
  initialisation_echouee: 'L’imprimante n’a pas pu préparer la vidéo',
  capture_echouee: 'La capture vidéo a échoué côté imprimante',
  envoi_arrete: 'Envoi de la vidéo arrêté',
};
const ETATS_ETAPE = { ok: 'fait', echec: 'échec', attente: 'non reçu' };
// Ces raisons ne se règlent pas en réessayant aussitôt.
const SANS_REESSAI = ['transport_non_pris_en_charge'];
// Échecs du direct, après une session obtenue, que les étapes de l’imprimante peuvent expliquer.
const DIAGNOSTIQUES = ['sans_image', 'interrompue', 'injoignable', 'ouverture_impossible'];

function chargerStyle(fichier, marque) {
  if (document.querySelector(`link[${marque}]`)) return;
  const version = new URL(import.meta.url).search;
  document.head.append(el('link', { rel: 'stylesheet', href: new URL(fichier + version, import.meta.url).href, [marque]: '' }));
}
const chargerStyleAtelier = () => chargerStyle('atelier3d.css', 'data-atelier3d');

// integree : le lecteur s’affiche dans la tuile du résumé (élément « zone ») au lieu d’une fenêtre modale.
// fenetre : le lecteur s’ouvre dans la fenêtre plein écran commune aux caméras de Maison (#875).
// La demande de session, le maintien de présence, les délais et les arrêts automatiques sont les mêmes.
export function creerVisionneuseCamera({ autorise, surCommande = () => {}, integree = false, fenetre = false, surFermeture = () => {} }) {
  chargerStyleAtelier();
  const titre = 'Caméra de la Kobra S1';
  const fermerBouton = el('button', { type: 'button', autofocus: true, texte: 'Fermer' });
  const reessayer = el('button', { type: 'button', texte: 'Réessayer', hidden: true });
  const actions = el('div', { classe: 'atelier3d-actions' }, reessayer, fermerBouton);
  const statut = el('p', { role: 'status' });
  const diagnostic = el('ul', { classe: 'atelier3d-camera-diagnostic', 'aria-label': 'Étapes de démarrage de la caméra', hidden: true });
  const ecran = el('div', { classe: 'atelier3d-camera-ecran' });
  const moins = el('button', { type: 'button', texte: '−', 'aria-label': 'Réduire le zoom' });
  const zoom = el('button', { type: 'button', texte: '100 %', title: 'Rétablir le zoom à 100 %' });
  const plus = el('button', { type: 'button', texte: '+', 'aria-label': 'Agrandir le zoom' });
  const capture = el('button', { type: 'button', texte: 'Capturer en PNG' });
  const outils = el('div', { classe: 'atelier3d-camera-outils atelier3d-actions', hidden: true }, moins, zoom, plus, capture);
  let niveau = 100;
  const video = () => courante?.cadre.contentDocument?.querySelector('video');
  for (const [b, sens] of [[moins, -1], [zoom, 0], [plus, 1]]) b.addEventListener('click', () => {
    const image = video();
    if (!image || outils.hidden) return;
    niveau = reglerZoom(niveau, sens);
    image.dataset.zoom = String(niveau);
    zoom.textContent = niveau + ' %';
    moins.disabled = niveau <= 100; plus.disabled = niveau >= 200;
  });
  capture.addEventListener('click', async () => {
    const lecture = courante;
    if (!lecture || outils.hidden || !autorise(lecture.imprimante)) return;
    const blob = await capturerImage(video());
    if (lecture !== courante || outils.hidden || !autorise(lecture.imprimante)) return;
    if (!blob) { statut.textContent = 'Aucune image disponible pour la capture.'; return; }
    const url = URL.createObjectURL(blob);
    const lien = el('a', { href: url, download: 'capture-atelier.png' });
    lien.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const dialogue = integree ? el('dialog', { classe: 'atelier3d-camera', 'aria-label': titre })
    : el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-camera',
      'aria-label': titre }, el('h1', { texte: titre }), statut, ecran, outils, diagnostic,
    actions);
  const zone = el('div', { classe: 'atelier3d-camera-integree', role: 'group', 'aria-label': titre, hidden: true },
    integree ? [el('div', { classe: 'atelier3d-camera-barre' }, statut, actions), ecran, outils, diagnostic] : []);
  // En fenêtre commune, l’état et la reprise flottent sur la scène noire ; Fermer et Plein écran sont ceux du lecteur.
  const panneau = fenetre ? el('div', { classe: 'atelier3d-camera-panneau' }, statut, diagnostic, reessayer, outils) : null;
  let lecteurCommun = null;
  const ouverte = () => integree ? !zone.hidden : fenetre ? Boolean(lecteurCommun?.dialogue.open) : dialogue.open;
  let origineFocus = null;
  function montrer(origine, rappel) {
    if (fenetre) {
      chargerStyle('camera-fenetre.css', 'data-atelier3d-fenetre');
      lecteurCommun = ouvrirLecteurCamera({ titre, source: origine, rappel, contenu: [ecran, panneau],
        surFermeture: () => { lecteurCommun = null; fermer(); surFermeture(); } });
      return;
    }
    if (!integree) return dialogue.showModal();
    origineFocus = origine;
    zone.hidden = false;
    fermerBouton.focus({ preventScroll: true });
  }

  let courante = null;
  let liberation = Promise.resolve();

  async function obtenir(imprimante, lecteur) {
    const r = await api('prive/atelier3d/camera/ouvrir', { method: 'POST', corps: { imprimante, lecteur } });
    surCommande();
    return r.ok ? r.donnees : null;
  }

  // Étapes en nœuds texte ; un identifiant inconnu est ignoré, jamais affiché.
  function afficherEtapes(etapes) {
    const lignes = (Array.isArray(etapes) ? etapes : []).filter(e => Object.hasOwn(ETAPES, e?.id)
      && Object.hasOwn(ETATS_ETAPE, e.etat)).map(e => el('li', { 'data-etat': e.etat,
      texte: ETAPES[e.id] + ' : ' + ETATS_ETAPE[e.etat] }));
    diagnostic.replaceChildren(...lignes);
    diagnostic.hidden = !lignes.length;
  }

  async function diagnostiquer(lecture) {
    const r = await api('prive/atelier3d/camera/diagnostic', { method: 'POST', corps: { lecteur: lecture.id } }).catch(() => null);
    if (courante !== lecture) return;
    const etapes = r?.ok ? r.donnees?.diagnostic : null;
    afficherEtapes(etapes);
    const explication = expliquerEtapes(etapes);
    if (explication) statut.textContent = TEXTES[explication];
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
    outils.hidden = true;
    clearTimeout(lecture.attente);
    clearInterval(lecture.presence);
    // Le document de même origine doit détacher la vidéo avant le retrait de l’iframe.
    lecture.cadre.contentDocument?.dispatchEvent(new Event('atelier3d-camera-fermer'));
    lecture.cadre.remove();
    if (lecture.demandee) {
      lecture.demandee = false;
      liberation = liberer(lecture.id).catch(() => {});
    }
  }

  function fermer() {
    const lecture = courante;
    courante = null;
    if (lecture) couper(lecture);
    if (dialogue.open) dialogue.close();
    lecteurCommun?.dialogue.close();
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

  function signalerEchec(lecture, etat, etapes) {
    if (ECHECS_JOURNAL.includes(etat)) {
      void api('prive/atelier3d/camera/echec', { method: 'POST', corps: { lecteur: lecture.id, raison: etat } }).catch(() => {});
    }
    const diagnostiquee = lecture.demandee && lecture.session && !etapes && DIAGNOSTIQUES.includes(etat);
    couper(lecture);
    statut.textContent = TEXTES[etat];
    reessayer.hidden = !autorise(lecture.imprimante) || SANS_REESSAI.includes(etat);
    if (etapes) afficherEtapes(etapes);
    else if (diagnostiquee) void diagnostiquer(lecture);
  }

  function ouvrir(imprimante, origine) {
    if (ouverte() || !autorise(imprimante)) return;
    reessayer.hidden = true;
    diagnostic.hidden = true;
    if (!window.isSecureContext || typeof crypto.randomUUID !== 'function') {
      statut.textContent = 'La caméra exige une connexion HTTPS.';
      montrer(origine, null);
      return;
    }
    origine.focus({ preventScroll: true });
    montrer(origine, () => { if (origine.isConnected) ouvrir(imprimante, origine); });
    lancer(imprimante);
  }

  function lancer(imprimante) {
    const cadre = el('iframe', { title: 'Caméra de la Kobra S1',
      src: SOURCE, referrerpolicy: 'no-referrer', allow: 'autoplay', sandbox: 'allow-scripts allow-same-origin' });
    const lecture = courante = { imprimante, id: crypto.randomUUID().replaceAll('-', ''), cadre,
      prete: false, demandee: false, session: false, attente: null, presence: null };
    statut.textContent = 'Connexion à la caméra…';
    diagnostic.hidden = true;
    lecture.attente = setTimeout(() => {
      if (courante === lecture) signalerEchec(lecture, 'injoignable');
    }, DELAI_DIRECT);
    ecran.replaceChildren(cadre);
  }

  async function recevoir(evenement) {
    const lecture = courante;
    if (!lecture || !ouverte() || evenement.origin !== location.origin || evenement.source !== lecture.cadre.contentWindow ||
        !autorise(lecture.imprimante)) return;
    if (evenement.data?.type === 'atelier3d-camera-prete' && !lecture.prete) {
      lecture.prete = true;
      await liberation;
      if (courante !== lecture || !lecture.cadre.isConnected || !ouverte() || !autorise(lecture.imprimante)) return;
      lecture.demandee = true;
      const reponse = await obtenir(lecture.imprimante, lecture.id).catch(() => null);
      if (courante !== lecture || !lecture.cadre.isConnected || !ouverte()) return;
      if (!reponse?.session) {
        const echec = reponse?.echec;
        if (reponse?.etat === 'indisponible' && Object.hasOwn(TEXTES, echec?.raison)) {
          signalerEchec(lecture, echec.raison, echec.diagnostic ?? []);
        } else {
          signalerEchec(lecture, ['occupee', 'arret_en_cours', 'journal_indisponible'].includes(reponse?.etat)
            ? reponse.etat : 'ouverture_impossible');
        }
        return;
      }
      lecture.session = true;
      lecture.cadre.contentWindow.postMessage({ type: 'atelier3d-camera-ouvrir', session: reponse.session }, location.origin);
      lecture.presence = setInterval(async () => {
        if (courante !== lecture || !lecture.cadre.isConnected) return;
        const etat = await maintenir(lecture.id).catch(() => null);
        if (courante === lecture && lecture.cadre.isConnected && etat !== 'ouverte') {
          signalerEchec(lecture, etat === 'fermee' ? 'expiree' : 'interrompue');
        }
      }, 20_000);
    }
    const etat = evenement.data?.etat;
    if (evenement.data?.type === 'atelier3d-camera-etat' && Object.hasOwn(TEXTES, etat)) {
      if (etat === 'direct') {
        outils.hidden = false;
        niveau = 100;
        zoom.textContent = '100 %'; moins.disabled = true; plus.disabled = false;
        statut.textContent = TEXTES.direct;
        clearTimeout(lecture.attente);
      } else signalerEchec(lecture, etat);
    }
  }

  function visibilite() {
    if (document.hidden) fermer();
  }

  reessayer.addEventListener('click', async () => {
    const lecture = courante;
    if (reessayer.hidden || !lecture || !ouverte() || !autorise(lecture.imprimante)) return;
    (lecteurCommun?.fermerDirect ?? fermerBouton).focus({ preventScroll: true });
    reessayer.hidden = true;
    diagnostic.hidden = true;
    statut.textContent = 'Connexion à la caméra…';
    await liberation;
    if (courante === lecture && ouverte() && autorise(lecture.imprimante)) lancer(lecture.imprimante);
  });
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
