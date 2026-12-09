// App Musique (#704) : bibliothèque musicale Plex, artistes → albums → titres, lecture dans le navigateur.
// Présentation inspirée d’un lecteur de démonstration (barre latérale, pochettes, lecteur à droite), redessinée dans
// la DA d’Iportail (docs/direction-artistique.md) : aucune reprise de code ni de média tiers.
// Le navigateur ne voit jamais le jeton Plex : listes, jaquettes et flux passent par les routes du portail.
// Connecté : routes privées. Visiteur : routes publiques, écoute permise sans réglage (décision du 8 décembre 2026) ;
// la vitrine ne reste que si le portail ne sert pas la musique (Plex non configuré, rôle public séparé).
// Grand écran : artistes | albums et titres | lecteur. Plus étroit : le lecteur passe en barre basse.
// Compact (≤ 760 px) : un volet à la fois, retour nommé « Artistes ».
import { equiperFenetre, fermerFenetreReduite, restaurerFenetre } from '/app/fenetres.js';
import { actionBarre, equiperBarreApp } from '/app/barre-app.js';
import { el, svg } from '/app/dom.js';
import { api, lireCsrf } from '/app/connexion.js';
import { creerFile, duree, dureeParlee, filtrerArtistes, numero, pluriel } from './musique-modele.js';

const FEUILLE = '/app/modules/musique/musique.css';
const ROUTE = 'prive/musique/';
const JAQUETTES = 4;          // jaquettes demandées en même temps : le reste des connexions sert aux listes et au son
const DELAI = 15_000;         // une liste qui ne répond pas devient une erreur avec « Réessayer », jamais une attente sans fin
const ARRET_JAQUETTES = 150;  // une jaquette n’est demandée qu’une fois la liste arrêtée sur elle, pas au passage
// Visiteur : le portail compte toutes ses requêtes publiques (600 par adresse et par 10 minutes). Les jaquettes n’en
// prennent jamais plus de 400 : un long défilement ne bloque ni les listes ni le son. Une jaquette déjà reçue revient
// du cache du navigateur (un jour) et ne compte pas.
const BUDGET_JAQUETTES = { max: 400, fenetre: 10 * 60_000 };
const jaquettesDemandees = [];   // instants des demandes publiques de la fenêtre glissante
const jaquettesRecues = new Set();
function reserverJaquette(adresse) {
  if (jaquettesRecues.has(adresse)) return 0;
  const maintenant = Date.now();
  while (jaquettesDemandees.length && maintenant - jaquettesDemandees[0] >= BUDGET_JAQUETTES.fenetre) jaquettesDemandees.shift();
  if (jaquettesDemandees.length >= BUDGET_JAQUETTES.max) return jaquettesDemandees[0] + BUDGET_JAQUETTES.fenetre - maintenant;
  jaquettesDemandees.push(maintenant);
  return 0;
}
// Pictogrammes Iportail : un trait de 2 px, bouts arrondis.
const TRACES = {
  note: ['M9 18V5l12-2v13', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  lecture: ['M7 4.5v15l12-7.5z'],
  pause: ['M8 5v14', 'M16 5v14'],
  precedent: ['M6 5v14', 'M19 5 9 12l10 7z'],
  suivant: ['M18 5v14', 'M5 5l10 7-10 7z'],
  loupe: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'm20 20-3.5-3.5'],
  retour: ['m15 5-7 7 7 7'],
  egaliseur: ['M6 18V10', 'M12 18V6', 'M18 18v-5'],
};
const picto = (nom, classe = 'mus-picto') => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: classe },
  TRACES[nom].map((d) => svg('path', { d })));

