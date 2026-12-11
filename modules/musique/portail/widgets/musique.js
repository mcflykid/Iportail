// Widget « Musique » (#887) : comme les ajouts récents de Plex, les derniers albums ajoutés ; pendant une écoute, les
// commandes du titre en cours. Toucher une pochette ouvre l’album ; toucher le reste du widget ouvre l’app.
import { auNettoyage, el, RELEVE, lireSource, surveillerSource, marquerReleve } from '/app/socle.js';
import { baseMusique, creerImages, picto, sessionPrivee } from '../commun.js';
import { lecteur, lireAuHasard } from '../lecteur.js';

const CADENCE = 5 * 60_000;   // les ajouts sont rares ; le visiteur n’a que 600 requêtes par tranche de 10 min

// Petit (2 × 2) : un album ; moyen (4 × 2) : trois ; grand (4 × 4) : six et les actions.
const formatWidget = (it) => (it.w === 2 ? 'petit' : it.h <= 2 ? 'moyen' : 'grand');
export const PAR_PAGE = Object.freeze({ petit: 1, moyen: 3, grand: 6 });
const RECENTS_EN_LECTURE = 4;

const bouton = (classe, nom, picture, onclick) => el('button', { type: 'button', classe, 'aria-label': nom, title: nom, onclick }, picture);

function ouvrirAlbum(album, prive) {
  lecteur.albumDemande = { album, prive };
  dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'musique' } }));
}

