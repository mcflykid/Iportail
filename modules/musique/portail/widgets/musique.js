// Widget des derniers albums ajoutés. Toucher une pochette ouvre l’album dans l’app.
import { auNettoyage, el, RELEVE, lireSource, surveillerSource, marquerReleve } from '/app/socle.js';
import { baseMusique, creerImages, sessionPrivee } from '../commun.js';
import { lecteur } from '../lecteur.js';

const CADENCE = 5 * 60_000;   // les ajouts sont rares ; le visiteur n’a que 600 requêtes par tranche de 10 min

// Petit (2 × 2) : un album ; moyen (4 × 2) : trois ; grand (4 × 4) : six.
const formatWidget = (it) => (it.w === 2 ? 'petit' : it.h <= 2 ? 'moyen' : 'grand');
export const PAR_PAGE = Object.freeze({ petit: 1, moyen: 3, grand: 6 });
function ouvrirAlbum(album, prive) {
  lecteur.albumDemande = { album, prive };
  dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'musique' } }));
}

export function monter(noeud, _widget, it) {
  noeud.classList.add('media');
  const format = formatWidget(it), parPage = PAR_PAGE[format];
  const prive = Boolean(it.pagePrivee && it.sourcesPrivees) && sessionPrivee();
  const images = creerImages({ prive });
  noeud.dataset.musiquePrivee = String(prive);
  let actif = true;
  const accessible = () => actif && (!prive || sessionPrivee());
  let albums = [], page = 0, message = 'Chargement…';

  // --- En-tête ---------------------------------------------------------------------------------------------------------
  const titre = 'Musique - Ajouts récents';
  const precedent = el('button', { type: 'button', classe: 'nav mus-w-precedent', 'aria-label': 'Albums précédents', texte: '‹', onclick: () => { page--; dessinerAlbums(); } });
  const suivant = el('button', { type: 'button', classe: 'nav mus-w-suivant', 'aria-label': 'Albums suivants', texte: '›', onclick: () => { page++; dessinerAlbums(); } });
  const entete = el('header', {}, el('h3', {}, el('span', { texte: titre, title: titre })), el('span', { classe: 'espace' }), precedent, suivant);
  const piste = el('div', { classe: 'piste', hidden: true });
  const etat = el('p', { classe: 'media-message', role: 'status' });
  const tuile = album => el('figure', {}, images.image(album.id, album.image, 'affiche'),
    el('figcaption', {}, el('strong', { texte: album.titre }), format === 'petit' || !album.artiste ? null : el('span', { texte: album.artiste })),
    // Bouton posé sur toute la tuile : la mise en page reste celle des ajouts récents.
    el('button', { type: 'button', classe: 'mus-w-ouvrir', 'data-album': album.id, 'aria-label': ['Ouvrir l’album ' + album.titre, album.artiste].filter(Boolean).join(', '),
      onclick: () => { if (accessible()) ouvrirAlbum(album, prive); } }));

  noeud.append(entete, piste, etat);
  noeud.classList.add('avec-age-collecte');
  noeud.dataset.format = format;

  function dessinerAlbums() {
    page = Math.max(0, Math.min(page, Math.ceil(albums.length / parPage) - 1));
    piste.replaceChildren(...albums.slice(page * parPage, (page + 1) * parPage).map(tuile));
    precedent.disabled = page === 0;
    suivant.disabled = (page + 1) * parPage >= albums.length;
    piste.hidden = !albums.length;
    etat.hidden = albums.length > 0;
    etat.textContent = message;
    precedent.hidden = suivant.hidden = albums.length <= parPage;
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
  }

  auNettoyage(() => {
    actif = false;
    images.arreter();
  });
  dessinerAlbums();
  const chemin = baseMusique(prive) + 'recents';
  if (it.rafraichir === false) void maj(() => lireSource(chemin));
  else surveillerSource(noeud, chemin, maj, { intervalle: CADENCE });
}
