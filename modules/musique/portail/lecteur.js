// Lecteur Musique du portail. Il vit hors de la fenêtre de l’app : fermer Musique laisse la musique continuer (décision du
// propriétaire, 8 décembre 2026). Un seul élément audio pour toute la page. La fenêtre ouverte s’y branche (`vue`), les
// widgets s’abonnent (`abonnes`). Une écoute connectée (routes privées) s’arrête à la déconnexion et au verrouillage du
// portail ; une écoute de visiteur passe par les routes publiques, qui ne servent que la bibliothèque musicale.
import { el } from '/app/socle.js';
import { creerFile } from './musique-modele.js';
import { baseMusique, lireMusique, sessionPrivee } from './commun.js';

const AVANCE = 5;   // titres restants sous lesquels la suite d’une liste paginée est demandée

let demandeLecture = 0, demandeMelange = 0, generationPiste = 0, generationSession = 0;

// `source` d’une file : { suite?() → titres suivants d’une liste paginée, melange?() → titres tirés de toute la liste }.
export const lecteur = {
  audio: null, file: creerFile(), lecture: null, interrompue: false, formatRefuse: false, positionSure: 0,
  base: '', prive: false, vue: null, abonnes: new Set(), source: null, completion: null, albumDemande: null,
  lecturePour(prive) { return prive || !lecteur.prive ? lecteur.lecture : null; },
  notifier() {
    lecteur.vue?.dessiner();
    for (const rappel of lecteur.abonnes) rappel();
  },
  // Nouvelle file : les titres donnés, à partir de `depart` (sinon le premier, ou un tirage en lecture aléatoire).
  jouer({ prive, titres, depart, source = null }) {
    if (!titres.length || (prive && !sessionPrivee())) return;
    demandeLecture++;
    demandeMelange++;
    Object.assign(lecteur, { base: baseMusique(prive), prive, source, completion: null });
    lecteur.file.remplir(titres, depart);
    lecteur.demarrer(lecteur.file.courant());
  },
  demarrer(t, position = 0) {
    generationPiste++;
    const audio = obtenirAudio();
    Object.assign(lecteur, { lecture: t, interrompue: false, formatRefuse: false, positionSure: position });
    audio.src = lecteur.base + 'titres/' + encodeURIComponent(t.id) + '/flux';
    if (position) audio.currentTime = position;
    void audio.play().catch(() => {});
    metadonneesSysteme(t);
    lecteur.notifier();
    lecteur.vue?.annoncer('Lecture : ' + t.titre);
    void lecteur.completer();
  },
  completer() {
    const { source, file } = lecteur;
    if (!source?.suite || file.restants() >= AVANCE) return;
    if (lecteur.completion) return lecteur.completion;
    const remplir = async () => {
      // Un déplacement dans la bibliothèque peut faire recouvrir toute une page par la précédente.
      do {
        const titres = await source.suite().catch(() => []);
        if (lecteur.source !== source || !titres.length) return;
        file.ajouter(titres);
      } while (!file.restants());
      lecteur.notifier();
    };
    const completion = remplir().finally(() => { if (lecteur.completion === completion) lecteur.completion = null; });
    lecteur.completion = completion;
    return completion;
  },
  basculer() {
    if (!lecteur.lecture) return;
    if (lecteur.interrompue) { lecteur.relancer(); return; }
    if (lecteur.audio.paused) void lecteur.audio.play().catch(() => {}); else lecteur.audio.pause();
  },
  relancer() { if (lecteur.lecture) lecteur.demarrer(lecteur.lecture, lecteur.positionSure); },
  suivant() { const t = lecteur.file.suivant(); if (t) lecteur.demarrer(t); },
  precedent() {
    const { titre: t, recommencer } = lecteur.file.precedent(lecteur.audio.currentTime);
    if (!t) return;
    if (recommencer) { lecteur.audio.currentTime = 0; lecteur.vue?.progression(); return; }
    lecteur.demarrer(t);
  },
  // Lecture aléatoire : mélange ce qui est en cours, le titre joué continue. Depuis une liste paginée, un tirage dans
  // toute la liste est d’abord ajouté à la file.
  async basculerAleatoire() {
    const { file, source } = lecteur;
    const demande = ++demandeMelange;
    file.aleatoire(!file.estAleatoire());
    lecteur.notifier();
    if (!file.estAleatoire() || !source?.melange) return;
    const titres = await source.melange(() => demande === demandeMelange).catch(() => []);
    if (demande !== demandeMelange || !titres.length) return;
    file.ajouter(titres);
    file.aleatoire(true);
    lecteur.notifier();
  },
  repeter() {
    lecteur.file.repeterSuivant();
    lecteur.notifier();
  },
  // Arrêt complet : le flux est libéré et les commandes système disparaissent.
  arreter() {
    demandeLecture++;
    demandeMelange++;
    generationPiste++;
    if (!lecteur.audio) return;
    lecteur.audio.pause();
    lecteur.audio.removeAttribute('src');
    lecteur.audio.load();
    Object.assign(lecteur, { lecture: null, interrompue: false, formatRefuse: false, positionSure: 0, source: null, completion: null, prive: false, base: '' });
    lecteur.file.remplir([], null);
    oublierSysteme();
    lecteur.notifier();
  },
  // Album touché dans le widget : l’app le montre à son ouverture, ou tout de suite si elle est déjà ouverte.
  prendreAlbum() {
    const album = lecteur.albumDemande;
    lecteur.albumDemande = null;
    return album;
  },
};

// Titres d’une route à tirage (`aleatoire`) : vide si indisponible.
export async function tirage(prive) {
  const rep = await lireMusique(prive, 'aleatoire');
  return rep.ok && Array.isArray(rep.donnees?.titres) ? rep.donnees.titres : [];
}