export function monter(noeud, w, it) {
  noeud.classList.add('media');
  const format = formatWidget(it), parPage = PAR_PAGE[format];
  const prive = Boolean(it.pagePrivee && it.sourcesPrivees) && sessionPrivee();
  const images = creerImages({ prive });
  noeud.dataset.musiquePrivee = String(prive);
  let actif = true;
  const accessible = () => actif && (!prive || sessionPrivee());
  const enLecture = () => accessible() ? lecteur.lecturePour(prive) : null;
  const peutLancer = () => accessible() && (prive || !lecteur.prive);
  let imagesPubliques;
  let albums = [], page = 0, message = 'Chargement…';

  // --- En-tête ---------------------------------------------------------------------------------------------------------
  const titre = w.label || 'Musique';
  const precedent = el('button', { type: 'button', classe: 'nav mus-w-precedent', 'aria-label': 'Albums précédents', texte: '‹', onclick: () => { page--; dessinerAlbums(); } });
  const suivant = el('button', { type: 'button', classe: 'nav mus-w-suivant', 'aria-label': 'Albums suivants', texte: '›', onclick: () => { page++; dessinerAlbums(); } });
  const hasard = () => { if (peutLancer()) void lireAuHasard(prive, undefined, peutLancer); };
  const hasardRond = format === 'grand' ? null : bouton('mus-w-hasard', 'Lecture aléatoire', picto('aleatoire'), hasard);
  // En petit, la feuille commune pose les flèches sur les côtés : elles restent les premiers boutons de l’en-tête.
  const entete = el('header', {}, el('h3', {}, el('span', { texte: titre, title: titre })), el('span', { classe: 'espace' }),
    ...(format === 'petit' ? [precedent, suivant, hasardRond] : [hasardRond, precedent, suivant]).filter(Boolean));

  // --- Au repos : derniers albums ajoutés ------------------------------------------------------------------------------
  const piste = el('div', { classe: 'piste', hidden: true });
  const etat = el('p', { classe: 'media-message', role: 'status' });
  const toutHasard = format === 'grand' ? el('button', { type: 'button', classe: 'mus-w-action', onclick: hasard }, picto('aleatoire'), 'Lecture aléatoire') : null;

  const tuile = album => el('figure', {}, images.image(album.id, album.image, 'affiche'),
    el('figcaption', {}, el('strong', { texte: album.titre }), format === 'petit' || !album.artiste ? null : el('span', { texte: album.artiste })),
    // Bouton posé sur toute la tuile : la mise en page reste celle des ajouts récents.
    el('button', { type: 'button', classe: 'mus-w-ouvrir', 'data-album': album.id, 'aria-label': ['Ouvrir l’album ' + album.titre, album.artiste].filter(Boolean).join(', '),
      onclick: () => { if (accessible()) ouvrirAlbum(album, prive); } }));

  // --- Pendant une écoute ----------------------------------------------------------------------------------------------
  const pochette = el('div', { classe: 'mus-w-pochette' });
  const nom = el('strong', { classe: 'mus-w-titre' });
  const artiste = el('span', { classe: 'mus-w-artiste' });
  const jouerPause = bouton('mus-w-commande mus-w-principale', 'Pause', picto('pause'), () => { if (enLecture()) lecteur.basculer(); });
  const avant = bouton('mus-w-commande', 'Titre précédent', picto('precedent'), () => { if (enLecture()) lecteur.precedent(); });
  const apres = bouton('mus-w-commande', 'Titre suivant', picto('suivant'), () => { if (enLecture()) lecteur.suivant(); });
  const melange = el('button', { type: 'button', classe: 'mus-w-action', 'aria-pressed': 'false', onclick: () => { if (enLecture()) void lecteur.basculerAleatoire(); } });
  const rangeeRecents = el('div', { classe: 'mus-w-recents' });
  const enCours = el('div', { classe: 'mus-w-lecture', hidden: true },
    format === 'petit' ? [nom, jouerPause]
      : el('div', { classe: 'mus-w-haut' }, pochette, el('div', { classe: 'mus-w-textes' }, nom, artiste),
        el('div', { classe: 'mus-w-commandes', role: 'group', 'aria-label': 'Commandes de lecture' }, avant, jouerPause, apres)),
    format === 'grand' ? [melange, el('p', { classe: 'mus-w-section', texte: 'Ajoutés récemment' }), rangeeRecents] : null);

  noeud.append(entete, ...[piste, enCours, etat, toutHasard].filter(Boolean));
  noeud.classList.add('avec-age-collecte');
  noeud.dataset.format = format;

  function dessinerAlbums() {
    page = Math.max(0, Math.min(page, Math.ceil(albums.length / parPage) - 1));
    piste.replaceChildren(...albums.slice(page * parPage, (page + 1) * parPage).map(tuile));
    precedent.disabled = page === 0;
    suivant.disabled = (page + 1) * parPage >= albums.length;
    if (format === 'grand') rangeeRecents.replaceChildren(...albums.slice(0, RECENTS_EN_LECTURE).map(tuile));
    dessinerEtat();
  }

  function dessinerEtat() {
    const joue = Boolean(enLecture());
    enCours.hidden = !joue;
    piste.hidden = joue || !albums.length;
    etat.hidden = joue || albums.length > 0;
    etat.textContent = message;
    const lancement = toutHasard ?? hasardRond;
    lancement.hidden = joue || !albums.length;
    lancement.disabled = !peutLancer();
    precedent.hidden = suivant.hidden = joue || albums.length <= parPage;
  }

  // Titre en cours : seuls les textes et pictogrammes changent, la pochette n’est refaite qu’au changement d’album.
  function dessinerLecture() {
    const t = enLecture();
    dessinerEtat();
    if (!t) {
      delete pochette.dataset.album;
      pochette.replaceChildren();
      nom.textContent = nom.title = artiste.textContent = '';
      return;
    }
    const cle = baseMusique(lecteur.prive) + t.albumId;
    if (format !== 'petit' && pochette.dataset.album !== cle) {
      pochette.dataset.album = cle;
      const imagesLecture = lecteur.prive === prive ? images : (imagesPubliques ??= creerImages({ prive: false }));
      pochette.replaceChildren(imagesLecture.image(t.albumId, t.image, 'affiche'));
    }
    nom.textContent = t.titre;
    nom.title = t.titre;
    artiste.textContent = t.artiste;
    const pause = lecteur.audio.paused;
    const libelle = pause ? 'Lecture' : 'Pause';
    if (jouerPause.getAttribute('aria-label') !== libelle) {
      jouerPause.replaceChildren(picto(pause ? 'lecture' : 'pause'));
      jouerPause.setAttribute('aria-label', libelle);
      jouerPause.title = libelle;
    }
    apres.disabled = !lecteur.file.aSuivant();
    const aleatoire = lecteur.file.estAleatoire();
    melange.setAttribute('aria-pressed', String(aleatoire));
    melange.replaceChildren(picto('aleatoire'), aleatoire ? 'Aléatoire activé' : 'Aléatoire');
  }

  async function maj(lire) {
    try {
      const r = await lire();
      if (!accessible()) return;
      if (it.rafraichir === false) marquerReleve(noeud, r?.[RELEVE]);
      albums = Array.isArray(r.albums) ? r.albums : [];
      message = r.etat === 'non-configure' ? 'Plex à configurer' : albums.length ? '' : 'Aucun ajout récent';
    } catch {
      if (!accessible()) return;
      if (it.rafraichir === false) marquerReleve(noeud);
      message = albums.length ? '' : 'Indisponible pour le moment';
    }
    dessinerAlbums();
    dessinerLecture();
  }

  // Le lecteur vit au niveau de la page : le widget suit ses changements tant que la page existe.
  lecteur.abonnes.add(dessinerLecture);
  auNettoyage(() => {
    actif = false;
    lecteur.abonnes.delete(dessinerLecture);
    images.arreter();
    imagesPubliques?.arreter();
  });
  dessinerAlbums();
  dessinerLecture();
  const chemin = baseMusique(prive) + 'recents';
  if (it.rafraichir === false) void maj(() => lireSource(chemin));
  else surveillerSource(noeud, chemin, maj, { intervalle: CADENCE });
}
