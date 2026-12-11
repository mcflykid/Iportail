// Vue « Titres » de l’app Musique (#887) : toute la bibliothèque à plat, recherche, tri, « Tout lire » et « Aléatoire ».
// Les titres arrivent par pages de 100 ; seule la liste défile.
import { el } from '/app/socle.js';
import { duree, pluriel, titresInedits } from './musique-modele.js';
import { lireMusique, picto } from './commun.js';
import { lecteur, lireAuHasard, tirage } from './lecteur.js';

const TRIS = [['nom', 'Nom'], ['artiste', 'Artiste'], ['ajout', 'Date d’ajout']];
const PAUSE_SAISIE = 250;
const MAX_FILE_FILTREE = 500;   // « Aléatoire » sur une recherche : au plus ce nombre de résultats

const adresse = (tri, q, debut) => 'titres?' + new URLSearchParams({ tri, debut: String(debut), ...(q && { q }) });

// Suite d’une liste paginée, indépendante de la fenêtre : la file continue de se remplir une fois l’app fermée.
function pages(prive, tri, q, debut, total) {
  let position = debut;
  return async () => {
    if (position >= total) return [];
    const rep = await lireMusique(prive, adresse(tri, q, position));
    const titres = rep.ok && Array.isArray(rep.donnees?.titres) ? rep.donnees.titres : [];
    if (rep.ok) total = titres.length ? rep.donnees.total : position;
    position += titres.length;
    return titres;
  };
}

