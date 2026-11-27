import { el, svg } from '/app/dom.js';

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

export function grouperEvenementsMaison(evenements, filtre, maintenant = Date.now()) {
  const aujourdHui = jourParis.format(maintenant);
  const hier = jourParis.format(Date.parse(aujourdHui + 'T12:00:00Z') - 86_400_000);
  const jours = new Map();
  const dates = evenements.map((e) => ({ ...e, date: Date.parse(e.quand) }))
    .filter((e) => Number.isFinite(e.date) && (filtre === 'tout' || filtre === e.categorie))
    .sort((a, b) => b.date - a.date);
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

export function rendreActiviteMaison(zone, evenements, filtre) {
  const groupes = grouperEvenementsMaison(evenements, filtre);
  zone.replaceChildren(...groupes.map(({ titre, evenements }) =>
    el('section', { classe: 'maison-activite-jour' },
      el('h2', { texte: titre }),
      el('ul', { classe: 'maison-activite-liste' }, evenements.map(({ categorie, texte, quand, date }) => {
        const [classe, d] = pictos[categorie] ?? pictos.appareils;
        return el('li', { classe: 'maison-activite-ligne' },
          el('span', { classe: 'maison-activite-picto ' + classe }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d }))),
          el('span', { texte }), el('time', { datetime: quand, texte: heureParis.format(date) }));
      })))));
  if (!groupes.length) zone.append(el('p', { classe: 'maison-vide', role: 'status',
    texte: filtre === 'tout' ? 'Aucune activité récente.' : 'Aucun événement dans cette catégorie.' }));
}
