// Variante « Heure par heure » du widget Électricité (#881) : 24 barres de kWh pour le dernier jour relevé.
// Le calcul vit dans enedis-heures-modele.js ; ici, seulement le rendu en nœuds texte et en SVG.
import { el, svg } from './dom.js';
import { comparerAvecVeille, consommationParHeure, heuresCreuses, veilleDeLaCourbe } from './enedis-heures-modele.js';

const unDecimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const deuxDecimales = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const jourCourt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const kWh = (wh) => unDecimal.format(wh / 1000) + ' kWh';
const kWhFin = (wh) => deuxDecimales.format(wh / 1000) + ' kWh';
const plage = (h) => `${h} h – ${h + 1} h`;

// Feuille propre à la variante : chargée avec elle, pour ne pas alourdir style.css.
function chargerFeuille() {
  if (!document.querySelector('link[href="/app/widget-enedis-heures.css"]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/widget-enedis-heures.css' }));
  }
}

// `mesure` (libellé, valeur, détail, classe) vient du widget Électricité, pour garder ses chiffres et sa mise en page.
// Renvoie null sans courbe exploitable : l'appelant affiche alors messageCourbeAbsente.
export function heuresDuJour(donnees, { grand, mesure }) {
  const courbe = donnees?.courbe;
  const jour = consommationParHeure(courbe?.points, courbe?.intervalleMinutes, { date: courbe?.date });
  if (!jour || !jour.heures.some((h) => h.wh !== null)) return null;
  chargerFeuille();
  const creuses = heuresCreuses(donnees?.contrat?.creuses);
  const veille = grand ? veilleDeLaCourbe(donnees) : null;
  const comparaison = comparerAvecVeille(jour, veille);
  const date = /^\d{4}-\d\d-\d\d$/.test(courbe.date) ? jourCourt.format(new Date(courbe.date + 'T12:00:00Z')) : '';
  const max = Math.max(1, ...jour.heures.map((h) => h.wh ?? 0), ...(veille?.heures.map((h) => h.wh ?? 0) ?? []));
  const niveau = max / 1000;
  const x = (h) => 5 + h * 5, y = (wh) => 36 - (32 * wh) / max;
  const nomHeure = (h) => creuses ? (creuses[h.heure] ? 'heure creuse' : 'heure pleine') : '';
  const titre = (h) => h.wh === null ? `${plage(h.heure)} · pas de relevé`
    : `${plage(h.heure)} · ${kWhFin(h.wh)}${h.complete ? '' : ' (relevé partiel)'}${creuses ? ' · ' + nomHeure(h) : ''}`;
  const resume = `Consommation heure par heure${date ? ' du ' + date : ''}, total ${kWh(jour.totalWh)}`
    + (jour.pointe ? `, heure la plus chargée ${plage(jour.pointe.heure)} avec ${kWhFin(jour.pointe.wh)}` : '')
    + (creuses ? ', heures creuses distinguées des heures pleines' : '')
    + (jour.heuresManquantes ? `, ${jour.heuresManquantes} heure${jour.heuresManquantes > 1 ? 's' : ''} sans relevé complet` : '');
  const barres = jour.heures.filter((h) => h.wh !== null).map((h) => svg('rect', {
    x: x(h.heure) + 0.6, y: y(h.wh), width: 3.8, height: Math.max(h.wh > 0 ? 0.8 : 0, 36 - y(h.wh)),
    class: [creuses ? (creuses[h.heure] ? 'creuse' : 'pleine') : '', h.complete ? '' : 'partielle', h.heure === jour.pointe?.heure ? 'pointe' : '']
      .filter(Boolean).join(' '),
  }, svg('title', { texte: titre(h) })));
  // En grand, un trait par heure rappelle la veille derrière chaque barre.
  const reperesVeille = veille ? veille.heures.filter((h) => h.wh !== null).map((h) => svg('path', {
    class: 'veille', d: `M${x(h.heure) + 0.2} ${y(h.wh).toFixed(2)}H${x(h.heure) + 4.8}` }, svg('title', { texte: `Veille · ${plage(h.heure)} · ${kWhFin(h.wh)}` }))) : [];
  const mesures = [
    mesure('Total du jour', kWh(jour.totalWh), jour.jourComplet ? null : `${jour.heuresManquantes} h sans relevé complet`, 'principale'),
    mesure('Heure la plus chargée', jour.pointe ? `${jour.pointe.heure} h` : '—', jour.pointe ? kWhFin(jour.pointe.wh) : 'aucune heure complète'),
    grand && comparaison ? mesure('Par rapport à la veille',
      `${comparaison.ecartPourcent > 0 ? '▲' : comparaison.ecartPourcent < 0 ? '▼' : '='} ${Math.abs(comparaison.ecartPourcent)} %`,
      comparaison.heuresCommunes < 24 ? `sur ${comparaison.heuresCommunes} h comparables` : 'heure par heure') : null,
  ];
  const legende = creuses && grand ? el('p', { classe: 'enedis-heures-legende', 'aria-hidden': 'true' },
    el('span', { classe: 'creuse', texte: 'Heures creuses' }), el('span', { classe: 'pleine', texte: 'Heures pleines' }),
    veille ? el('span', { classe: 'veille', texte: 'Veille' }) : null) : null;
  return el('section', { classe: 'enedis-courbe enedis-heures-jour' },
    el('h4', {}, date ? el('span', { texte: date }) : null, el('small', { texte: 'kWh par heure' })),
    el('div', { classe: 'enedis-courbe-zone' },
      el('div', { classe: 'enedis-echelle', 'aria-hidden': 'true' }, [niveau, niveau / 2, 0].map((v) => el('span', { texte: unDecimal.format(v) + ' kWh' }))),
      svg('svg', { viewBox: '0 0 130 40', preserveAspectRatio: 'none', role: 'img', 'aria-label': resume },
        ...[4, 20, 36].map((ligne) => svg('path', { class: 'grille', d: `M5 ${ligne}H125` })), ...barres, ...reperesVeille),
      el('div', { classe: 'enedis-heures', 'aria-hidden': 'true' }, ['0 h', '6 h', '12 h', '18 h', '24 h'].map((h) => el('span', { texte: h })))),
    legende,
    el('div', { classe: 'enedis-mesures' }, mesures.filter(Boolean)));
}
