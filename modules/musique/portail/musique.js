// App Musique (#704, #887) : bibliothèque musicale Plex, artistes → albums → titres ou tous les titres, lecture dans le
// navigateur.
// Présentation inspirée d’un lecteur de démonstration (barre latérale, pochettes, lecteur à droite), redessinée dans
// la DA d’Iportail (docs/direction-artistique.md) : aucune reprise de code ni de média tiers.
// Le navigateur ne voit jamais le jeton Plex : listes, jaquettes et flux passent par les routes du portail.
// Connecté : routes privées. Visiteur : routes publiques, écoute permise sans réglage (décision du 8 décembre 2026) ;
// la vitrine ne reste que si le portail ne sert pas la musique (Plex non configuré, rôle public séparé).
// Grand écran : artistes | albums et titres | lecteur. Plus étroit : le lecteur passe en barre basse.
// Compact (≤ 760 px) : un volet à la fois, retour aux artistes.
import { chargerFeuilleModule, equiperFenetre, fermerFenetreReduite, restaurerFenetre, actionBarre, equiperBarreApp, el } from '/app/socle.js';
import { duree, dureeParlee, filtrerArtistes, numero, pluriel } from './musique-modele.js';
import { creerImages, lireMusique, picto, sessionPrivee } from './commun.js';
import { lecteur, obtenirAudio } from './lecteur.js';
import { creerVueTitres } from './titres.js';

const REPETITION_LIBELLES = { non: 'Répétition désactivée', tout: 'Répéter tout', un: 'Répéter ce titre' };