// --- Lecteur du portail ------------------------------------------------------------------------------------------------
// Il vit hors de la fenêtre de l’app : fermer Musique laisse la musique continuer (décision du propriétaire,
// 8 décembre 2026). Un seul élément audio pour toute la page. La fenêtre ouverte s’y branche (`vue`) pour s’afficher.
// Une écoute connectée (routes privées) s’arrête à la déconnexion et au verrouillage du portail ; une écoute de
// visiteur passe par les routes publiques, qui ne servent que la bibliothèque musicale.
const lecteur = {
  audio: null, file: creerFile(), lecture: null, interrompue: false, formatRefuse: false, positionSure: 0,
  base: '', prive: false, vue: null,
  demarrer(t, position = 0) {
    const audio = obtenirAudio();
    Object.assign(lecteur, { lecture: t, interrompue: false, formatRefuse: false, positionSure: position });
    audio.src = lecteur.base + 'titres/' + encodeURIComponent(t.id) + '/flux';
    if (position) audio.currentTime = position;
    void audio.play().catch(() => {});
    metadonneesSysteme(t);
    lecteur.vue?.dessiner();
    lecteur.vue?.annoncer('Lecture : ' + t.titre);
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
  // Arrêt complet : le flux est libéré et les commandes système disparaissent.
  arreter() {
    if (!lecteur.audio) return;
    lecteur.audio.pause();
    lecteur.audio.removeAttribute('src');
    lecteur.audio.load();
    Object.assign(lecteur, { lecture: null, interrompue: false, formatRefuse: false, positionSure: 0 });
    lecteur.file.remplir([], null);
    oublierSysteme();
    lecteur.vue?.dessiner();
  },
};
// Déconnexion, session expirée ou portail verrouillé : une écoute connectée s’arrête aussitôt.
for (const evenement of ['session-expiree', 'fin-session-privee', 'fermer-editeur-verrou']) addEventListener(evenement, () => { if (lecteur.prive) lecteur.arreter(); });

function obtenirAudio() {
  if (lecteur.audio) return lecteur.audio;
  const audio = el('audio', { preload: 'metadata', classe: 'mus-audio', hidden: true });
  document.body.append(audio);
  lecteur.audio = audio;
  audio.addEventListener('timeupdate', () => { if (!lecteur.interrompue) lecteur.positionSure = audio.currentTime; lecteur.vue?.progression(); });
  audio.addEventListener('loadedmetadata', () => lecteur.vue?.progression());
  audio.addEventListener('durationchange', () => lecteur.vue?.progression());
  for (const evenement of ['play', 'pause']) audio.addEventListener(evenement, () => {
    if (navigator.mediaSession) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
    lecteur.vue?.dessiner();
  });
  audio.addEventListener('ended', () => {
    const t = lecteur.file.suivant();
    if (t) lecteur.demarrer(t);
    else { lecteur.vue?.dessiner(); lecteur.vue?.annoncer('Fin de l’album.'); }
  });
  // Erreur réseau ou de décodage : la lecture s’arrête, la position est gardée et « Reprendre » relance une plage.
  // Les navigateurs signalent souvent une coupure réseau au démarrage comme un format refusé : le portail est donc
  // interrogé (HEAD) pour distinguer un format illisible ici (415, ou type que ce navigateur ne sait pas lire) d’une coupure.
  audio.addEventListener('error', async () => {
    const t = lecteur.lecture;
    const src = audio.getAttribute('src');
    if (!t || !src) return;
    Object.assign(lecteur, { interrompue: true, formatRefuse: false });
    lecteur.vue?.dessiner();
    let format = false;
    if (audio.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
      try {
        const rep = await fetch(src, { method: 'HEAD', credentials: 'same-origin', signal: AbortSignal.timeout(8000) });
        if (lecteur.prive && [401, 423].includes(rep.status)) {
          lecteur.arreter();
          if (lecteur.vue) lecteur.vue.terminer(rep.status); else if (rep.status === 401) dispatchEvent(new Event('session-expiree'));
          return;
        }
        const type = rep.headers.get('content-type')?.split(';', 1)[0] ?? '';
        format = rep.status === 415 || (rep.ok && type.startsWith('audio/') && audio.canPlayType(type) === '');
      } catch { /* coupure : la lecture pourra reprendre */ }
    }
    if (lecteur.lecture !== t || !lecteur.interrompue) return;
    lecteur.formatRefuse = format;
    lecteur.vue?.dessiner();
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

export function ouvrirApp({ source, autorise = () => true } = {}) {
  // Une vraie session ouvre la vue complète ; sinon, la vue publique (ou la vitrine).
  const prive = Boolean(lireCsrf() && lireCsrf() !== 'essai');
  const BASE = prive ? '/admin/api/' + ROUTE : '/api/musique/';
  const accessible = () => autorise() && (!prive || Boolean(lireCsrf() && lireCsrf() !== 'essai'));
  if (!accessible()) return null;
  const ouverte = document.querySelector('.musique-fenetre[open]');
  if (ouverte || restaurerFenetre('musique')) return ouverte ?? document.querySelector('.musique-fenetre[open]');
  fermerFenetreReduite('musique');
  if (!document.querySelector('link[data-musique-style]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: FEUILLE, 'data-musique-style': true }));
  }

  const etat = { artistes: null, recherche: '', artiste: null, albums: null, album: null, titres: null,
    erreur: null, vue: 'artistes' };
  const { file } = lecteur;
  const audio = obtenirAudio();
  let revision = 0, termine = false;

  // --- Squelette -----------------------------------------------------------------------------------------------------
  const dialogue = el('dialog', { classe: 'musique-fenetre', 'aria-label': 'Musique', closedby: 'any' });
  const titre = el('h1', { texte: 'Musique' });
  const fermer = el('button', { type: 'button', classe: 'mus-fermer', 'aria-label': 'Fermer Musique', onclick: () => dialogue.close() }, '×');
  const actualiser = actionBarre('Actualiser Musique', 'actualiser', () => void chargerBibliotheque(true));
  const barre = equiperBarreApp(el('header', { classe: 'mus-entete' }), { titre, debut: [fermer], fin: [actualiser] });
  const recherche = el('input', { type: 'search', classe: 'mus-recherche', placeholder: 'Rechercher un artiste',
    'aria-label': 'Rechercher un artiste', autocomplete: 'off', enterkeyhint: 'search' });
  const listeArtistes = el('ul', { classe: 'mus-artistes', 'aria-label': 'Artistes' });
  const laterale = el('nav', { classe: 'mus-laterale', 'aria-label': 'Artistes' },
    el('label', { classe: 'mus-champ' }, picto('loupe'), recherche), listeArtistes);
  const contenu = el('main', { classe: 'mus-contenu', tabindex: '-1', 'aria-label': 'Albums et titres' });
  const zoneLecteur = el('section', { classe: 'mus-lecteur', 'aria-label': 'Lecteur' });
  const statut = el('p', { classe: 'mus-masque', role: 'status', 'aria-live': 'polite' });
  const corps = el('div', { classe: 'mus-corps', 'data-vue': 'artistes' }, laterale, contenu, zoneLecteur);
  dialogue.append(barre, corps, statut);
  document.body.append(dialogue);

  const annoncer = (texte) => { statut.textContent = ''; requestAnimationFrame(() => { statut.textContent = texte; }); };
  // Jaquettes : demandées seulement une fois visibles, et JAQUETTES à la fois au plus. Safari ignore loading="lazy"
  // dans une liste qui défile : sans cette file, il demandait toute la bibliothèque d’un coup, saturait les connexions du
  // navigateur et bloquait la lecture des albums derrière des centaines d’images.
  // Visiteur : budget de jaquettes partagé par toutes les ouvertures de l’app (voir BUDGET_JAQUETTES) ; une fois épuisé,
  // les jaquettes visibles attendent qu’une place se libère.
  const enAttente = new Set();
  let enCours = 0, reprise = null;
  const lancerJaquettes = () => {
    reprise = null;
    for (const img of enAttente) {
      if (enCours >= JAQUETTES) return;
      if (!img.isConnected) { enAttente.delete(img); observateur.unobserve(img); continue; }
      const attente = prive ? 0 : reserverJaquette(img.dataset.src);
      if (attente) { reprise = setTimeout(lancerJaquettes, attente); return; }
      enAttente.delete(img);
      observateur.unobserve(img);
      enCours++;
      const fin = () => { enCours--; lancerJaquettes(); };
      img.addEventListener('load', () => { jaquettesRecues.add(img.dataset.src); fin(); }, { once: true });
      img.addEventListener('error', fin, { once: true });
      img.src = img.dataset.src;
    }
  };
  const observateur = new IntersectionObserver((entrees) => {
    for (const { target, isIntersecting } of entrees) {
      if (isIntersecting) enAttente.add(target); else enAttente.delete(target);
    }
    clearTimeout(reprise);
    reprise = setTimeout(lancerJaquettes, ARRET_JAQUETTES);
  });
  const image = (id, present, classe, alt = '') => {
    const repli = el('span', { classe: classe + ' mus-repli', 'aria-hidden': 'true' }, picto('note'));
    if (!present) return repli;
    // Vignette de la liste d’artistes (36 px) : petite image ; pochettes et lecteur : image normale.
    const taille = classe === 'mus-avatar' ? '/petite' : '';
    const img = el('img', { classe, 'data-src': BASE + 'images/' + encodeURIComponent(id) + taille, alt, decoding: 'async', width: '160', height: '160' });
    img.addEventListener('error', () => img.replaceWith(repli), { once: true });
    observateur.observe(img);
    return img;
  };
  // Commandes de liste : flèches haut et bas, Début et Fin déplacent le focus d’une ligne à l’autre.
  function naviguerAuClavier(liste) {
    liste.addEventListener('keydown', (e) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      const boutons = [...liste.querySelectorAll(':scope > li > button')];
      const i = boutons.indexOf(document.activeElement);
      if (i < 0) return;
      const cible = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: boutons.length - 1 }[e.key];
      if (boutons[cible]) { e.preventDefault(); boutons[cible].focus(); }
    });
  }
  naviguerAuClavier(listeArtistes);

  // --- Échanges ------------------------------------------------------------------------------------------------------
  // 401 : session expirée, la fenêtre se ferme et le portail redemande la connexion. 423 : portail verrouillé.
  function terminer(statutHttp) {
    if (statutHttp !== 401 && statutHttp !== 423) return false;
    termine = true;
    if (dialogue.open) dialogue.close();
    if (statutHttp === 401) dispatchEvent(new Event('session-expiree'));
    return true;
  }
  // `frais` : « Actualiser » demande au portail de relire Plex au lieu de sa liste gardée en mémoire.
  async function lire(chemin, { frais = false, ...options } = {}) {
    const entetes = frais ? { 'Cache-Control': 'no-cache' } : {};
    if (!accessible()) { dialogue.close(); return null; }
    let rep;
    if (prive) rep = await api(ROUTE + chemin, { ...options, entetes, signal: AbortSignal.timeout(DELAI) });
    else {
      try {
        const r = await fetch(BASE + chemin, { headers: { ...entetes, Accept: 'application/json' }, credentials: 'same-origin', signal: AbortSignal.timeout(DELAI) });
        rep = { ok: r.ok, statut: r.status, donnees: await r.json().catch(() => null) };
      } catch { rep = { ok: false, statut: 0, donnees: null }; }
    }
    if (termine || !dialogue.isConnected || (prive && terminer(rep.statut))) return null;
    return rep;
  }

  async function chargerBibliotheque(annonce = false) {
    const generation = ++revision;
    etat.erreur = null;
    if (!etat.artistes) dessinerArtistes();
    const rep = await lire('bibliotheque', { frais: annonce });
    if (!rep || generation !== revision) return;
    if (rep.ok && rep.donnees?.etat === 'non-configure') etat.erreur = 'non-configure';
    // Visiteur : 404 = musique non servie par ce portail (Plex non configuré, rôle public séparé) → vitrine.
    else if (!prive && rep.statut === 404) etat.erreur = 'vitrine';
    else if (rep.ok && Array.isArray(rep.donnees?.artistes)) {
      etat.artistes = rep.donnees.artistes;
      etat.tronque = rep.donnees.tronque === true;
    } else etat.erreur = 'indisponible';
    dessinerArtistes();
    dessinerContenu();
    if (annonce) annoncer(etat.erreur ? 'La bibliothèque est indisponible.' : 'Bibliothèque actualisée.');
  }

  async function choisirArtiste(artiste) {
    const generation = ++revision;
    Object.assign(etat, { artiste, albums: null, album: null, titres: null, vue: 'albums', erreurAlbums: false });
    dessinerArtistes();
    dessinerContenu();
    // En compact, la liste des artistes disparaît : le focus passe au titre du volet ouvert.
    if (corps.clientWidth <= 760) contenu.querySelector('.mus-titre-artiste')?.focus({ preventScroll: true });
    const rep = await lire('artistes/' + encodeURIComponent(artiste.id));
    if (!rep || generation !== revision) return;
    if (!rep.ok || !Array.isArray(rep.donnees?.albums)) { etat.erreurAlbums = true; dessinerContenu(); return; }
    etat.albums = rep.donnees.albums;
    dessinerContenu();
    if (etat.albums.length) await choisirAlbum(etat.albums[0], { focus: false });
  }

  async function choisirAlbum(album, { focus = true } = {}) {
    const generation = ++revision;
    Object.assign(etat, { album, titres: null, erreurTitres: false });
    dessinerContenu();
    const rep = await lire('albums/' + encodeURIComponent(album.id));
    if (!rep || generation !== revision) return;
    if (!rep.ok || !Array.isArray(rep.donnees?.titres)) etat.erreurTitres = true;
    else etat.titres = rep.donnees.titres.map((t) => ({ ...t, album: album.titre, albumId: album.id, image: album.image,
      artiste: t.artiste || etat.artiste?.nom || '' }));
    dessinerContenu();
    if (focus) dialogue.querySelector('.mus-titres button')?.focus({ preventScroll: true });
  }

  // --- Barre latérale : artistes ---------------------------------------------------------------------------------------
  function etatVide(texte, { reessayer } = {}) {
    return el('div', { classe: 'mus-etat', role: 'status' }, picto('note', 'mus-picto mus-picto-grand'), el('p', { texte }),
      reessayer ? el('button', { type: 'button', classe: 'mus-bouton', texte: 'Réessayer', onclick: reessayer }) : null);
  }
  function dessinerArtistes() {
    // Vitrine : rien à rechercher.
    recherche.parentElement.hidden = etat.erreur === 'vitrine';
    if (etat.erreur === 'vitrine') {
      listeArtistes.replaceChildren(el('li', {}, etatVide('La bibliothèque musicale n’est pas disponible sur ce portail pour le moment.')));
      return;
    }
    if (etat.erreur === 'non-configure') {
      listeArtistes.replaceChildren(el('li', {}, etatVide('Plex à configurer : renseignez l’adresse et le jeton Plex dans Réglages.')));
      return;
    }
    if (etat.erreur) { listeArtistes.replaceChildren(el('li', {}, etatVide('Bibliothèque Plex indisponible.', { reessayer: () => void chargerBibliotheque(true) }))); return; }
    if (!etat.artistes) { listeArtistes.replaceChildren(el('li', { classe: 'mus-etat', role: 'status', 'aria-busy': 'true', texte: 'Lecture de la bibliothèque…' })); return; }
    if (!etat.artistes.length) { listeArtistes.replaceChildren(el('li', {}, etatVide('Aucun artiste dans la bibliothèque musicale.'))); return; }
    const visibles = filtrerArtistes(etat.artistes, etat.recherche);
    const focus = document.activeElement?.dataset?.artiste;
    // replaceChildren écrirait « null » en texte : les éléments facultatifs sont filtrés.
    listeArtistes.replaceChildren(...[...visibles.map((a) => el('li', {},
      el('button', { type: 'button', classe: 'mus-ligne', 'data-artiste': a.id, 'aria-current': etat.artiste?.id === a.id ? 'true' : null,
        onclick: () => void choisirArtiste(a) }, image(a.id, a.image, 'mus-avatar'), el('span', { classe: 'mus-ligne-texte', texte: a.nom })))),
    visibles.length ? null : el('li', { classe: 'mus-etat', texte: 'Aucun artiste ne correspond.' }),
    etat.tronque ? el('li', { classe: 'mus-note', texte: 'Seuls les 5 000 premiers artistes sont affichés.' }) : null].filter(Boolean));
    if (focus) listeArtistes.querySelector(`[data-artiste="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }
  recherche.addEventListener('input', () => { etat.recherche = recherche.value; dessinerArtistes(); });

  // --- Contenu : albums et titres --------------------------------------------------------------------------------------
  function dessinerContenu() {
    corps.dataset.vue = etat.vue;
    // Le focus posé sur l’en-tête (titre, retour) suit sa nouvelle version après chaque rendu.
    const enTete = ['mus-titre-artiste', 'mus-retour'].find((c) => document.activeElement?.classList?.contains(c));
    const rendu = dessinerContenuSeul();
    if (enTete) contenu.querySelector('.' + enTete)?.focus({ preventScroll: true });
    return rendu;
  }
  function dessinerContenuSeul() {
    const retour = el('button', { type: 'button', classe: 'mus-retour', onclick: () => revenir() }, picto('retour'), 'Artistes');
    if (etat.erreur === 'vitrine') {
      contenu.replaceChildren(el('div', { classe: 'mus-vitrine' }, picto('note', 'mus-picto mus-picto-grand'),
        el('h2', { texte: 'Musique' }),
        el('p', { texte: 'Parcourez les artistes, les albums et les titres de la bibliothèque musicale du portail et écoutez-les dans le navigateur.' }),
        el('p', { classe: 'mus-secondaire', texte: 'La bibliothèque musicale n’est pas disponible sur ce portail pour le moment.' })));
      return;
    }
    if (!etat.artiste) {
      contenu.replaceChildren(etatVide(etat.artistes?.length ? 'Choisissez un artiste pour voir ses albums.' : 'Votre musique Plex s’affichera ici.'));
      return;
    }
    const entete = el('div', { classe: 'mus-artiste' }, retour,
      image(etat.artiste.id, etat.artiste.image, 'mus-avatar mus-avatar-grand'),
      el('div', {}, el('h2', { tabindex: '-1', classe: 'mus-titre-artiste', texte: etat.artiste.nom }),
        el('p', { classe: 'mus-secondaire', texte: etat.albums ? pluriel(etat.albums.length, 'album') : '' })));
    if (etat.erreurAlbums) { contenu.replaceChildren(entete, etatVide('Albums indisponibles.', { reessayer: () => void choisirArtiste(etat.artiste) })); return; }
    if (!etat.albums) { contenu.replaceChildren(entete, el('p', { classe: 'mus-etat', role: 'status', texte: 'Lecture des albums…' })); return; }
    if (!etat.albums.length) { contenu.replaceChildren(entete, etatVide('Aucun album pour cet artiste.')); return; }
    const pochettes = el('ul', { classe: 'mus-albums', 'aria-label': 'Albums' }, etat.albums.map((a) => el('li', {},
      el('button', { type: 'button', classe: 'mus-album', 'data-album': a.id, 'aria-pressed': String(etat.album?.id === a.id),
        onclick: () => void choisirAlbum(a) },
      image(a.id, a.image, 'mus-pochette'),
      el('span', { classe: 'mus-album-titre', texte: a.titre }),
      el('span', { classe: 'mus-secondaire', texte: a.annee ? String(a.annee) : '' }),
      lecteur.lecture?.albumId === a.id ? badge() : null))));
    const focus = document.activeElement?.dataset;
    contenu.replaceChildren(...[entete, el('h3', { classe: 'mus-section', texte: 'Albums' }), pochettes, dessinerTitres()].filter(Boolean));
    if (focus?.album) contenu.querySelector(`[data-album="${CSS.escape(focus.album)}"]`)?.focus({ preventScroll: true });
    if (focus?.titre) contenu.querySelector(`[data-titre="${CSS.escape(focus.titre)}"]`)?.focus({ preventScroll: true });
  }

  function dessinerTitres() {
    if (!etat.album) return null;
    const section = el('section', { classe: 'mus-album-detail', 'aria-label': 'Titres de ' + etat.album.titre },
      el('h3', { classe: 'mus-section', texte: etat.album.titre + (etat.album.annee ? ' · ' + etat.album.annee : '') }));
    if (etat.erreurTitres) { section.append(etatVide('Titres indisponibles.', { reessayer: () => void choisirAlbum(etat.album) })); return section; }
    if (!etat.titres) { section.append(el('p', { classe: 'mus-etat', role: 'status', texte: 'Lecture des titres…' })); return section; }
    if (!etat.titres.length) { section.append(etatVide('Cet album ne contient aucun titre.')); return section; }
    const disques = new Set(etat.titres.map((t) => t.disque)).size > 1;
    const liste = el('ol', { classe: 'mus-titres' }, etat.titres.map((t) => {
      const actif = lecteur.lecture?.id === t.id;
      const enPause = actif && audio.paused;
      return el('li', {}, el('button', { type: 'button', classe: 'mus-titre', 'data-titre': t.id, 'aria-current': actif ? 'true' : null,
        'aria-label': [t.titre, t.artiste, duree((t.duree ?? NaN) / 1000), actif ? (enPause ? 'en pause' : 'en lecture') : null].filter(Boolean).join(', '),
        onclick: () => (actif ? basculer() : jouer(t)) },
      el('span', { classe: 'mus-numero', 'aria-hidden': 'true' }, actif ? picto(enPause ? 'pause' : 'egaliseur') : numero(t, disques)),
      el('span', { classe: 'mus-titre-texte' }, el('span', { classe: 'mus-titre-nom', texte: t.titre }),
        t.artiste && t.artiste !== etat.artiste?.nom ? el('span', { classe: 'mus-secondaire', texte: t.artiste }) : null),
      el('span', { classe: 'mus-duree', 'aria-hidden': 'true', texte: duree((t.duree ?? NaN) / 1000) })));
    }));
    naviguerAuClavier(liste);
    section.append(liste);
    return section;
  }

  // Lecture, pause ou changement de titre : seules la liste des titres et la marque « En lecture » changent.
  function rafraichirLecture() {
    const ancien = contenu.querySelector('.mus-album-detail');
    if (!ancien) return;
    const focus = document.activeElement?.dataset?.titre;
    ancien.replaceWith(dessinerTitres());
    if (focus) contenu.querySelector(`[data-titre="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    for (const bouton of contenu.querySelectorAll('.mus-album')) {
      bouton.querySelector('.mus-badge')?.remove();
      if (bouton.dataset.album === lecteur.lecture?.albumId) bouton.append(badge());
    }
  }
  const badge = () => el('span', { classe: 'mus-badge' }, picto('egaliseur'), 'En lecture');

  function revenir() {
    const precedent = etat.artiste?.id;
    etat.vue = 'artistes';
    corps.dataset.vue = 'artistes';
    if (precedent) listeArtistes.querySelector(`[data-artiste="${CSS.escape(precedent)}"]`)?.focus({ preventScroll: true });
  }

  // --- Lecteur ---------------------------------------------------------------------------------------------------------
  const pochetteLecteur = el('div', { classe: 'mus-lecteur-pochette' });
  const nomLecture = el('p', { classe: 'mus-lecteur-titre', texte: 'Aucune lecture' });
  const detailLecture = el('p', { classe: 'mus-secondaire mus-lecteur-detail', texte: 'Choisissez un titre.' });
  const ecoule = el('span', { classe: 'mus-temps', texte: '0:00' });
  const restant = el('span', { classe: 'mus-temps', texte: '–:––' });
  const curseur = el('input', { type: 'range', classe: 'mus-curseur', min: '0', max: '0', step: '1', value: '0',
    'aria-label': 'Position dans le titre', disabled: true });
  const precedent = el('button', { type: 'button', classe: 'mus-commande', 'aria-label': 'Titre précédent', title: 'Titre précédent',
    disabled: true, onclick: () => lecteur.precedent() }, picto('precedent'));
  const lectureBouton = el('button', { type: 'button', classe: 'mus-commande mus-commande-principale', 'aria-label': 'Lecture', title: 'Lecture',
    disabled: true, onclick: () => basculer() }, picto('lecture'));
  const suivant = el('button', { type: 'button', classe: 'mus-commande', 'aria-label': 'Titre suivant', title: 'Titre suivant',
    disabled: true, onclick: () => lecteur.suivant() }, picto('suivant'));
  const alerte = el('p', { classe: 'mus-alerte', hidden: true });
  const reprendre = el('button', { type: 'button', classe: 'mus-bouton', texte: 'Reprendre la lecture', hidden: true, onclick: () => relancer() });
  zoneLecteur.append(pochetteLecteur,
    el('div', { classe: 'mus-lecteur-textes' }, nomLecture, detailLecture),
    el('div', { classe: 'mus-progression' }, ecoule, curseur, restant),
    el('div', { classe: 'mus-commandes', role: 'group', 'aria-label': 'Commandes de lecture' }, precedent, lectureBouton, suivant),
    el('div', { classe: 'mus-alerte-ligne' }, alerte, reprendre));

  function dessinerLecteur() {
    const t = lecteur.lecture;
    corps.toggleAttribute('data-lecture', Boolean(t));
    pochetteLecteur.replaceChildren(t ? image(t.albumId, t.image, 'mus-pochette') : el('span', { classe: 'mus-pochette mus-repli', 'aria-hidden': 'true' }, picto('note')));
    nomLecture.textContent = t?.titre ?? 'Aucune lecture';
    detailLecture.textContent = t ? [t.artiste, t.album].filter(Boolean).join(' · ') : 'Choisissez un titre.';
    const pause = !t || audio.paused;
    lectureBouton.replaceChildren(picto(pause ? 'lecture' : 'pause'));
    lectureBouton.setAttribute('aria-label', pause ? 'Lecture' : 'Pause');
    lectureBouton.title = pause ? 'Lecture' : 'Pause';
    lectureBouton.disabled = !t;
    precedent.disabled = !t;
    suivant.disabled = !t || !file.aSuivant();
    alerte.hidden = !lecteur.interrompue;
    reprendre.hidden = !lecteur.interrompue || lecteur.formatRefuse;
    alerte.textContent = lecteur.formatRefuse ? 'Ce format audio n’est pas lu par ce navigateur.'
      : lecteur.interrompue ? 'Lecture interrompue : la connexion au serveur Plex a été perdue.' : '';
    progression();
  }

  function progression() {
    const total = Number.isFinite(audio.duration) ? audio.duration : (lecteur.lecture?.duree ?? NaN) / 1000;
    const position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    curseur.disabled = !lecteur.lecture || !Number.isFinite(total);
    curseur.max = String(Number.isFinite(total) ? Math.max(1, Math.floor(total)) : 0);
    if (!curseur.matches(':active')) curseur.value = String(Math.floor(position));
    // Remplissage de la piste (WebKit n’a pas de pseudo-élément de progression) : pourcentage synchronisé ici.
    const part = Number(curseur.max) > 0 ? Math.min(100, (Number(curseur.value) / Number(curseur.max)) * 100) : 0;
    curseur.style.setProperty('--mus-progression', part + '%');
    curseur.setAttribute('aria-valuetext', `${dureeParlee(Number(curseur.value))} sur ${dureeParlee(total)}`);
    ecoule.textContent = duree(Number(curseur.value));
    restant.textContent = Number.isFinite(total) ? '−' + duree(Math.max(0, total - Number(curseur.value))) : '–:––';
  }

  function jouer(titreChoisi) {
    if (!accessible()) { dialogue.close(); return; }
    Object.assign(lecteur, { base: BASE, prive });
    file.remplir(etat.titres ?? [titreChoisi], titreChoisi.id);
    lecteur.demarrer(titreChoisi);
  }
  const { basculer, relancer } = lecteur;

  curseur.addEventListener('input', () => { progression(); });
  curseur.addEventListener('change', () => { audio.currentTime = Number(curseur.value); lecteur.positionSure = Number(curseur.value); });

  // Espace bascule lecture et pause, sauf dans un champ, un bouton ou le curseur (qui gardent leur comportement).
  dialogue.addEventListener('keydown', (e) => {
    if (e.key !== ' ' || e.defaultPrevented || e.target.closest('input, button, textarea, select, a')) return;
    if (!lecteur.lecture) return;
    e.preventDefault();
    basculer();
  });

  // --- Cycle de vie ----------------------------------------------------------------------------------------------------
  equiperFenetre(dialogue, barre, { id: 'musique', titre: 'Musique', systeme: 'musique', privee: true,
    autorise: accessible, source: source ?? document.activeElement });
  // La fenêtre ne fait qu’afficher le lecteur du portail : la fermer laisse la musique continuer.
  const vue = { dessiner: () => { dessinerLecteur(); rafraichirLecture(); }, progression, annoncer, terminer };
  lecteur.vue = vue;
  dialogue.addEventListener('close', () => {
    revision++;
    observateur.disconnect();
    enAttente.clear();
    clearTimeout(reprise);
    if (lecteur.vue === vue) lecteur.vue = null;
    dialogue.remove();
  }, { once: true });
  dialogue.showModal();
  dessinerArtistes();
  dessinerContenu();
  dessinerLecteur();
  void chargerBibliotheque();
  return dialogue;
}
