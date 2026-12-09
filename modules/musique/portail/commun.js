// Briques partagées par l’app Musique et son widget : pictogrammes, lecture des listes et jaquettes.
// Connecté : routes privées. Visiteur : routes publiques. Le navigateur ne voit jamais le jeton Plex.
import { el, svg } from '/app/dom.js';
import { api, lireCsrf } from '/app/connexion.js';

const FEUILLE = '/app/modules/musique/musique.css';
const DELAI = 15_000;         // une liste qui ne répond pas devient une erreur avec « Réessayer », jamais une attente sans fin
const JAQUETTES = 4;          // jaquettes demandées en même temps : le reste des connexions sert aux listes et au son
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
  aleatoire: ['M16 4h4v4', 'M4 19 20 4', 'M20 16v4h-4', 'M14.5 14.5 20 20', 'M4 5l5 5'],
  repeter: ['M17 3l3 3-3 3', 'M4 11V9a3 3 0 0 1 3-3h13', 'M7 21l-3-3 3-3', 'M20 13v2a3 3 0 0 1-3 3H4'],
  tri: ['M7 4v16', 'm3 16 4 4 4-4', 'M17 20V4', 'm13 8 4-4 4 4'],
  loupe: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'm20 20-3.5-3.5'],
  retour: ['m15 5-7 7 7 7'],
  avant: ['m9 5 7 7-7 7'],
  egaliseur: ['M6 18V10', 'M12 18V6', 'M18 18v-5'],
};
export const picto = (nom, classe = 'mus-picto') => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: classe },
  TRACES[nom].map((d) => svg('path', { d })));

export function chargerFeuille() {
  if (!document.querySelector('link[data-musique-style]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: FEUILLE, 'data-musique-style': true }));
  }
}

export const sessionPrivee = () => Boolean(lireCsrf() && lireCsrf() !== 'essai');
export const baseMusique = (prive) => (prive ? '/admin/api/prive/musique/' : '/api/musique/');

// `frais` : « Actualiser » demande au portail de relire Plex au lieu de sa liste gardée en mémoire.
export async function lireMusique(prive, chemin, { frais = false } = {}) {
  const entetes = frais ? { 'Cache-Control': 'no-cache' } : {};
  if (prive) return api('prive/musique/' + chemin, { entetes, signal: AbortSignal.timeout(DELAI) });
  try {
    const r = await fetch(baseMusique(false) + chemin, { headers: { ...entetes, Accept: 'application/json' }, credentials: 'same-origin', signal: AbortSignal.timeout(DELAI) });
    return { ok: r.ok, statut: r.status, donnees: await r.json().catch(() => null), reponse: r };
  } catch { return { ok: false, statut: 0, donnees: null }; }
}

// Jaquettes : demandées seulement une fois visibles, et JAQUETTES à la fois au plus. Safari ignore loading="lazy"
// dans une liste qui défile : sans cette file, il demandait toute la bibliothèque d’un coup, saturait les connexions du
// navigateur et bloquait la lecture des albums derrière des centaines d’images.
// Visiteur : budget partagé par toutes les vues (BUDGET_JAQUETTES) ; une fois épuisé, les jaquettes visibles attendent
// qu’une place se libère.
export function creerImages({ prive }) {
  const base = baseMusique(prive);
  const enAttente = new Set();
  let enCours = 0, reprise = null;
  const lancer = () => {
    reprise = null;
    for (const img of enAttente) {
      if (enCours >= JAQUETTES) return;
      if (!img.isConnected) { enAttente.delete(img); observateur.unobserve(img); continue; }
      const attente = prive ? 0 : reserverJaquette(img.dataset.src);
      if (attente) { reprise = setTimeout(lancer, attente); return; }
      enAttente.delete(img);
      observateur.unobserve(img);
      enCours++;
      const fin = () => { enCours--; lancer(); };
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
    reprise = setTimeout(lancer, ARRET_JAQUETTES);
  });
  return {
    // `petite` : vignette de liste (36 à 40 px) ; sinon l’image normale.
    image(id, present, classe, { petite = false } = {}) {
      const repli = el('span', { classe: classe + ' mus-repli', 'aria-hidden': 'true' }, picto('note'));
      if (!present) return repli;
      const img = el('img', { classe, 'data-src': base + 'images/' + encodeURIComponent(id) + (petite ? '/petite' : ''), alt: '', decoding: 'async', width: '160', height: '160' });
      img.addEventListener('error', () => img.replaceWith(repli), { once: true });
      observateur.observe(img);
      return img;
    },
    arreter() {
      observateur.disconnect();
      enAttente.clear();
      clearTimeout(reprise);
    },
  };
}