export function ouvrirApp({ source, autorise = () => true } = {}) {
  // Une vraie session ouvre la vue complète ; sinon, la vue publique (ou la vitrine).
  const demande = lecteur.prendreAlbum();
  const prive = sessionPrivee() && (demande?.prive ?? (source?.dataset?.musiquePrivee !== 'false'));
  const lectureVisible = () => lecteur.lecturePour(prive);
  const accessible = () => autorise() && (!prive || sessionPrivee());
  if (!accessible()) return null;
  const ouverte = document.querySelector('.musique-fenetre[open]');
  if (lecteur.vue?.prive === prive && (ouverte || restaurerFenetre('musique'))) {
    if (demande?.prive === prive) void lecteur.vue.ouvrirAlbum(demande.album);
    return ouverte ?? document.querySelector('.musique-fenetre[open]');
  }
  ouverte?.close();
  fermerFenetreReduite('musique');
  void chargerFeuilleModule('musique').catch(() => {});

  const etat = { artistes: null, recherche: '', artiste: null, fiche: null, album: null, titres: null,
    erreur: null, vue: 'artistes', mode: 'artistes' };
  const { file } = lecteur;
  const audio = obtenirAudio();
  const images = creerImages({ prive });
  const image = images.image;
  let imagesPubliques;
  let revision = 0, termine = false, chargement = null;

  // --- Squelette -----------------------------------------------------------------------------------------------------
  const dialogue = el('dialog', { classe: 'musique-fenetre', 'aria-label': 'Musique', closedby: 'any' });
  const segment = (mode, texte) => el('button', { type: 'button', classe: 'mus-segment', 'data-mode': mode, 'aria-pressed': String(mode === 'artistes'),
    texte, onclick: () => choisirMode(mode) });
  const segments = el('div', { classe: 'mus-segments', role: 'group', 'aria-label': 'Vue' }, segment('artistes', 'Artistes'), segment('titres', 'Titres'));
  const fermer = el('button', { type: 'button', classe: 'mus-fermer', 'aria-label': 'Fermer Musique', onclick: () => dialogue.close() }, '×');
  const actualiser = actionBarre('Actualiser Musique', 'actualiser', () => {
    chargement = chargerBibliotheque(true);
    if (etat.mode === 'titres') void vueTitres.actualiser();
  });
  const barre = equiperBarreApp(el('header', { classe: 'mus-entete' }), { centre: segments, debut: [fermer], fin: [actualiser] });
  const recherche = el('input', { type: 'search', classe: 'mus-recherche', placeholder: 'Rechercher un artiste',
    'aria-label': 'Rechercher un artiste', autocomplete: 'off', enterkeyhint: 'search' });
  const listeArtistes = el('ul', { classe: 'mus-artistes', 'aria-label': 'Artistes' });
  const laterale = el('nav', { classe: 'mus-laterale', 'aria-label': 'Artistes' },
    el('label', { classe: 'mus-champ' }, picto('loupe'), recherche), listeArtistes);
  const contenu = el('main', { classe: 'mus-contenu', tabindex: '-1', 'aria-label': 'Albums et titres' });
  const zoneLecteur = el('section', { classe: 'mus-lecteur', 'aria-label': 'Lecteur' });
  const statut = el('p', { classe: 'mus-masque', role: 'status', 'aria-live': 'polite' });
  const vueTitres = creerVueTitres({ prive, lire, image, accessible, annoncer: (texte) => annoncer(texte) });
  vueTitres.noeud.hidden = true;
  const corps = el('div', { classe: 'mus-corps', 'data-vue': 'artistes', 'data-mode': 'artistes' }, laterale, contenu, vueTitres.noeud, zoneLecteur);
  dialogue.append(barre, corps, statut);
  document.body.append(dialogue);

  const annoncer = (texte) => { statut.textContent = ''; requestAnimationFrame(() => { statut.textContent = texte; }); };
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
  async function lire(chemin, options) {
    if (!accessible()) { dialogue.close(); return null; }
    const rep = await lireMusique(prive, chemin, options);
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

  async function choisirArtiste(artiste, albumDemande) {
    const generation = ++revision;
    Object.assign(etat, { artiste, fiche: null, album: null, titres: null, vue: 'albums', erreurFiche: false });
    dessinerArtistes();
    dessinerContenu();
    // En compact, la liste des artistes disparaît : le focus passe au titre du volet ouvert.
    if (corps.clientWidth <= 760) contenu.querySelector('.mus-titre-artiste')?.focus({ preventScroll: true });
    const rep = await lire(cheminArtiste());
    if (!rep || generation !== revision) return;
    if (!rep.ok || !Array.isArray(rep.donnees?.albums) || !Array.isArray(rep.donnees.apparitions)) {
      if (albumDemande) return ouvrirAlbumSeul(albumDemande);
      etat.erreurFiche = true; dessinerContenu(); return;
    }
    etat.fiche = rep.donnees;
    dessinerContenu();
    const selection = albumDemande ?? etat.fiche.albums[0];
    if (selection) await choisirAlbum(selection, { focus: false });
  }

  const cheminArtiste = () => 'artistes/' + encodeURIComponent(etat.artiste.id);
  async function changerPageArtiste(debut, bouton) {
    const fiche = etat.fiche;
    if (fiche.pageEnCours) return;
    fiche.pageEnCours = true;
    bouton.setAttribute('aria-disabled', 'true');
    const rep = await lire(cheminArtiste() + '?debut=' + debut);
    fiche.pageEnCours = false;
    const ancienne = contenu.querySelector('.mus-titres-artiste');
    if (!rep || etat.fiche !== fiche || !ancienne) return;
    bouton.removeAttribute('aria-disabled');
    if (!rep.ok || !Array.isArray(rep.donnees?.titres)) {
      fiche.erreurPage = true;
      const message = ancienne.querySelector('.mus-page-etat');
      message.hidden = false;
      message.textContent = 'Impossible de lire la page de titres. Réessayez.';
      return;
    }
    const { titres, totalTitres, precedent, suivant, tronque } = rep.donnees;
    Object.assign(fiche, { titres, totalTitres, precedent, suivant, tronque, erreurPage: false });
    const section = dessinerTitresArtiste();
    if (!section) { dessinerContenu(); return; }
    ancienne.replaceWith(section);
    section.querySelector('h3').focus({ preventScroll: true });
  }

  // Album touché dans le widget : vue Artistes, sur cet artiste et cet album.
  async function ouvrirAlbum(album) {
    choisirMode('artistes');
    await chargement;
    if (!dialogue.isConnected || !accessible()) return;
    if (!album.artisteId) return ouvrirAlbumSeul(album);
    const artiste = etat.artistes?.find((a) => a.id === album.artisteId) ?? { id: album.artisteId, nom: album.artiste, image: false };
    await choisirArtiste(artiste, album);
  }

  function ouvrirAlbumSeul(album) {
    Object.assign(etat, { artiste: null, fiche: null, vue: 'albums' });
    dessinerArtistes();
    return choisirAlbum(album);
  }

  function choisirMode(mode) {
    etat.mode = mode;
    corps.dataset.mode = mode;
    for (const b of segments.children) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    const titresVisibles = mode === 'titres';
    laterale.hidden = contenu.hidden = titresVisibles;
    vueTitres.noeud.hidden = !titresVisibles;
    if (titresVisibles) vueTitres.ouvrir();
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
    if (focus) contenu.querySelector('.mus-album-detail .mus-titres button')?.focus({ preventScroll: true });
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
    if (etat.erreur) { listeArtistes.replaceChildren(el('li', {}, etatVide('Bibliothèque Plex indisponible.', { reessayer: () => { chargement = chargerBibliotheque(true); } }))); return; }
    if (!etat.artistes) { listeArtistes.replaceChildren(el('li', { classe: 'mus-etat', role: 'status', 'aria-busy': 'true', texte: 'Lecture de la bibliothèque…' })); return; }
    if (!etat.artistes.length && !etat.tronque) { listeArtistes.replaceChildren(el('li', {}, etatVide('Aucun artiste dans la bibliothèque musicale.'))); return; }
    const visibles = filtrerArtistes(etat.artistes, etat.recherche);
    const focus = document.activeElement?.dataset?.artiste;
    // replaceChildren écrirait « null » en texte : les éléments facultatifs sont filtrés.
    listeArtistes.replaceChildren(...[...visibles.map((a) => el('li', {},
      el('button', { type: 'button', classe: 'mus-ligne', 'data-artiste': a.id, 'aria-current': etat.artiste?.id === a.id ? 'true' : null,
        onclick: () => void choisirArtiste(a) }, image(a.id, a.image, 'mus-avatar', { petite: true }), el('span', { classe: 'mus-ligne-texte', texte: a.nom })))),
    visibles.length ? null : el('li', { classe: 'mus-etat', texte: etat.recherche ? 'Aucun artiste ne correspond.' : 'Aucun artiste dans la partie consultée.' }),
    etat.tronque ? el('li', { classe: 'mus-note', texte: 'La liste des artistes est partielle.' }) : null].filter(Boolean));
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
    const retour = el('button', { type: 'button', classe: 'mus-retour', 'aria-label': 'Retour aux artistes',
      title: 'Retour aux artistes', onclick: () => revenir() }, picto('retour'));
    if (etat.erreur === 'vitrine') {
      contenu.replaceChildren(el('div', { classe: 'mus-vitrine' }, picto('note', 'mus-picto mus-picto-grand'),
        el('h2', { texte: 'Musique' }),
        el('p', { texte: 'Parcourez les artistes, les albums et les titres de la bibliothèque musicale du portail et écoutez-les dans le navigateur.' }),
        el('p', { classe: 'mus-secondaire', texte: 'La bibliothèque musicale n’est pas disponible sur ce portail pour le moment.' })));
      return;
    }
    if (!etat.artiste) {
      if (etat.album) { contenu.replaceChildren(retour, dessinerTitres()); return; }
      contenu.replaceChildren(etatVide(etat.artistes?.length ? 'Choisissez un artiste pour voir ses albums et ses titres.' : 'Votre musique Plex s’affichera ici.'));
      return;
    }
    const fiche = etat.fiche;
    const compte = fiche && [fiche.albums.length && pluriel(fiche.albums.length, 'album'),
      fiche.totalTitres && pluriel(fiche.totalTitres, 'titre')].filter(Boolean).join(' · ');
    const entete = el('div', { classe: 'mus-artiste' }, retour,
      image(etat.artiste.id, etat.artiste.image, 'mus-avatar mus-avatar-grand'),
      el('div', {}, el('h2', { tabindex: '-1', classe: 'mus-titre-artiste', texte: etat.artiste.nom }),
        compte ? el('p', { classe: 'mus-secondaire', texte: compte }) : null));
    if (etat.erreurFiche) { contenu.replaceChildren(entete, etatVide('Albums et titres indisponibles.', { reessayer: () => void choisirArtiste(etat.artiste) })); return; }
    if (!fiche) { contenu.replaceChildren(entete, el('p', { classe: 'mus-etat', role: 'status', texte: 'Lecture des albums et des titres…' })); return; }
    if (!compte && !etat.album) {
      contenu.replaceChildren(entete, etatVide(fiche.tronque ? 'Aucun titre dans le relevé partiel de Plex.' : 'Aucun titre disponible pour cet artiste.'));
      return;
    }
    const actif = document.activeElement;
    const focus = actif?.dataset;
    const dansTitresArtiste = actif?.closest('.mus-titres-artiste');
    contenu.replaceChildren(...[entete, ...pochettes('Albums', fiche.albums),
      ...pochettes('Apparaît dans', fiche.apparitions), dessinerTitres(), dessinerTitresArtiste(),
      fiche.tronque ? el('p', { classe: 'mus-note', texte: 'Le relevé des titres ou des apparitions est partiel.' }) : null].filter(Boolean));
    if (focus?.album) contenu.querySelector(`[data-album="${CSS.escape(focus.album)}"]`)?.focus({ preventScroll: true });
    if (focus?.titre) {
      contenu.querySelector(`${dansTitresArtiste ? '.mus-titres-artiste' : '.mus-album-detail'} [data-titre="${CSS.escape(focus.titre)}"]`)
        ?.focus({ preventScroll: true });
    }
  }

  function pochettes(titre, albums) {
    if (!albums.length) return [];
    return [el('h3', { classe: 'mus-section', texte: titre }),
      el('ul', { classe: 'mus-albums', role: 'list', 'aria-label': titre }, albums.map((a) => el('li', {},
      el('button', { type: 'button', classe: 'mus-album', 'data-album': a.id, 'aria-pressed': String(etat.album?.id === a.id),
        onclick: () => void choisirAlbum(a) },
      image(a.id, a.image, 'mus-pochette'),
      el('span', { classe: 'mus-album-titre', texte: a.titre }),
      el('span', { classe: 'mus-secondaire', texte: a.annee ? String(a.annee) : '' }),
      lectureVisible()?.albumId === a.id ? badge() : null))))];
  }

  function dessinerTitres() {
    if (!etat.album) return null;
    const section = el('section', { classe: 'mus-album-detail', 'aria-label': 'Titres de ' + etat.album.titre },
      el('div', { classe: 'mus-album-entete' },
        el('h3', { classe: 'mus-section', texte: etat.album.titre + (etat.album.annee ? ' · ' + etat.album.annee : '') }),
        etat.titres?.length ? el('div', { classe: 'mus-album-actions' },
          el('button', { type: 'button', classe: 'mus-bouton', 'aria-label': 'Lire l’album', onclick: () => jouerAlbum(false) }, picto('lecture'), 'Lecture'),
          el('button', { type: 'button', classe: 'mus-bouton mus-bouton-doux', 'aria-label': 'Lire l’album en aléatoire', onclick: () => jouerAlbum(true) },
            picto('aleatoire'), 'Aléatoire')) : null));
    if (etat.erreurTitres) { section.append(etatVide('Titres indisponibles.', { reessayer: () => void choisirAlbum(etat.album) })); return section; }
    if (!etat.titres) { section.append(el('p', { classe: 'mus-etat', role: 'status', texte: 'Lecture des titres…' })); return section; }
    if (!etat.titres.length) { section.append(etatVide('Cet album ne contient aucun titre.')); return section; }
    section.append(listeTitres(etat.titres, { album: true }));
    return section;
  }

  function dessinerTitresArtiste() {
    const { titres, totalTitres, precedent, suivant, erreurPage } = etat.fiche;
    if (!totalTitres) return null;
    const bouton = (texte, position) => el('button', { type: 'button', classe: 'mus-bouton', texte,
      onclick: (e) => void changerPageArtiste(position, e.currentTarget) });
    const pagination = precedent != null || suivant != null ? el('div', { classe: 'mus-album-actions' },
      precedent != null ? bouton('Titres précédents', precedent) : null,
      suivant != null ? bouton('Titres suivants', suivant) : null) : null;
    return el('section', { classe: 'mus-titres-artiste' },
      el('h3', { classe: 'mus-section', tabindex: '-1', texte: 'Titres' }), listeTitres(titres), pagination,
      pagination ? el('p', { classe: 'mus-page-etat mus-note', role: 'status', hidden: !erreurPage,
        texte: erreurPage ? 'Impossible de lire la page de titres. Réessayez.' : '' }) : null);
  }

  function listeTitres(titres, { album = false } = {}) {
    const liste = el('ol', { classe: album ? 'mus-titres' : 'mus-titres-credit', role: 'list' }, lignesTitres(titres, album));
    naviguerAuClavier(liste);
    return liste;
  }

  function lignesTitres(titres, album) {
    const disques = album && new Set(titres.map((t) => t.disque)).size > 1;
    return titres.map((t) => {
      const actif = lectureVisible()?.id === t.id;
      const enPause = actif && audio.paused;
      return el('li', {}, el('button', { type: 'button', classe: 'mus-titre', 'data-titre': t.id, 'aria-current': actif ? 'true' : null,
        'aria-label': [t.titre, t.artiste, !album && t.album, duree((t.duree ?? NaN) / 1000),
          actif ? (enPause ? 'en pause' : 'en lecture') : null].filter(Boolean).join(', '),
        onclick: () => (actif ? basculer() : jouer(t, titres)) },
      el('span', { classe: 'mus-numero', 'aria-hidden': 'true' }, actif ? picto(enPause ? 'pause' : 'egaliseur') : album ? numero(t, disques) : null),
      el('span', { classe: 'mus-titre-texte' }, el('span', { classe: 'mus-titre-nom', texte: t.titre }),
        !album && t.album ? el('span', { classe: 'mus-secondaire', texte: t.album })
          : t.artiste && t.artiste !== etat.artiste?.nom ? el('span', { classe: 'mus-secondaire', texte: t.artiste }) : null),
      el('span', { classe: 'mus-duree', 'aria-hidden': 'true', texte: duree((t.duree ?? NaN) / 1000) })));
    });
  }

  // Lecture, pause ou changement de titre : seules la liste des titres et la marque « En lecture » changent.
  function rafraichirLecture() {
    for (const [selecteur, titres, album] of [['.mus-titres', etat.titres, true], ['.mus-titres-credit', etat.fiche?.titres, false]]) {
      const liste = contenu.querySelector(selecteur);
      if (!liste || !titres) continue;
      const focus = liste.contains(document.activeElement) && document.activeElement.dataset.titre;
      liste.replaceChildren(...lignesTitres(titres, album));
      if (focus) liste.querySelector(`[data-titre="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    }
    for (const bouton of contenu.querySelectorAll('.mus-album')) {
      bouton.querySelector('.mus-badge')?.remove();
      if (bouton.dataset.album === lectureVisible()?.albumId) bouton.append(badge());
    }
  }
  const badge = () => el('span', { classe: 'mus-badge' }, picto('egaliseur'), 'En lecture');

  function revenir() {
    const precedent = etat.artiste?.id;
    etat.vue = 'artistes';
    corps.dataset.vue = 'artistes';
    if (!precedent) recherche.focus({ preventScroll: true });
    else listeArtistes.querySelector(`[data-artiste="${CSS.escape(precedent)}"]`)?.focus({ preventScroll: true });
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
  const aleatoire = el('button', { type: 'button', classe: 'mus-commande mus-mode mus-alea', 'aria-label': 'Lecture aléatoire', title: 'Lecture aléatoire',
    'aria-pressed': 'false', onclick: () => void lecteur.basculerAleatoire() }, picto('aleatoire'));
  const repetition = el('button', { type: 'button', classe: 'mus-commande mus-mode mus-rep', 'aria-pressed': 'false', onclick: () => lecteur.repeter() });
  const modes = el('p', { classe: 'mus-secondaire mus-modes' });
  const alerte = el('p', { classe: 'mus-alerte', hidden: true });
  const reprendre = el('button', { type: 'button', classe: 'mus-bouton', texte: 'Reprendre la lecture', hidden: true, onclick: () => relancer() });
  zoneLecteur.append(pochetteLecteur,
    el('div', { classe: 'mus-lecteur-textes' }, nomLecture, detailLecture),
    el('div', { classe: 'mus-progression' }, ecoule, curseur, restant),
    el('div', { classe: 'mus-commandes', role: 'group', 'aria-label': 'Commandes de lecture' },
      aleatoire, el('div', { classe: 'mus-transport' }, precedent, lectureBouton, suivant), repetition),
    modes,
    el('div', { classe: 'mus-alerte-ligne' }, alerte, reprendre));

  function dessinerLecteur() {
    const t = lectureVisible();
    corps.toggleAttribute('data-lecture', Boolean(t));
    // La pochette n’est remplacée qu’au changement d’album : pause et reprise ne la font pas clignoter.
    const album = t?.image ? t.albumId : '';
    const cle = album && (lecteur.prive ? 'prive-' : 'public-') + album;
    if (pochetteLecteur.dataset.album !== cle) {
      pochetteLecteur.dataset.album = cle;
      const fabrique = t && prive && !lecteur.prive ? (imagesPubliques ??= creerImages({ prive: false })) : images;
      pochetteLecteur.replaceChildren(fabrique.image(album, Boolean(album), 'mus-pochette'));
    }
    nomLecture.textContent = t?.titre ?? 'Aucune lecture';
    detailLecture.textContent = t ? [t.artiste, t.album].filter(Boolean).join(' · ') : 'Choisissez un titre.';
    const pause = !t || audio.paused;
    lectureBouton.replaceChildren(picto(pause ? 'lecture' : 'pause'));
    lectureBouton.setAttribute('aria-label', pause ? 'Lecture' : 'Pause');
    lectureBouton.title = pause ? 'Lecture' : 'Pause';
    lectureBouton.disabled = !t;
    precedent.disabled = !t;
    suivant.disabled = !t || !file.aSuivant();
    dessinerModes();
    alerte.hidden = !t || !lecteur.interrompue;
    reprendre.hidden = !t || !lecteur.interrompue || lecteur.formatRefuse;
    alerte.textContent = !t ? '' : lecteur.formatRefuse ? 'Ce format audio n’est pas lu par ce navigateur.'
      : lecteur.interrompue ? 'Lecture interrompue : la connexion au serveur Plex a été perdue.' : '';
    progression();
  }

  function dessinerModes() {
    const masque = lecteur.prive && !prive;
    aleatoire.disabled = repetition.disabled = masque;
    const melange = !masque && file.estAleatoire(), repeter = masque ? 'non' : file.repetition();
    aleatoire.setAttribute('aria-pressed', String(melange));
    repetition.setAttribute('aria-pressed', String(repeter !== 'non'));
    repetition.setAttribute('aria-label', REPETITION_LIBELLES[repeter]);
    repetition.title = REPETITION_LIBELLES[repeter];
    repetition.replaceChildren(...[picto('repeter'), repeter === 'un' ? el('span', { classe: 'mus-un', 'aria-hidden': 'true', texte: '1' }) : null].filter(Boolean));
    modes.textContent = [melange && 'Aléatoire', repeter !== 'non' && REPETITION_LIBELLES[repeter]].filter(Boolean).join(' · ');
  }

  function progression() {
    const t = lectureVisible();
    const total = t && Number.isFinite(audio.duration) ? audio.duration : (t?.duree ?? NaN) / 1000;
    const position = t && Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    curseur.disabled = !t || !Number.isFinite(total);
    curseur.max = String(Number.isFinite(total) ? Math.max(1, Math.floor(total)) : 0);
    if (!curseur.matches(':active')) curseur.value = String(Math.floor(position));
    // Remplissage de la piste (WebKit n’a pas de pseudo-élément de progression) : pourcentage synchronisé ici.
    const part = Number(curseur.max) > 0 ? Math.min(100, (Number(curseur.value) / Number(curseur.max)) * 100) : 0;
    curseur.style.setProperty('--mus-progression', part + '%');
    curseur.setAttribute('aria-valuetext', `${dureeParlee(Number(curseur.value))} sur ${dureeParlee(total)}`);
    ecoule.textContent = duree(Number(curseur.value));
    restant.textContent = Number.isFinite(total) ? '−' + duree(Math.max(0, total - Number(curseur.value))) : '–:––';
  }

  function jouer(titreChoisi, titres) {
    if (!accessible()) { dialogue.close(); return; }
    lecteur.jouer({ prive, titres, depart: titreChoisi.id });
  }
  // « Lecture » joue l’album dans l’ordre, « Aléatoire » dans le désordre.
  function jouerAlbum(melange) {
    if (!accessible()) { dialogue.close(); return; }
    file.aleatoire(melange);
    lecteur.jouer({ prive, titres: etat.titres });
  }
  const { basculer, relancer } = lecteur;

  curseur.addEventListener('input', () => { progression(); });
  curseur.addEventListener('change', () => { audio.currentTime = Number(curseur.value); lecteur.positionSure = Number(curseur.value); });

  // Espace bascule lecture et pause, sauf dans un champ, un bouton ou le curseur (qui gardent leur comportement).
  dialogue.addEventListener('keydown', (e) => {
    if (e.key !== ' ' || e.defaultPrevented || e.target.closest('input, button, textarea, select, a')) return;
    if (!lectureVisible()) return;
    e.preventDefault();
    basculer();
  });

  // --- Cycle de vie ----------------------------------------------------------------------------------------------------
  equiperFenetre(dialogue, barre, { id: 'musique', titre: 'Musique', systeme: 'musique', privee: true,
    autorise: accessible, source: source ?? document.activeElement });
  // La fenêtre ne fait qu’afficher le lecteur du portail : la fermer laisse la musique continuer.
  const vue = { prive, dessiner: () => { dessinerLecteur(); rafraichirLecture(); vueTitres.marquer(); }, progression, annoncer: texte => { if (lectureVisible()) annoncer(texte); }, terminer, ouvrirAlbum };
  lecteur.vue = vue;
  dialogue.addEventListener('close', () => {
    revision++;
    images.arreter();
    imagesPubliques?.arreter();
    vueTitres.arreter();
    if (lecteur.vue === vue) lecteur.vue = null;
    dialogue.remove();
  }, { once: true });
  dialogue.showModal();
  dessinerArtistes();
  dessinerContenu();
  dessinerLecteur();
  chargement = chargerBibliotheque();
  if (demande && demande.prive === prive) void ouvrirAlbum(demande.album);
  return dialogue;
}