// Lecture aléatoire du widget ou de la vue Titres. Faux si le tirage est vide, null si la demande n’est plus d’actualité.
export async function lireAuHasard(prive, choisir = () => tirage(prive), accessible = () => true) {
  const demande = ++demandeLecture, session = generationSession;
  const valide = () => demande === demandeLecture && accessible() && (!prive || (session === generationSession && sessionPrivee()));
  if (!valide()) return null;
  // Safari (iPad) n’autorise la lecture que depuis un geste : le lecteur est préparé avant la demande au serveur.
  const audio = obtenirAudio();
  if (!lecteur.lecture) audio.load();
  const titres = await choisir(valide);
  if (!valide()) return null;
  if (!titres.length) return false;
  lecteur.file.aleatoire(true);
  lecteur.jouer({ prive, titres });
  return true;
}

// Déconnexion, session expirée ou portail verrouillé : une écoute connectée s’arrête aussitôt.
for (const evenement of ['session-expiree', 'fin-session-privee', 'fermer-editeur-verrou']) addEventListener(evenement, () => {
  generationSession++;
  if (lecteur.albumDemande?.prive) lecteur.albumDemande = null;
  if (lecteur.prive) lecteur.arreter();
});

export function obtenirAudio() {
  if (lecteur.audio) return lecteur.audio;
  const audio = el('audio', { preload: 'metadata', classe: 'mus-audio', hidden: true });
  document.body.append(audio);
  lecteur.audio = audio;
  audio.addEventListener('timeupdate', () => { if (!lecteur.interrompue) lecteur.positionSure = audio.currentTime; lecteur.vue?.progression(); });
  audio.addEventListener('loadedmetadata', () => lecteur.vue?.progression());
  audio.addEventListener('durationchange', () => lecteur.vue?.progression());
  for (const evenement of ['play', 'pause']) audio.addEventListener(evenement, () => {
    if (navigator.mediaSession) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
    lecteur.notifier();
  });
  audio.addEventListener('ended', async () => {
    if (!lecteur.file.restants() && lecteur.source?.suite && lecteur.file.repetition() !== 'un') {
      const generation = generationPiste;
      await lecteur.completer();
      if (generation !== generationPiste || !audio.ended) return;
    }
    const t = lecteur.file.fin();
    if (t) lecteur.demarrer(t);
    else { lecteur.notifier(); lecteur.vue?.annoncer('Fin de la lecture.'); }
  });
  // Erreur réseau ou de décodage : la lecture s’arrête, la position est gardée et « Reprendre » relance une plage.
  // Les navigateurs signalent souvent une coupure réseau au démarrage comme un format refusé : le portail est donc
  // interrogé (HEAD) pour distinguer un format illisible ici (415, ou type que ce navigateur ne sait pas lire) d’une coupure.
  audio.addEventListener('error', async () => {
    const generation = generationPiste;
    const t = lecteur.lecture;
    const src = audio.getAttribute('src');
    if (!t || !src) return;
    Object.assign(lecteur, { interrompue: true, formatRefuse: false });
    lecteur.notifier();
    let format = false;
    if (audio.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
      try {
        const rep = await fetch(src, { method: 'HEAD', headers: { Range: 'bytes=0-0' }, credentials: 'same-origin', signal: AbortSignal.timeout(8000) });
        if (generation !== generationPiste || !lecteur.interrompue) return;
        if (lecteur.prive && [401, 423].includes(rep.status)) {
          lecteur.arreter();
          if (lecteur.vue) lecteur.vue.terminer(rep.status); else if (rep.status === 401) dispatchEvent(new Event('session-expiree'));
          return;
        }
        const type = rep.headers.get('content-type')?.split(';', 1)[0] ?? '';
        format = rep.status === 415 || (rep.ok && type.startsWith('audio/') && audio.canPlayType(type) === '');
      } catch { /* coupure : la lecture pourra reprendre */ }
    }
    if (generation !== generationPiste || !lecteur.interrompue) return;
    lecteur.formatRefuse = format;
    lecteur.notifier();
    lecteur.vue?.annoncer(format ? 'Format audio non lu par ce navigateur.' : 'Lecture interrompue.');
  });
  return audio;
}

// Commandes système (touches multimédia, écran verrouillé de l’iPad), quand le navigateur les propose ; sinon, rien.
// « Lecture » et « Pause » sont explicites : une touche Pause ne relance jamais la musique.
const actionsSysteme = { play: () => { if (lecteur.audio?.paused) lecteur.basculer(); },
  pause: () => { if (lecteur.audio && !lecteur.audio.paused) lecteur.audio.pause(); }, previoustrack: () => lecteur.precedent(),
  nexttrack: () => lecteur.suivant(), seekto: (d) => { if (Number.isFinite(d.seekTime)) lecteur.audio.currentTime = d.seekTime; } };
function metadonneesSysteme(t) {
  if (!navigator.mediaSession || typeof MediaMetadata !== 'function') return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.titre, artist: t.artiste, album: t.album,
      artwork: t.image ? [{ src: new URL(lecteur.base + 'images/' + encodeURIComponent(t.albumId), location.href).href, sizes: '480x480' }] : [] });
    for (const [action, rappel] of Object.entries(actionsSysteme)) navigator.mediaSession.setActionHandler(action, rappel);
  } catch { /* action non prise en charge par ce navigateur */ }
}
function oublierSysteme() {
  if (!navigator.mediaSession) return;
  try {
    navigator.mediaSession.metadata = null;
    for (const action of Object.keys(actionsSysteme)) navigator.mediaSession.setActionHandler(action, null);
  } catch { /* idem */ }
}
