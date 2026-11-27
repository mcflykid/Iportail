import { el, svg } from '/app/dom.js';
import { comparaisonMois, moisElectricite } from '/app/electricite-modele.js';

const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const dates = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short' });
export const formatWh = (n) => nombres.format(n) + ' Wh';
export function formatDuree(n) {
  const minutes = Math.round(n);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

export const PERIODES_ENERGIE = [['jour', 'Jour', 1], ['semaine', 'Semaine', 7], ['mois', 'Mois', 30]];
const jourDecale = (date, decalage) => new Date(Date.parse(date + 'T00:00:00Z') + decalage * 86_400_000).toISOString().slice(0, 10);
export function joursEnergie(donnees, periode, appareils) {
  if (!donnees?.aujourdhui) return [];
  const nombre = PERIODES_ENERGIE.find(([p]) => p === periode)?.[2] ?? 1;
  const jours = Array.from({ length: nombre }, (_, i) => ({
    date: jourDecale(donnees.aujourdhui, i - nombre + 1), minutes: null, wh: null, estimee: false,
  }));
  const parDate = new Map(jours.map((j) => [j.date, j]));
  for (const appareil of appareils) for (const mesure of appareil.jours) {
    const jour = parDate.get(mesure.date);
    if (!jour) continue;
    for (const cle of ['minutes', 'wh']) if (Number.isFinite(mesure[cle])) jour[cle] = (jour[cle] ?? 0) + mesure[cle];
    jour.estimee ||= mesure.estimee === true;
  }
  return jours;
}
export function bilanEnergie(jours) {
  const total = (cle) => jours.some((j) => Number.isFinite(j[cle])) ? jours.reduce((s, j) => s + (j[cle] ?? 0), 0) : null;
  return { minutes: total('minutes'), wh: total('wh'), estimee: jours.some((j) => j.estimee) };
}

function graphique(jours, cle, titre, formater) {
  const valeur = bilanEnergie(jours)[cle];
  const section = el('section', { classe: 'maison-mesure' }, el('h2', { texte: titre }));
  if (valeur === null) { section.append(el('p', { texte: 'Aucune donnée sur cette période.' })); return section; }
  section.append(el('strong', { texte: formater(valeur) }));
  const max = Math.max(1, ...jours.map((j) => j[cle] ?? 0));
  const pas = 600 / jours.length;
  const trace = svg('svg', { viewBox: '0 0 600 120', 'aria-hidden': 'true', class: 'maison-barres' },
    svg('path', { d: 'M0 118h600', stroke: 'currentColor', opacity: '.24' }),
    jours.flatMap((j, i) => {
      if (j[cle] === null) return [];
      const h = Math.max(2, j[cle] / max * 110);
      const largeur = Math.min(65, pas * .68);
      return [svg('rect', { x: pas * (i + .5) - largeur / 2, y: 118 - h, width: largeur, height: h, rx: Math.min(4, h / 2) }, [
        svg('title', { texte: `${dates.format(new Date(j.date))} · ${formater(j[cle])}` }),
      ])];
    }));
  const lignes = jours.filter((j) => j[cle] !== null).map((j) => el('li', { texte: `${dates.format(new Date(j.date))} · ${formater(j[cle])}` }));
  section.append(trace, el('div', { classe: 'maison-axe-energie', 'aria-hidden': 'true' },
    el('span', { texte: dates.format(new Date(jours[0].date)) }),
    jours.length > 1 ? el('span', { texte: dates.format(new Date(jours.at(-1).date)) }) : null),
  el('details', {}, el('summary', { texte: 'Valeurs par jour' }), el('ul', {}, ...lignes)));
  return section;
}

export function vueEnergie(donnees, periode, choisirPeriode, choix, choisirAppareil) {
  if (!donnees) return el('p', { classe: 'maison-vide', role: 'status', texte: 'Chargement de l’énergie…' });
  if (donnees.erreur) return el('p', { classe: 'maison-vide', role: 'status', texte: 'Énergie indisponible.' });
  const appareils = donnees.lampes ?? [];
  const filtres = el('div', { classe: 'maison-pastilles', role: 'group', 'aria-label': 'Période' },
    ...PERIODES_ENERGIE.map(([id, nom]) => el('button', { type: 'button', classe: 'maison-pastille',
      'data-periode': id, 'aria-pressed': String(id === periode), texte: nom, onclick: () => choisirPeriode(id) })));
  const options = (appareils.length > 1 || appareils.some((l) => l.prise)) ? el('label', { classe: 'maison-choix-energie' }, 'Appareil',
    el('select', { onchange: (e) => choisirAppareil(e.target.value) },
      el('option', { value: '', texte: 'Toutes les lampes', selected: !choix }),
      ...appareils.map((l) => el('option', { value: l.id, texte: l.nom, selected: l.id === choix })))) : null;
  const selection = appareils.filter((l) => choix ? l.id === choix : !l.prise);
  const jours = joursEnergie(donnees, periode, selection);
  const bilan = bilanEnergie(jours);
  const cout = (wh) => wh !== null && Number.isFinite(donnees.tarifKwh)
    ? el('p', { texte: 'Coût estimé · ' + euros.format(wh / 1000 * donnees.tarifKwh) }) : null;
  const mesures = el('div', { classe: 'maison-mesures' },
    graphique(jours, 'minutes', 'Durée de fonctionnement', formatDuree),
    graphique(jours, 'wh', `Consommation ${bilan.estimee || bilan.wh === null ? 'estimée' : 'mesurée'}`, formatWh));
  mesures.lastElementChild.append(...[cout(bilan.wh)].filter(Boolean));
  const foyer = donnees.maison ? joursEnergie(donnees, periode, [donnees.maison]) : null;
  const carteMaison = foyer ? graphique(foyer, 'wh', donnees.maison.source === 'historique'
    ? 'Maison · Historique local (relevé antérieur)' : donnees.maison.cout ? 'Maison · Consommation Linky' : 'Maison · Consommation mesurée', formatWh) : null;
  if (carteMaison) {
    if (Number.isFinite(donnees.maison.watts)) carteMaison.append(el('p', { texte: `Puissance actuelle · ${nombres.format(donnees.maison.watts)} W` }));
    if (Number.isFinite(donnees.maison.puissanceMax?.va)) carteMaison.append(el('p', { texte: `Puissance apparente maximale · ${nombres.format(donnees.maison.puissanceMax.va / 1000)} kVA` }));
    else if (Number.isFinite(donnees.maison.puissanceMax?.w)) carteMaison.append(el('p', { texte: `Puissance maximale · ${nombres.format(donnees.maison.puissanceMax.w)} W` }));
    const prix = cout(bilanEnergie(foyer).wh);
    if (donnees.maison.cout?.mois) carteMaison.append(el('p', { texte: `${donnees.maison.cout.mois.estimee ? 'Coût estimé' : 'Coût'} · ${euros.format(donnees.maison.cout.mois.euros)}` }));
    else if (prix) carteMaison.append(prix);
    const repartition = donnees.maison.repartition?.[donnees.aujourdhui];
    if (Number.isFinite(repartition?.hcWh) && Number.isFinite(repartition?.hpWh)) {
      carteMaison.append(el('p', { texte: `Heures creuses · ${formatWh(repartition.hcWh)} · heures pleines · ${formatWh(repartition.hpWh)}` }));
    }
    if (donnees.maison.source !== 'historique') {
      const comparaison = comparaisonMois({ jours: donnees.maison.jours, repartition: donnees.maison.repartition, cout: donnees.maison.cout }, donnees.aujourdhui);
      if (comparaison.courant && comparaison.precedent) carteMaison.append(el('p', { texte: `Ce mois contre l’an dernier · ${comparaison.ecartPourcent > 0 ? '+' : ''}${comparaison.ecartPourcent} %` }));
      const historique = moisElectricite({ jours: donnees.maison.jours, repartition: donnees.maison.repartition, cout: donnees.maison.cout });
      if (historique.length) carteMaison.append(el('details', {}, el('summary', { texte: 'Historique mensuel Linky' }), el('ul', {}, ...historique.slice(-12).map((m) => el('li', { texte: `${m.mois} · ${formatWh(m.wh)} · ${m.hcWh === null ? 'HC —' : 'HC ' + formatWh(m.hcWh)} · ${m.hpWh === null ? 'HP —' : 'HP ' + formatWh(m.hpWh)}${m.totalTtc == null ? '' : ' · ' + euros.format(m.totalTtc)}` })))));
    }
  }
  return el('div', { classe: 'maison-energie' }, filtres, options,
    appareils.length ? mesures : el('p', { classe: 'maison-vide', texte: 'Aucun relevé de lampe.' }), carteMaison);
}

export const ATELIER_MAISON = '/admin/app/atelier.html';
export const DEMO_ENERGIE = {
  demo: true, aujourdhui: '2026-11-24', tarifKwh: null,
  lampes: [{ id: 'exemple', nom: 'Lampe de la chambre', jours: [
    { date: '2026-11-22', wh: 18, minutes: 90, estimee: true },
    { date: '2026-11-23', wh: 24.5, minutes: 120, estimee: true },
    { date: '2026-11-24', wh: 6.75, minutes: 45, estimee: true },
  ] }],
  maison: { watts: 120, jours: [{ date: '2026-11-24', wh: 845 }] },
};