// lire(chemin, options) : lecture liée à la fenêtre (null si elle se ferme) ; image : fabrique de jaquettes de l’app.
export function creerVueTitres({ prive, lire, image, accessible, annoncer }) {
  const etat = { titres: [], position: 0, total: 0, tri: 'nom', q: '', erreur: false, charge: false, enCours: false };
  const connus = new Set();
  let revision = 0, attente = null;

  const recherche = el('input', { type: 'search', classe: 'mus-recherche', placeholder: 'Titre, artiste ou album',
    'aria-label': 'Rechercher un titre', autocomplete: 'off', enterkeyhint: 'search', maxlength: '100' });
  const tri = el('select', { classe: 'mus-tri-choix', 'aria-label': 'Trier les titres par' },
    TRIS.map(([valeur, texte]) => el('option', { value: valeur, texte })));
  const toutLire = el('button', { type: 'button', classe: 'mus-bouton', disabled: true, onclick: () => jouerDepuis() }, picto('lecture'), 'Tout lire');
  const auHasard = el('button', { type: 'button', classe: 'mus-bouton mus-bouton-doux', disabled: true, onclick: () => void melanger() }, picto('aleatoire'), 'Aléatoire');
  const compte = el('p', { classe: 'mus-compte mus-secondaire' });
  const liste = el('ul', { classe: 'mus-rangees', 'aria-label': 'Titres' });
  const message = el('div', { classe: 'mus-etat', role: 'status', hidden: true });
  const guet = el('div', { classe: 'mus-guet', 'aria-hidden': 'true' });
  const defile = el('div', { classe: 'mus-defile' }, liste, message, guet);
  const noeud = el('main', { classe: 'mus-vue-titres', 'aria-label': 'Tous les titres' },
    el('div', { classe: 'mus-outils' },
      el('label', { classe: 'mus-champ' }, picto('loupe'), recherche),
      el('label', { classe: 'mus-tri' }, picto('tri'), tri),
      el('div', { classe: 'mus-outils-lecture' }, toutLire, auHasard)),
    compte, defile);

  function rangee(t) {
    return el('li', {}, el('button', { type: 'button', classe: 'mus-rangee', 'data-titre': t.id, onclick: () => (lecteur.lecturePour(prive)?.id === t.id ? lecteur.basculer() : jouerDepuis(t)) },
      el('span', { classe: 'mus-vignette-cadre' }, image(t.albumId, t.image, 'mus-vignette', { petite: true })),
      el('span', { classe: 'mus-titre-texte' }, el('span', { classe: 'mus-titre-nom', texte: t.titre }),
        el('span', { classe: 'mus-secondaire mus-titre-nom' }, t.artiste,
          t.album ? el('span', { classe: 'mus-album-compact', texte: (t.artiste ? ' · ' : '') + t.album }) : null)),
      el('span', { classe: 'mus-rangee-album mus-secondaire mus-titre-nom', texte: t.album }),
      el('span', { classe: 'mus-duree', texte: duree((t.duree ?? NaN) / 1000) })));
  }

  // Titre en cours : marqué sur sa ligne, et dit aux lecteurs d’écran.
  function marquer() {
    const enPause = lecteur.audio?.paused ?? true;
    for (const bouton of liste.querySelectorAll('.mus-rangee')) {
      const actif = bouton.dataset.titre === lecteur.lecturePour(prive)?.id;
      if (actif) bouton.setAttribute('aria-current', 'true'); else bouton.removeAttribute('aria-current');
      bouton.querySelector('.mus-marque')?.remove();
      if (actif) bouton.querySelector('.mus-vignette-cadre').append(el('span', { classe: 'mus-marque' }, picto(enPause ? 'pause' : 'egaliseur'),
        el('span', { classe: 'mus-masque', texte: enPause ? 'En pause, ' : 'En lecture, ' })));
    }
  }

  function dire(texte, reessayer) {
    message.hidden = !texte;
    message.replaceChildren(...(texte ? [el('p', { texte }),
      reessayer ? el('button', { type: 'button', classe: 'mus-bouton', texte: 'Réessayer', onclick: reessayer }) : null].filter(Boolean) : []));
  }

  async function page(frais = false) {
    const generation = revision;
    etat.enCours = true;
    dire(etat.titres.length ? 'Chargement de la suite…' : 'Lecture des titres…');
    const rep = await lire(adresse(etat.tri, etat.q, etat.position), { frais });
    if (!rep || generation !== revision) return;
    etat.enCours = false;
    if (!rep.ok || !Array.isArray(rep.donnees?.titres)) {
      etat.erreur = true;
      dire('Titres indisponibles.', () => { etat.erreur = false; void page(); });
      return;
    }
    const { titres, total, tronque } = rep.donnees;
    etat.charge = true;
    // Page vide : la liste a raccourci depuis l’annonce du total ; sans cela, la suite serait redemandée sans fin.
    etat.position += titres.length;
    etat.total = titres.length ? total : etat.position;
    const neufs = titresInedits(titres, connus);
    etat.titres.push(...neufs);
    liste.append(...neufs.map(rangee));
    marquer();
    compte.textContent = pluriel(etat.total, 'titre') + (tronque ? ' · seuls les 30 000 premiers sont proposés' : '');
    toutLire.disabled = auHasard.disabled = !etat.titres.length;
    dire(etat.titres.length ? '' : etat.q ? 'Aucun titre ne correspond. Essayez un autre mot.' : 'Aucun titre dans la bibliothèque musicale.');
    // Liste plus courte que la zone visible : la suite ne viendrait jamais d’un défilement.
    surveiller();
  }

  const reste = () => etat.charge && !etat.erreur && !etat.enCours && titresManquants();
  const titresManquants = () => etat.position < etat.total;
  const guetteur = new IntersectionObserver(([entree]) => { if (entree.isIntersecting && reste()) void page(); }, { root: defile, rootMargin: '300px' });
  // Réobserver redonne l’état présent du repère, même s’il n’a pas bougé.
  function surveiller() { guetteur.unobserve(guet); guetteur.observe(guet); }

  function recharger({ frais = false } = {}) {
    revision++;
    connus.clear();
    Object.assign(etat, { titres: [], position: 0, total: 0, erreur: false, charge: false, enCours: false });
    liste.replaceChildren();
    compte.textContent = '';
    toutLire.disabled = auHasard.disabled = true;
    defile.scrollTop = 0;
    return page(frais);
  }

  // La file reprend les titres chargés ; la suite de la liste et un tirage dans toute la liste viennent à la demande.
  function jouerDepuis(titre) {
    if (!accessible()) return;
    const { tri: ordre, q, total, position } = etat;
    if (!titre) lecteur.file.aleatoire(false);
    lecteur.jouer({ prive, titres: etat.titres, depart: titre?.id,
      source: { suite: pages(prive, ordre, q, position, total),
        melange: q ? valide => resultats(ordre, q, total, valide) : () => tirage(prive) } });
  }
  async function resultats(ordre, q, total, valide) {
    const suite = pages(prive, ordre, q, 0, total);
    const titres = [];
    while (valide() && titres.length < MAX_FILE_FILTREE) {
      const lot = await suite();
      if (!lot.length) break;
      titres.push(...lot.slice(0, MAX_FILE_FILTREE - titres.length));
    }
    return titres;
  }
  // « Aléatoire » : toute la bibliothèque, ou les résultats de la recherche en cours.
  async function melanger() {
    const generation = revision;
    const valide = () => generation === revision && accessible();
    const { tri: ordre, q, total } = etat;
    auHasard.disabled = true;
    const joue = await lireAuHasard(prive, q ? enCours => resultats(ordre, q, total, enCours) : undefined, valide);
    if (!valide()) return;
    auHasard.disabled = !etat.titres.length;
    if (joue === false) annoncer('Lecture aléatoire indisponible.');
  }

  recherche.addEventListener('input', () => {
    clearTimeout(attente);
    attente = setTimeout(() => {
      if (recherche.value.trim() === etat.q) return;
      etat.q = recherche.value.trim();
      void recharger();
    }, PAUSE_SAISIE);
  });
  tri.addEventListener('change', () => { etat.tri = tri.value; void recharger(); });

  return {
    noeud,
    // Première ouverture de la vue : la liste n’est demandée qu’à ce moment.
    ouvrir() { if (!etat.charge && !etat.enCours) void page(); },
    actualiser() { return recharger({ frais: true }); },
    marquer,
    arreter() { revision++; clearTimeout(attente); guetteur.disconnect(); },
  };
}
