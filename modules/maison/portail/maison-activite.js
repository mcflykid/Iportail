import { el, svg } from '/app/dom.js';
import { surveillerSource } from '/app/rafraichissement.js';
import { ouvrirFeuilleMaison } from './maison-feuille.js';

const paris = { timeZone: 'Europe/Paris' };
const jourParis = new Intl.DateTimeFormat('fr-CA', { ...paris, year: 'numeric', month: '2-digit', day: '2-digit' });
const dateParis = new Intl.DateTimeFormat('fr-FR', { ...paris, weekday: 'long', day: 'numeric', month: 'long' });
const heureParis = new Intl.DateTimeFormat('fr-FR', { ...paris, hour: '2-digit', minute: '2-digit' });

export const jourActiviteMaison = (date = Date.now()) => jourParis.format(date);

export const FILTRES_ACTIVITE = [['tout', 'Tout'], ['lumieres', 'Lumières'], ['cameras', 'Caméras'], ['appareils', 'Appareils']];
const pictos = {
  lumieres: ['maison-activite-lumieres', 'M9 18h6m-5 3h4m-5-6c0-2-3-2.5-3-6a6 6 0 1112 0c0 3.5-3 4-3 6'],
  cameras: ['maison-activite-cameras', 'M3 6h12v12H3zM15 10l6-4v12l-6-4'],
  appareils: ['maison-activite-appareils', 'M4 5h16v11H4zM8 20h8m-4-4v4'],
};

function trierEvenements(evenements, filtre) {
  return evenements.map((e) => ({ ...e, date: Date.parse(e.quand) }))
    .filter((e) => Number.isFinite(e.date) && (filtre === 'tout' || filtre === e.categorie))
    .sort((a, b) => b.date - a.date);
}

function grouperDates(dates, maintenant) {
  const aujourdHui = jourParis.format(maintenant);
  const hier = jourParis.format(Date.parse(aujourdHui + 'T12:00:00Z') - 86_400_000);
  const jours = new Map();
  for (const evenement of dates) {
    const jour = jourParis.format(evenement.date);
    if (!jours.has(jour)) jours.set(jour, {
      titre: jour === aujourdHui ? 'Aujourd’hui' : jour === hier ? 'Hier' : dateParis.format(evenement.date),
      evenements: [],
    });
    jours.get(jour).evenements.push(evenement);
  }
  return [...jours.values()];
}

export function grouperEvenementsMaison(evenements, filtre, maintenant = Date.now()) {
  return grouperDates(trierEvenements(evenements, filtre), maintenant);
}

const QUALITES = { mesure: 'Mesuré', estime: 'Heure estimée', absent: 'Relevé absent' };
const TAILLE_PAGE = 5;

export function rendreActiviteMaison(zone, evenements, filtre, { vide, page } = {}) {
  const dates = trierEvenements(evenements, filtre);
  const pages = Math.ceil(dates.length / TAILLE_PAGE);
  const index = Math.max(0, Math.min(page ?? 0, pages - 1));
  const lignes = page === undefined ? dates : dates.slice(index * TAILLE_PAGE, (index + 1) * TAILLE_PAGE);
  const groupes = grouperDates(lignes, Date.now());
  zone.replaceChildren(...groupes.map(({ titre, evenements }) =>
    el('section', { classe: 'maison-activite-jour' },
      el('h2', { texte: titre }),
      el('ul', { classe: 'maison-activite-liste' }, evenements.map(({ categorie, texte, quand, date, qualite }) => {
        const [classe, d] = pictos[categorie] ?? pictos.appareils;
        return el('li', { classe: 'maison-activite-ligne' },
          el('span', { classe: 'maison-activite-picto ' + classe }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d }))),
          el('span', {}, el('span', { texte }), Object.hasOwn(QUALITES, qualite)
            ? [el('br'), el('small', { classe: 'maison-feuille-secondaire', texte: QUALITES[qualite] })] : null),
          el('time', { datetime: quand, texte: heureParis.format(date) }));
      })))));
  if (!groupes.length) zone.append(el('p', { classe: 'maison-vide', role: 'status',
    texte: vide ?? (filtre === 'tout' ? 'Aucune activité récente.' : 'Aucun événement dans cette catégorie.') }));
  return { page: index, pages };
}

export function ouvrirHistoriqueMaison(feuilles, { id, nom, source, fin, autorise, surFermeture }) {
  if (!autorise() || feuilles.querySelector('dialog[open]')) return;
  const titre = el('h1', { id: 'maison-historique-titre', texte: 'Cet appareil' });
  const fermer = el('button', { type: 'submit', classe: 'maison-action', autofocus: true, texte: 'Fermer' });
  const frise = el('div', { classe: 'maison-activite-journal' }, el('p', { classe: 'maison-vide', texte: 'Chargement de l’historique…' }));
  const etat = el('p', { classe: 'maison-feuille-note', role: 'status' });
  const contenu = el('div', { classe: 'maison-feuille-corps', 'aria-busy': 'true' },
    el('p', { classe: 'maison-feuille-ligne', texte: nom }), etat, frise);
  const feuille = el('dialog', { classe: 'maison-feuille maison-historique', 'aria-labelledby': titre.id },
    el('header', { classe: 'maison-feuille-entete' }, titre, el('form', { method: 'dialog' }, fermer)), contenu);
  const chemin = '/admin/api/prive/maison/activite?appareil=' + encodeURIComponent(id);
  let signature, charge = false;
  function fermerFeuille() { if (feuille.open) feuille.close(); }

  source.focus({ preventScroll: true });
  ouvrirFeuilleMaison(feuilles, feuille);
  const arreter = surveillerSource(feuille, chemin, async (lire) => {
    try {
      const { evenements } = await lire();
      if (!feuille.open || !autorise()) return;
      const nouvelle = JSON.stringify([jourActiviteMaison(), evenements]);
      if (nouvelle !== signature) {
        rendreActiviteMaison(frise, evenements, 'tout', { vide: 'Aucun événement enregistré pour cet appareil.' });
        signature = nouvelle;
      }
      charge = true;
      etat.textContent = '';
    } catch {
      if (feuille.open && autorise()) {
        if (!charge) frise.replaceChildren();
        etat.textContent = charge ? 'Actualisation impossible. Le dernier historique reste affiché.' : 'Historique indisponible.';
      }
    } finally { contenu.setAttribute('aria-busy', 'false'); }
  }, { gererCycle: false });
  fin.addEventListener('abort', fermerFeuille, { once: true });
  feuille.addEventListener('close', () => {
    arreter();
    fin.removeEventListener('abort', fermerFeuille);
    feuille.remove();
    surFermeture();
    if (source.isConnected && autorise()) source.focus({ preventScroll: true });
  }, { once: true });
}
