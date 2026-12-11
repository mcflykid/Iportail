import { actionsModule, el, svg, formatDate, formaterHeure, jourCivil, consommationParHeure, messageCourbeAbsente } from '/app/socle.js';
import { bilanCompteur, ecartPeriode, periodeCompteur } from './maison-bilan-electricite.js';
import { bilanEnergie, formatDuree, joursEnergie, PERIODES_ENERGIE } from '/app/maison-energie.js';
import { bilansTempo, comparaisonAnnuelle, courbesTempo, moisElectricite } from '/app/electricite-modele.js';

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const pourcentages = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });
const prixUnitaire = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 4 });
const nombresCourts = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const dates = formatDate('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const dateAvecJour = formatDate('fr-FR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });

function graphique(jours, cle, titre, formater) {
  const section = el('section', { classe: 'maison-mesure' }, el('h2', { texte: titre }));
  section.append(barresLinky(jours.map((j) => ({ nom: depuisIso(j.date), valeur: j[cle],
    detail: cle === 'wh' && j[cle] !== null ? (j.estimee ? 'Estimation incluse' : 'Mesurée') : '' })),
  { formater, graduation: cle === 'wh' ? graduationKwh : formater, legende: cle === 'wh' ? 'Énergie par jour' : 'Temps de fonctionnement par jour', cle }));
  return section;
}

const dateMois = formatDate('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const moisCourt = formatDate('fr-FR', { month: 'short', timeZone: 'UTC' });
const formateurKwh = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });
const formateurGraduationKwh = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });
const kwh = (wh) => formateurKwh.format((wh ?? 0) / 1000) + ' kWh';
const graduationKwh = (wh) => formateurGraduationKwh.format(wh / 1000) + ' kWh';
const eur = (n) => euros.format(n);

// « AAAA-MM » vers « novembre 2026 » ; le 15 à midi UTC évite tout glissement de mois selon le fuseau.
const libelleMois = (mois) => dateMois.format(new Date(mois + '-15T12:00:00Z'));

// Trois lignes horizontales (haut, milieu, bas) communes aux graphiques Linky en viewBox 0 0 100 42.
const grilleGraphique = () => [2, 21, 40].map((y) => svg('path', { d: `M0 ${y}H100`, class: 'energie-grille' }));

function plafondGraphique(maximum, repli) {
  if (!maximum) return repli;
  const demi = maximum / 2;
  const ordre = 10 ** Math.floor(Math.log10(demi));
  const pas = [1, 2, 2.5, 5, 10].find((candidat) => candidat >= demi / ordre);
  return 2 * pas * ordre;
}

function echelleGraphique(valeurs) {
  return el('div', { classe: 'energie-echelle', 'aria-hidden': 'true' }, ...valeurs.map((valeur) => el('span', { texte: valeur })));
}

function vueComparaisonAnnuelle(jours, semestre, modifier) {
  const titre = el('h2', { id: 'maison-annees-titre', texte: 'Comparaison annuelle Linky' });
  const section = el('section', { classe: 'electricite-contrat', 'aria-labelledby': titre.id }, titre);
  const comparaison = comparaisonAnnuelle(jours);
  if (!comparaison) {
    section.append(el('p', { texte: 'Aucun relevé mensuel disponible.' }));
    return section;
  }
  const { annee, mois } = comparaison;
  const max = Math.max(1, ...mois.flatMap(({ precedent, courant }) => [precedent ?? 0, courant ?? 0]));
  const cellule = (valeur, classe) => el('td', { classe },
    el('span', { texte: valeur === null ? '—' : nombres.format(valeur / 1000) }),
    valeur > 0 ? svg('svg', { viewBox: '0 0 100 5', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
      svg('rect', { width: 100 * valeur / max, height: 5, rx: 2 })) : null);
  const corps = mois.slice(semestre * 6, semestre * 6 + 6).map(({ numero, precedent, courant, ecart, joursCommuns }) => {
    const libelle = moisCourt.format(new Date(Date.UTC(annee, numero - 1, 15)));
    const sens = ecart > 0 ? 'hausse' : ecart < 0 ? 'baisse' : 'stable';
    return el('tr', {},
      el('th', { scope: 'row', texte: libelle }),
      cellule(precedent, 'precedent'), cellule(courant, 'courant'),
      el('td', { classe: sens, texte: ecart === null ? '—' : (ecart > 0 ? '+' : '') + nombres.format(ecart / 1000) }),
      el('td', { texte: joursCommuns || '—' }));
  });
  const tableau = el('table', { classe: 'electricite-comparaison' },
    el('thead', {}, el('tr', {}, ...['Mois', annee - 1, annee, 'Écart', 'Jours'].map((texte) => el('th', { scope: 'col', texte })))),
    el('tbody', {}, ...corps));
  section.append(el('div', { classe: 'energie-commandes' },
    el('label', {}, 'Période', el('select', { 'data-energie-champ': 'semestre', onchange: (e) => modifier('semestre', Number(e.target.value)) },
      el('option', { value: '0', selected: semestre === 0, texte: 'Janvier à juin' }),
      el('option', { value: '1', selected: semestre === 1, texte: 'Juillet à décembre' }))),
    el('small', { texte: 'kWh sur les jours communs' })),
    el('div', { classe: 'electricite-table-defilement electricite-comparaison-zone', tabindex: '0', role: 'region', 'aria-labelledby': titre.id }, tableau));
  return section;
}

// Vues rangées sous « Avancé » ; l’écran principal (`bilan`) n’a pas d’onglet.
const VUES = [['conso', 'Relevés'], ['puissance', 'Puissance'], ['facture', 'Coûts'], ['appareils', 'Appareils']];
const PERIODES_LINKY = [['jour', 'Jour'], ['semaine', 'Semaine'], ['mois', 'Mois'], ['annuel', 'Année']];
const DETAILS_LINKY = [['annee', 'Saisons Tempo'], ['comparaison', 'Comparer deux années'], ['hchp', 'Heures creuses et pleines']];
const PARIS = 'Europe/Paris';
const dateMaj = formatDate('fr-FR', { timeZone: PARIS, day: 'numeric', month: 'long', year: 'numeric' });
// Le jour est toujours nommé (« lundi 17 novembre ») : un nombre seul ne dit pas de quel jour on parle.
const JOURS = formatDate('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const depuisIso = (jour) => JOURS.format(new Date(jour + 'T12:00:00Z'));
const valeurKwh = (wh) => Number.isFinite(wh) ? kwh(wh) : '—';
const valeurEur = (montant) => Number.isFinite(montant) ? eur(montant) : '—';
const watts = (w) => Number.isFinite(w) ? nombres.format(w) + ' W' : '—';
const vide = (texte) => el('p', { classe: 'energie-note', role: 'status', texte });
const paire = (label, valeur, precision) => el('div', {}, el('dt', { texte: label }), el('dd', { texte: valeur },
  precision ? el('small', { texte: precision }) : null));

function lignesDeDonnees(titre, lignes) {
  const liste = el('dl', { classe: 'energie-lignes' }, ...lignes.map(([label, valeur]) => paire(label, valeur)));
  return titre ? el('section', { classe: 'energie-section' }, el('h2', { texte: titre }), liste) : liste;
}

const joursReleves = (n) => n === 1 ? '1 jour relevé' : n + ' jours relevés';
const plage = (points) => points.length === 1 ? points[0].nom : points[0].nom + ' au ' + points.at(-1).nom;
const textePoint = ({ nom, valeur, detail, absence = 'Aucun relevé' }, formater) =>
  [nom, Number.isFinite(valeur) ? formater(valeur) : absence, detail].filter(Boolean).join(' · ');
const legende = (...items) => el('ul', { classe: 'energie-legende energie-cle' }, ...items.map(([classe, texte]) =>
  el('li', {}, el('span', { classe: 'energie-cle-' + classe, 'aria-hidden': 'true' }), texte)));

function valeursGraphique(serie, formater) {
  return el('details', { classe: 'energie-valeurs' }, el('summary', { texte: 'Toutes les valeurs' }),
    el('ul', {}, ...serie.map((p) => el('li', { texte: textePoint(p, formater) }))));
}

// Le détail occupe une ligne dans la carte : même emplacement au toucher et au clavier, y compris aux bords.
function explorerGraphique(trace, serie, afficher, { cle, nom = 'Relevé', initial = serie.length - 1, position } = {}) {
  const aide = 'Sélectionnez un relevé pour afficher sa valeur.';
  const lecture = el('output', { 'aria-live': 'polite' });
  const repere = trace.querySelector('.energie-repere-puissance');
  const choix = el('select', { 'data-energie-champ': 'releve-' + cle, 'aria-label': nom },
    ...serie.map((p, i) => el('option', { value: String(i), texte: p.nom, selected: i === initial })));
  const lire = (i) => {
    choix.value = String(i);
    repere.removeAttribute('visibility');
    lecture.textContent = afficher(serie[i], i);
  };
  choix.addEventListener('change', () => lire(Number(choix.value)));
  trace.addEventListener('click', (e) => {
    const rect = trace.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const indice = position ? position(x) : Math.min(serie.length - 1, Math.floor(x * serie.length));
    if (indice < 0) {
      repere.setAttribute('visibility', 'hidden');
      lecture.textContent = 'Aucun relevé à cet endroit.';
      return;
    }
    lire(indice);
  });
  const commandes = el('div', { classe: 'energie-commandes energie-releve' },
    el('label', {}, nom, choix), lecture);
  const echap = (e) => {
    if (e.key !== 'Escape' || lecture.textContent === aide) return;
    e.preventDefault();
    e.stopPropagation();
    repere.setAttribute('visibility', 'hidden');
    lecture.textContent = aide;
  };
  commandes.addEventListener('keydown', echap);
  choix.addEventListener('focus', () => lire(Number(choix.value)));
  lire(initial);
  return commandes;
}

function axeDates(serie, tous = false) {
  const indices = tous ? [...serie.keys()]
    : [...new Set([0, ...(serie.length > 3 ? [Math.floor((serie.length - 1) / 2)] : []), serie.length - 1])];
  return el('figcaption', { classe: 'energie-axe' }, ...indices.map((i) =>
    el('span', { texte: serie[i].court ?? serie[i].nom })));
}

function barresLinky(serie, { formater = kwh, graduation = graduationKwh, legende: libelle, cle = 'consommation', uniteMoyenne = 'par relevé', axeComplet = false, horaire = false }) {
  const mesures = serie.filter((x) => Number.isFinite(x.valeur));
  if (!mesures.length) return vide('Aucun relevé pour cette période.');
  const maximum = Math.max(0, ...mesures.map((x) => x.valeur));
  const max = plafondGraphique(maximum, formater === kwh ? 100 : 10);
  const pas = 100 / serie.length;
  const largeur = Math.min(pas * .7, 10);   // un relevé unique ne remplit pas tout le graphique
  const total = mesures.reduce((somme, point) => somme + point.valeur, 0);
  const moyenne = total / mesures.length;
  const repere = svg('line', { class: 'energie-trace energie-repere-puissance', y1: 2, y2: 40 });
  const yMoyen = 40 - moyenne / max * 38;
  const trace = svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    ...grilleGraphique(),
    ...serie.flatMap((point, i) => {
      const { valeur } = point;
      if (!Number.isFinite(valeur)) return horaire ? [] : [svg('line', { class: 'energie-barre-absente',
        x1: (i + .34) * pas, x2: (i + .66) * pas, y1: 39, y2: 39 })];
      const hauteur = valeur > 0 ? 38 * valeur / max : .45;
      return [svg('rect', { x: (i + .5) * pas - largeur / 2, y: 40 - hauteur, width: largeur, height: hauteur,
        class: point.classe ?? (i === serie.length - 1 ? 'dernier' : '') }, svg('title', { texte: textePoint(point, formater) }))];
    }),
    horaire ? null : svg('line', { class: 'energie-moyenne', x1: 0, x2: 100, y1: yMoyen, y2: yMoyen }), repere);
  const interaction = explorerGraphique(trace, serie, (p, i) => {
    const x = (i + .5) * pas;
    repere.setAttribute('x1', x);
    repere.setAttribute('x2', x);
    return textePoint(p, formater);
  }, { cle, nom: horaire ? 'Heure' : 'Relevé', initial: horaire ? serie.indexOf(mesures.at(-1)) : serie.length - 1 });
  const graphique = el('div', { classe: 'energie-graphique' }, echelleGraphique([max, max / 2, 0].map(graduation)), trace);
  if (horaire) return el('figure', { classe: 'energie-figure' }, graphique,
    el('figcaption', { classe: 'energie-axe energie-axe-horaire' }, ...[0, 6, 12, 18, 23].map((h) => el('span', { texte: h + ' h' }))),
    interaction);
  const trous = serie.length - mesures.length;
  return el('figure', { classe: 'energie-figure' }, graphique,
    axeDates(serie, axeComplet),
    legende(['mesure', libelle], ['moyenne', 'Moyenne'], ...(trous ? [['absent', 'Sans relevé']] : [])),
    el('p', { classe: 'energie-resume', texte: `Total ${formater(total)} · moyenne ${formater(moyenne)} ${uniteMoyenne} · ${mesures.length} relevé${mesures.length > 1 ? 's' : ''}${trous ? ` sur ${serie.length}` : ''}` }),
    interaction, valeursGraphique(serie, formater));
}

function joursPourGraphique(d, date, periode) {
  return periodeCompteur(d.jours, date, periode).map(({ date: jour, wh: valeur, nombre }) => ({
    nom: periode === 'annuel' ? libelleMois(jour) : depuisIso(jour),
    court: periode === 'annuel' ? moisCourt.format(new Date(jour + '-15T12:00:00Z'))
      : (periode === 'semaine' ? jourSemaine : dateAvecJour).format(new Date(jour)),
    valeur, detail: periode === 'annuel' && nombre ? joursReleves(nombre) : '',
  }));
}

const jourSemaine = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' });
const PERIODES_BILAN = [['jour', 'Jour'], ['semaine', 'Semaine', '7 derniers jours'], ['mois', 'Mois', '30 derniers jours'], ['annuel', 'Année', '12 derniers mois']];
const kwhCourt = (wh) => Number.isFinite(wh) ? nombresCourts.format(wh / 1000) + ' kWh' : '—';
const signe = (n) => (n > 0 ? '+' : '') + pourcentages.format(n);

function courbeConsommation(d, date, periode) {
  const brute = periodeCompteur(d.jours, date, periode);
  const serie = joursPourGraphique(d, date, periode);
  const mesures = serie.filter((p) => Number.isFinite(p.valeur));
  const titre = PERIODES_BILAN.find(([id]) => id === periode)[2];
  const section = el('section', { classe: 'energie-section energie-courbe' }, el('h2', { texte: titre }));
  if (!mesures.length) {
    section.append(vide('Aucun relevé pour cette période.'));
    return section;
  }
  const ecart = ecartPeriode(d.jours, brute, periode);
  const max = plafondGraphique(Math.max(0, ...mesures.map((p) => p.valeur)), 100);
  const pas = serie.length > 1 ? 100 / (serie.length - 1) : 0;
  const y = (valeur) => 40 - valeur / max * 38;
  // Un relevé absent interrompt la courbe : aucune valeur n’est inventée.
  const troncons = [[]];
  for (const [i, { valeur }] of serie.entries()) {
    if (Number.isFinite(valeur)) troncons.at(-1).push([(i * pas).toFixed(2), y(valeur).toFixed(2)]);
    else if (troncons.at(-1).length) troncons.push([]);
  }
  const ligne = (t) => 'M' + t.map((p) => p.join(' ')).join('L') + (t.length === 1 ? 'h.01' : '');
  const repere = svg('line', { class: 'energie-trace energie-repere-puissance', y1: 2, y2: 40 });
  const trace = svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    ...grilleGraphique(),
    ...troncons.filter((t) => t.length).flatMap((t) => [
      svg('path', { class: 'energie-aire', d: `${ligne(t)}L${t.at(-1)[0]} 40L${t[0][0]} 40Z` }),
      svg('path', { class: 'energie-trace energie-trace-puissance', d: ligne(t) })]),
    repere);
  const lecture = explorerGraphique(trace, serie, (p, i) => {
    repere.setAttribute('x1', i * pas);
    repere.setAttribute('x2', i * pas);
    return textePoint(p, kwhCourt);
  }, { cle: 'bilan', position: (x) => Math.round(x * (serie.length - 1)) });
  section.append(
    el('p', { classe: 'energie-total', texte: kwhCourt(mesures.reduce((somme, p) => somme + p.valeur, 0)) }),
    el('p', { classe: 'energie-note', texte: [plage(serie), ecart === null ? '' : `${signe(ecart)} par rapport à la période précédente`]
      .filter(Boolean).join(' · ') }),
    el('figure', { classe: 'energie-figure' },
      el('div', { classe: 'energie-graphique' }, echelleGraphique([max, max / 2, 0].map(graduationKwh)), trace),
      axeDates(serie, periode === 'semaine'), lecture));
  return section;
}

function consommationDuJour(d, tarifSimple) {
  const section = el('section', { classe: 'energie-section energie-courbe' });
  const courbe = d.courbe;
  const jour = courbe && consommationParHeure(courbe.points, courbe.intervalleMinutes,
    { date: courbe.date, creuses: d.contrat?.creuses, tarifs: d.tarifs, tarifSimple });
  if (!jour?.heures.some((h) => h.wh !== null)) {
    section.append(el('h2', { texte: 'Consommation du jour' }), vide(messageCourbeAbsente(d.courbeEtat)));
    return section;
  }
  const serie = jour.heures.map(({ heure, wh, cout, complete, attendus }) => ({
    nom: `${heure} h–${heure + 1} h`, valeur: wh,
    absence: attendus ? 'Aucun relevé' : 'Heure inexistante (heure d’été)',
    classe: complete ? '' : 'energie-barre-partielle',
    detail: [cout === null ? '' : '≈ ' + eur(cout), wh !== null && !complete ? 'Relevé partiel' : '',
      heure === 2 && jour.duree === 25 ? 'Heure doublée' : ''].filter(Boolean).join(' · '),
  }));
  section.append(el('h2', { texte: dateMaj.format(new Date(courbe.date + 'T12:00:00Z')) }),
    el('p', { classe: 'energie-total', texte: kwh(jour.totalWh) }));
  const note = [jour.jourComplet ? '' : 'Journée partielle · total mesuré',
    jour.heures.some((h) => h.cout !== null) ? 'Coût estimé hors abonnement' : ''].filter(Boolean).join(' · ');
  if (note) section.append(el('p', { classe: 'energie-note', texte: note }));
  section.append(barresLinky(serie, { cle: 'jour', horaire: true }));
  return section;
}

function bilanLinky(d, enedis, date, tarif, etat, modifier, ouvrirTarif) {
  const periode = PERIODES_BILAN.some(([id]) => id === etat.periodeBilan) ? etat.periodeBilan : 'semaine';
  const courbe = [
    selecteurPeriode('Période de la courbe', PERIODES_BILAN, periode, 'data-periode-bilan', (id) => modifier('periodeBilan', id)),
    periode === 'jour' ? consommationDuJour(enedis, tarif) : courbeConsommation(d, date, periode),
  ];
  if (!d.jours?.length) return courbe;
  const b = bilanCompteur(d.jours, date);
  const mois = date.slice(0, 7);
  const derniereDate = (d.jours ?? []).at(-1)?.date;
  const coutLinky = derniereDate?.startsWith(mois) ? d.cout?.mois?.euros : null;
  const coutSimple = Number.isFinite(tarif) && b.mois.wh !== null ? b.mois.wh / 1000 * tarif : null;
  const cout = Number.isFinite(coutLinky) ? coutLinky : coutSimple;
  const chiffre = (titre, valeur, precision, action) => el('div', { classe: 'energie-section energie-chiffre' },
    el('h2', { texte: titre }), el('p', { classe: 'energie-valeur', texte: valeur }), el('p', { classe: 'energie-note', texte: precision }), action);
  return [
    ...courbe,
    el('div', { classe: 'energie-chiffres' },
      chiffre('Hier', kwhCourt(b.hier), b.hier === null ? 'Relevé indisponible'
        : b.avantHier === null ? '' : `${kwhCourt(Math.abs(b.hier - b.avantHier))} de ${b.hier > b.avantHier ? 'plus' : 'moins'} que la veille`),
      chiffre(libelleMois(mois), kwhCourt(b.mois.wh), [joursReleves(b.mois.nombre),
        b.mois.variation === null ? '' : `${signe(b.mois.variation)} sur un mois`].filter(Boolean).join(' · ')),
      chiffre('Coût estimé du mois', valeurEur(cout), Number.isFinite(coutLinky) ? 'Selon les tarifs configurés'
        : Number.isFinite(coutSimple) ? 'Hors abonnement' : 'Tarif ou relevés manquants',
      !Number.isFinite(tarif) && !d.tarifs && !Number.isFinite(coutLinky) && ouvrirTarif
        ? el('button', { type: 'button', classe: 'energie-action', 'data-energie-champ': 'tarif', texte: 'Renseigner mon tarif', onclick: ouvrirTarif }) : null)),
  ];
}

function traitsLinky(points, maximum, position) {
  let chemin = '';
  let precedent = null;
  for (const point of points) {
    const [x, rupture] = position(point, precedent);
    const y = 39 - point.valeur / maximum * 37;
    chemin += (precedent && !rupture ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2);
    precedent = point;
  }
  return chemin;
}

function courbeTempo(jours, saison, modifier) {
  const annees = courbesTempo(jours);
  if (!annees.length) return vide('Aucune année Tempo disponible.');
  const styles = ['', '5 3', '2 3', '7 3 2 3', '10 4'];
  const couleurs = ['var(--energie-accent)', 'var(--energie-creuses)', 'var(--ios-texte)', 'var(--ios-secondaire)'];
  const active = annees.find((a) => a.annee === saison) ?? annees.at(-1);
  const annee = Number(active.annee.slice(0, 4));
  const maximum = Math.max(0, ...annees.flatMap((a) => a.points.map((p) => p.wh)));
  const max = plafondGraphique(maximum, 100);
  const graduations = [max, max / 2, 0];
  const bilans = bilansTempo(annees).toReversed().map(({ annee, wh, debut, fin, variation, joursCommuns }) => {
    const periode = `${dates.format(new Date(debut))} – ${dates.format(new Date(fin))}`;
    const comparaison = variation === null ? '' : ` · ${variation > 0 ? '+' : ''}${pourcentages.format(variation)} sur ${joursCommuns} j commun${joursCommuns > 1 ? 's' : ''}`;
    return paire(annee, kwh(wh), periode + comparaison);
  });
  const points = active.points.map(({ jour, wh: valeur }) => ({
    nom: depuisIso(new Date(Date.UTC(annee, 8, 1 + jour)).toISOString().slice(0, 10)), valeur, jour,
  }));
  const moyenne = points.reduce((somme, p) => somme + p.valeur, 0) / points.length;
  const y = 39 - moyenne / max * 37;
  const repere = svg('line', { class: 'energie-trace energie-repere-puissance', y1: 2, y2: 40 });
  const trace = svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    ...grilleGraphique(),
    ...annees.map(({ points }, i) => svg('path', { class: 'energie-trace', stroke: couleurs[i % couleurs.length],
      'stroke-dasharray': styles[i % styles.length],
      d: traitsLinky(points.map(({ jour, wh }) => ({ jour, valeur: wh })), max,
        (p, avant) => [p.jour / 365 * 100, avant && p.jour !== avant.jour + 1]) })),
    svg('line', { class: 'energie-moyenne', x1: 0, x2: 100, y1: y, y2: y }), repere);
  const lecture = explorerGraphique(trace, points, (p) => {
    const x = p.jour / 365 * 100;
    repere.setAttribute('x1', x);
    repere.setAttribute('x2', x);
    return textePoint(p, kwh);
  }, { cle: 'tempo', position: (x) => indiceProche(points, x * 365, 'jour') });
  return el('section', { classe: 'energie-section' }, el('h2', { texte: 'Consommation par saison Tempo' }),
    el('dl', { classe: 'energie-indicateurs energie-saisons' }, ...bilans),
    el('figure', { classe: 'energie-figure' },
      el('div', { classe: 'energie-graphique' }, echelleGraphique(graduations.map(graduationKwh)), trace),
      el('figcaption', { classe: 'energie-axe' }, el('span', { texte: 'Septembre' }), el('span', { texte: 'kWh/jour' }), el('span', { texte: 'Août' })),
      el('div', { classe: 'energie-legendes-tempo' },
        el('ul', { classe: 'energie-legende energie-cle' }, ...annees.map(({ annee }, i) => el('li', {},
          svg('svg', { viewBox: '0 0 16 8', 'aria-hidden': 'true' },
            svg('path', { class: 'energie-trace', d: 'M1 4H15', stroke: couleurs[i % couleurs.length],
              'stroke-dasharray': styles[i % styles.length] })), annee))),
        legende(['moyenne', `Moyenne ${active.annee} · ${kwh(moyenne)} par jour relevé`])),
      el('div', { classe: 'energie-commandes-tempo' },
        el('label', { classe: 'energie-choix-mois' }, 'Saison à explorer',
          el('select', { 'data-energie-champ': 'saison', onchange: (e) => modifier('saison', e.target.value) },
            ...annees.toReversed().map(({ annee }) => el('option', { value: annee, selected: annee === active.annee, texte: annee })))),
        lecture), valeursGraphique(points, kwh)));
}

function indiceProche(points, cible, cle) {
  return points.reduce((indice, point, i) =>
    Math.abs(point[cle] - cible) < Math.abs(points[indice][cle] - cible) ? i : indice, 0);
}

function repartitionMensuelle(d) {
  const mois = moisElectricite(d).slice(-12);
  const mesures = mois.filter((m) => m.joursCreuxConnus > 0);
  const titre = el('h2', { texte: 'Heures creuses et heures pleines' });
  if (!mesures.length) return el('section', { classe: 'energie-section' }, titre,
    vide('La répartition nécessite des relevés de courbe de charge et une plage d’heures creuses.'));
  const hc = mesures.reduce((somme, m) => somme + m.hcWh, 0);
  const hp = mesures.reduce((somme, m) => somme + m.hpWh, 0);
  const jours = mesures.reduce((somme, m) => somme + m.joursCreuxConnus, 0);
  const part = (wh) => hc + hp > 0 ? pourcentages.format(wh / (hc + hp)) : null;
  const max = plafondGraphique(Math.max(0, ...mesures.map((m) => m.hcWh + m.hpWh)), 100);
  const pas = 100 / mois.length;
  const libelle = (m) => libelleMois(m.mois);
  const barres = mois.flatMap((m, i) => {
    if (!m.joursCreuxConnus) return [];
    const creuses = 37 * m.hcWh / max;
    const pleines = 37 * m.hpWh / max;
    const barre = (nom, valeur, y, hauteur, classe) => hauteur > 0 ? svg('rect', {
      x: (i + .17) * pas, y, width: pas * .66, height: hauteur, class: classe,
    }, svg('title', { texte: `${libelle(m)} · ${nom} ${kwh(valeur)}` })) : null;
    if (m.hcWh + m.hpWh === 0) return [barre('HC / HP', 0, 39.65, .35, 'energie-hc')];
    return [barre('HC', m.hcWh, 40 - creuses, creuses, 'energie-hc'),
      barre('HP', m.hpWh, 40 - creuses - pleines, pleines, 'energie-hp')].filter(Boolean);
  });
  const serie = mois.map((m) => ({
    nom: libelle(m), court: moisCourt.format(new Date(m.mois + '-15T12:00:00Z')),
    valeur: m.joursCreuxConnus ? m.hcWh + m.hpWh : null,
    detail: m.joursCreuxConnus ? `Creuses ${kwh(m.hcWh)} · Pleines ${kwh(m.hpWh)} · ${m.joursCreuxConnus} j relevés` : '',
  }));
  const moyenne = (hc + hp) / mesures.length;
  const y = 40 - 37 * moyenne / max;
  const repere = svg('line', { class: 'energie-trace energie-repere-puissance', y1: 2, y2: 40 });
  const trace = svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    ...grilleGraphique(), ...barres, svg('line', { class: 'energie-moyenne', x1: 0, x2: 100, y1: y, y2: y }), repere);
  const lecture = explorerGraphique(trace, serie, (p, i) => {
    repere.setAttribute('x1', (i + .5) * pas);
    repere.setAttribute('x2', (i + .5) * pas);
    return textePoint(p, kwh);
  }, { cle: 'heures', nom: 'Mois' });
  return el('section', { classe: 'energie-section' }, titre,
    el('dl', { classe: 'energie-indicateurs energie-repartition' }, paire('Heures creuses', kwh(hc), part(hc)), paire('Heures pleines', kwh(hp), part(hp))),
    el('figure', { classe: 'energie-figure' },
      el('div', { classe: 'energie-graphique' }, echelleGraphique([max, max / 2, 0].map(graduationKwh)), trace),
      axeDates(serie),
      legende(['creuses', 'Heures creuses · bas'], ['mesure', 'Heures pleines · haut'], ['moyenne', 'Moyenne des mois affichés']),
      el('p', { classe: 'energie-resume', texte: `Répartition sur ${jours} jour${jours > 1 ? 's' : ''} avec les deux mesures disponibles.` }),
      lecture, valeursGraphique(serie, kwh)));
}

function selecteurPeriode(libelle, periodes, periode, attribut, choisir) {
  const indexActif = Math.max(0, periodes.findIndex(([id]) => id === periode));
  return el('div', { classe: 'energie-periodes', role: 'group', 'aria-label': libelle },
    ...periodes.map(([id, nom], i) => el('button', {
      type: 'button', [attribut]: id, 'aria-pressed': String(id === periode),
      tabindex: i === indexActif ? '0' : '-1', texte: nom, onclick: () => choisir(id),
      onkeydown: (e) => {
        const cible = { ArrowRight: (i + 1) % periodes.length,
          ArrowLeft: (i + periodes.length - 1) % periodes.length,
          Home: 0, End: periodes.length - 1 }[e.key];
        if (typeof cible !== 'number') return;
        e.preventDefault();
        choisir(periodes[cible][0]);
      },
    })));
}

function consoLinky(d, date, etat, modifier) {
  const periode = etat.periodeLinky;
  const choix = el('div', { classe: 'energie-commandes energie-filtres' },
    selecteurPeriode('Période des relevés', PERIODES_LINKY, periode, 'data-periode-linky',
      (id) => modifier('periodeLinky', id)),
    el('label', {}, 'Autres analyses', el('select', { 'data-energie-champ': 'analyse',
      onchange: (e) => modifier('analyse', e.target.value || 'semaine') },
    el('option', { value: '', texte: 'Relevés', selected: !DETAILS_LINKY.some(([id]) => id === periode) }),
    ...DETAILS_LINKY.map(([id, nom]) => el('option', { value: id, selected: periode === id, texte: nom })))));
  if (periode === 'comparaison') return [choix, vueComparaisonAnnuelle(d.jours, etat.semestre, modifier)];
  if (periode === 'annee') return [choix, courbeTempo(d.jours, etat.saison, modifier)];
  if (periode === 'hchp') return [choix, repartitionMensuelle(d)];
  const serie = joursPourGraphique(d, date, periode);
  const annuel = periode === 'annuel';
  const titre = annuel ? 'Consommation des douze derniers mois' : {
    jour: 'Consommation sur la journée', semaine: 'Consommation des sept derniers jours', mois: 'Consommation des trente derniers jours',
  }[periode];
  return [choix, el('section', { classe: 'energie-section' }, el('h2', { texte: titre }),
    el('p', { classe: 'energie-note', texte: plage(serie) }),
    barresLinky(serie, { legende: annuel ? 'Consommation par mois' : 'Consommation par jour', axeComplet: periode === 'semaine' }))];
}

function puissanceLinky(d, puissanceActuelle) {
  const courbe = d?.courbe;
  const points = courbe?.points?.filter((p) => Number.isFinite(p.w)) ?? [];
  const actuelle = Number.isFinite(puissanceActuelle) ? paire('Puissance actuelle', watts(puissanceActuelle)) : null;
  if (!points.length) return el('section', { classe: 'energie-section' }, el('h2', { texte: 'Puissance au fil de la journée' }),
    actuelle ? el('dl', { classe: 'energie-indicateurs' }, actuelle) : null, vide('La courbe de charge n’est pas disponible.'));
  // Enedis donne l’heure en fin d’intervalle. Minuit termine la journée précédente.
  const mesures = points.map(({ heure, w, intervalleMinutes }) => {
    const [h, m] = heure.split(':').map(Number);
    return { heure, valeur: w, minute: (h * 60 + m) || 1440, intervalleMinutes };
  }).sort((a, b) => a.minute - b.minute);
  const pic = mesures.reduce((a, b) => b.valeur > a.valeur ? b : a);
  const minimum = Math.min(...mesures.map((p) => p.valeur));
  const maximum = plafondGraphique(pic.valeur, 10);
  const chemin = traitsLinky(mesures, maximum, (p, avant) => {
    const pas = p.intervalleMinutes ?? courbe.intervalleMinutes;
    return [p.minute / 1440 * 100, avant && Number.isFinite(pas) && p.minute - avant.minute > pas];
  });
  const repartition = d.repartition?.[courbe.date];
  const cadence = Number.isFinite(courbe.intervalleMinutes) ? 'Relevés toutes les ' + courbe.intervalleMinutes + ' min' : '';
  const echelle = [maximum, maximum / 2, 0];
  const heureReleve = (p) => p.minute === 1440 ? '24:00' : p.heure;
  const marqueur = svg('line', { class: 'energie-trace energie-repere-puissance', y1: 2, y2: 40 });
  const moyenne = mesures.reduce((somme, p) => somme + p.valeur, 0) / mesures.length;
  const y = 39 - moyenne / maximum * 37;
  const trace = svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    ...grilleGraphique(), svg('path', { class: 'energie-trace energie-trace-puissance', d: chemin }),
    svg('line', { class: 'energie-moyenne', x1: 0, x2: 100, y1: y, y2: y }), marqueur);
  const prefixe = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const serie = mesures.map((p) => {
    const pas = p.intervalleMinutes ?? courbe.intervalleMinutes;
    return { ...p, nom: pas ? `${prefixe(Math.max(0, p.minute - pas))}–${heureReleve(p)}` : heureReleve(p) };
  });
  const choix = explorerGraphique(trace, serie, (p) => {
    const x = (p.minute / 1440 * 100).toFixed(2);
    marqueur.setAttribute('x1', x);
    marqueur.setAttribute('x2', x);
    return textePoint(p, watts);
  }, { cle: 'puissance', initial: mesures.indexOf(pic), position: (x) => {
    // Lorsque la durée est connue, le toucher sélectionne l’intervalle qui contient l’heure.
    const minute = x * 1440;
    const indice = serie.findIndex((p) => {
      const pas = p.intervalleMinutes ?? courbe.intervalleMinutes;
      return pas && minute >= p.minute - pas && minute <= p.minute;
    });
    if (indice >= 0 || serie.every((p) => p.intervalleMinutes ?? courbe.intervalleMinutes)) return indice;
    return indiceProche(serie, minute, 'minute');
  } });
  const figure = el('figure', { classe: 'energie-figure' },
    el('div', { classe: 'energie-graphique' }, echelleGraphique(echelle.map(watts)), trace),
    el('figcaption', { classe: 'energie-axe' }, ...['0 h', '6 h', '12 h', '18 h', '24 h'].map((texte) => el('span', { texte }))),
    legende(['mesure', 'Puissance relevée'], ['moyenne', 'Moyenne · ' + watts(moyenne)]),
    choix, valeursGraphique(serie, watts));
  return el('section', { classe: 'energie-section' },
    el('h2', { texte: 'Puissance au fil de la journée' }),
    el('p', { classe: 'energie-note', texte: [courbe.date ? depuisIso(courbe.date) : '', cadence].filter(Boolean).join(' · ') }),
    el('dl', { classe: 'energie-indicateurs' }, actuelle, paire('Pic de puissance', watts(pic.valeur), heureReleve(pic)), paire('Minimum', watts(minimum))),
    figure,
    repartition ? el('dl', { classe: 'energie-pied' }, paire('Heures creuses', valeurKwh(repartition.hcWh)),
      paire('Heures pleines', valeurKwh(repartition.hpWh))) : null);
}

function factureLinky(d, etat, modifier, tarif, ouvrirTarif) {
  const historique = moisElectricite(d).slice(-36).toReversed();
  const tarifSimple = !d.tarifs && !historique.some((m) => Number.isFinite(m.totalTtc)) && Number.isFinite(tarif);
  const m = historique.find((entree) => entree.mois === etat.moisFacture) ?? historique[0];
  const offre = d.contrat?.offre || d.contrat?.nom || '—';
  const puissance = Number.isFinite(d.puissanceMax?.va) ? nombres.format(d.puissanceMax.va / 1000) + ' kVA' : watts(d.puissanceMax?.w);
  const tarifsSaisis = d.tarifs ? [
    ['Prix en heures creuses', `${prixUnitaire.format(d.tarifs.hc)}/kWh`],
    ['Prix en heures pleines', `${prixUnitaire.format(d.tarifs.hp)}/kWh`],
    ...(Number.isFinite(d.tarifs.abonnement) ? [['Abonnement', `${eur(d.tarifs.abonnement)}/mois`]] : []),
  ] : [];
  const estimation = (m) => Number.isFinite(m.totalTtc) ? m.totalTtc
    : tarifSimple ? m.wh / 1000 * tarif : null;
  const serie = historique.slice(0, 12).toReversed().map((m) => ({ nom: libelleMois(m.mois),
    court: moisCourt.format(new Date(m.mois + '-15T12:00:00Z')), valeur: estimation(m),
    detail: tarifSimple ? 'Hors abonnement' : '' }));
  const choix = m ? el('label', { classe: 'energie-choix-mois' }, 'Mois',
    el('select', { 'data-energie-champ': 'moisFacture', onchange: (e) => modifier('moisFacture', e.target.value) },
      ...historique.map(({ mois }) => el('option', { value: mois, selected: mois === m.mois,
        texte: libelleMois(mois) })))) : null;
  return el('div', { classe: 'energie-facture' },
    lignesDeDonnees('Contrat', [['Offre', offre], ['Heures creuses', d.contrat?.creuses || '—'],
      ['Puissance souscrite', d.contrat?.puissance || '—'], ['Puissance maximale relevée', puissance], ...tarifsSaisis]),
    el('section', { classe: 'energie-section' }, el('h2', { texte: 'Coût estimé par mois' }),
      tarifSimple ? el('p', { classe: 'energie-note', texte: 'Énergie seule, hors abonnement.' }) : null,
      serie.some((p) => Number.isFinite(p.valeur)) ? barresLinky(serie, {
        formater: eur, graduation: eur, legende: 'Coût estimé par mois', cle: 'cout',
      }) : etatSource('Aucun coût disponible.', 'Le prix du kWh figure sur votre contrat ou votre facture.'),
      !Number.isFinite(tarif) && !d.tarifs && ouvrirTarif
        ? el('button', { type: 'button', classe: 'energie-action', 'data-energie-champ': 'tarif', texte: 'Renseigner mon tarif', onclick: ouvrirTarif }) : null),
    el('section', { classe: 'energie-section' },
      el('h2', { texte: 'Détail d’un mois' }), choix,
      m ? lignesDeDonnees('', [['Consommation', valeurKwh(m.wh)], ['Creuses / pleines', valeurKwh(m.hcWh) + ' / ' + valeurKwh(m.hpWh)],
        ['Énergie TTC', valeurEur(m.energieTtc)], ['Abonnement TTC', valeurEur(m.abonnementTtc)], [Number.isFinite(m.totalTtc) ? 'Total TTC estimé' : 'Énergie estimée hors abonnement', valeurEur(estimation(m))]])
        : vide('Aucun mois disponible.'),
      m?.repartitionPartielle ? el('p', { classe: 'energie-note', texte: `Creuses / pleines relevées sur ${m.joursCreuxConnus} jours.` }) : null,
      m?.taxes ? el('details', { classe: 'energie-taxes' }, el('summary', { texte: 'Détail estimé des taxes' }),
        lignesDeDonnees('', [['Accise', valeurEur(m.taxes.accise)], ['TVA', valeurEur(m.taxes.tva)]])) : null));
}

function etatSource(message, aide, reessayer, source) {
  return el('section', { classe: 'energie-section energie-etat' },
    el('p', { role: 'status', texte: message }), aide ? el('p', { classe: 'energie-note', texte: aide }) : null,
    reessayer ? el('button', { type: 'button', classe: 'energie-action', 'data-energie-champ': 'reessayer-' + source,
      texte: 'Réessayer', onclick: reessayer }) : null);
}

function vueAppareils(donnees, periode, choisirPeriode, choix, choisirAppareil, reessayer) {
  if (!donnees) return [vide('Chargement des appareils…')];
  if (donnees.erreur) return [etatSource('Impossible de récupérer les relevés des appareils.', '', reessayer, 'appareils')];
  const appareils = donnees.lampes ?? [];
  if (!appareils.length) return [vide('Aucun relevé de lampe.')];
  const filtres = selecteurPeriode('Période', PERIODES_ENERGIE, periode, 'data-periode', choisirPeriode);
  const options = (appareils.length > 1 || appareils.some((l) => l.prise)) ? el('label', { classe: 'maison-choix-energie' }, 'Appareil',
    el('select', { 'data-energie-champ': 'appareil', onchange: (e) => choisirAppareil(e.target.value) },
      el('option', { value: '', texte: 'Toutes les lampes', selected: !choix }),
      ...appareils.map((l) => el('option', { value: l.id, texte: l.nom, selected: l.id === choix })))) : null;
  const selection = appareils.filter((l) => choix ? l.id === choix : !l.prise);
  const jours = joursEnergie(donnees, periode, selection);
  const bilan = bilanEnergie(jours);
  const energie = graphique(jours, 'wh', 'Consommation des appareils sélectionnés', kwh);
  const repartition = appareils.map((appareil) => {
    const mesure = bilanEnergie(joursEnergie(donnees, periode, [appareil]));
    return paire(appareil.nom, valeurKwh(mesure.wh), mesure.wh === null ? 'Aucun relevé'
      : mesure.estimee ? 'Estimation incluse' : 'Mesurée');
  });
  if (bilan.wh !== null && Number.isFinite(donnees.tarifKwh)) energie.append(el('p', { texte: 'Coût estimé · ' + eur(bilan.wh / 1000 * donnees.tarifKwh) }));
  return [el('div', { classe: 'energie-commandes' }, filtres, options),
    el('section', { classe: 'energie-section' }, el('h2', { texte: 'Consommation par appareil' }),
      el('p', { classe: 'energie-note', texte: 'Les prises peuvent mesurer leur consommation. Pour les lampes sans mesure, l’énergie est estimée à partir de leur fonctionnement.' }),
      el('dl', { classe: 'energie-lignes' }, ...repartition)),
    el('div', { classe: 'maison-mesures' }, graphique(jours, 'minutes', 'Durée de fonctionnement', formatDuree), energie)];
}

export const NAVIGATION_ENERGIE = { vue: 'bilan', periodeBilan: 'semaine', periodeLinky: 'semaine', semestre: 0, moisFacture: '' };

export function vueEnergie(donnees, periode, choisirPeriode, choix, choisirAppareil,
  enedis = null, etat = NAVIGATION_ENERGIE, modifier = () => {}, actions = {}) {
  const avance = etat.vue !== 'bilan';
  const panneau = el('div', { classe: 'energie-panneau electricite-app-vue', 'data-vue': etat.vue,
    ...(avance ? { role: 'tabpanel', 'aria-labelledby': 'energie-' + etat.vue, id: 'energie-panneau', tabindex: '0' } : {}) });
  const maison = donnees?.maison;
  const d = enedis?.jours?.length ? enedis : maison?.jours?.length ? maison : enedis;
  const date = donnees?.aujourdhui ?? (Number.isFinite(Date.parse(enedis?.maj))
    ? jourCivil(new Date(enedis.maj), PARIS) : jourCivil(new Date(), PARIS));
  const maj = Number.isFinite(Date.parse(enedis?.maj)) ? new Date(enedis.maj) : null;
  const source = d === maison && maison?.source === 'historique' ? 'Historique local' : enedis?.demo ? 'Démo · relevés fictifs' : 'Relevés Linky';
  const fraicheur = maj ? `mis à jour le ${dateMaj.format(maj)} à ${formaterHeure(maj, { fuseau: PARIS })}` : '';
  if (etat.vue === 'appareils') {
    panneau.append(...vueAppareils(donnees, periode, choisirPeriode, choix, choisirAppareil, actions.reessayerAppareils));
  } else if (!enedis) panneau.append(vide('Chargement des données Linky…'));
  else {
    if (enedis.alerte || (!enedis.jours?.length && !enedis.courbe?.points?.length)) {
      const message = enedis.alerte === 'consentement'
        ? 'Renouvelez le consentement Enedis dans MyElectricalData.'
        : enedis.alerte ? 'Impossible de récupérer les relevés Enedis.' : 'Aucun relevé Enedis disponible.';
      panneau.append(etatSource(message,
        'Dans Réglages du portail → Conteneurs → Électricité, vérifiez la liaison MyElectricalData et l’autorisation Enedis.',
        actions.reessayerLinky, 'linky'));
    }
    if (etat.vue === 'puissance' && (d || Number.isFinite(maison?.watts))) panneau.append(puissanceLinky(d, maison?.watts));
    if (etat.vue === 'bilan') panneau.append(...bilanLinky(d, enedis, date, donnees?.tarifKwh, etat, modifier, actions.ouvrirTarif));
    if (d?.jours?.length || (d && etat.vue === 'facture')) {
      if (etat.vue === 'bilan' && !enedis.demo && !d.demo && d.jours?.length) panneau.append(actionsModule('energie', () => ({
        jours: d.jours.slice(-7).map(({ date, wh }) => ({ date, wh })) })));
      if (etat.vue === 'conso') panneau.append(...consoLinky(d, date, etat, modifier));
      if (etat.vue === 'facture') panneau.append(factureLinky(d, etat, modifier, donnees?.tarifKwh, actions.ouvrirTarif));
    }
  }
  if (!avance) {
    panneau.append(el('button', { type: 'button', classe: 'energie-avance', 'data-energie-champ': 'avance', onclick: () => modifier('vue', 'conso') },
      el('strong', { texte: 'Avancé' }),
      el('small', { texte: [enedis ? source : 'Chargement', fraicheur, 'puissance, coûts, appareils'].filter(Boolean).join(' · ') })));
    return el('div', { classe: 'maison-energie' }, panneau);
  }
  const retour = el('button', { type: 'button', classe: 'energie-retour', 'data-vue-energie': 'bilan',
    'aria-label': 'Revenir au bilan', title: 'Revenir au bilan', onclick: () => modifier('vue', 'bilan') },
  svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M15 5l-7 7 7 7' })));
  const onglets = el('div', { classe: 'energie-onglets', role: 'tablist', 'aria-label': 'Détails de l’électricité' });
  for (const [i, [id, nom]] of VUES.entries()) {
    const actif = id === etat.vue;
    const b = el('button', { id: 'energie-' + id, type: 'button', role: 'tab', 'data-vue-energie': id,
      'aria-selected': String(actif), 'aria-controls': actif ? 'energie-panneau' : null, tabindex: actif ? '0' : '-1', texte: nom, onclick: () => modifier('vue', id) });
    b.addEventListener('keydown', (e) => {
      const cible = { ArrowRight: (i + 1) % VUES.length, ArrowLeft: (i + VUES.length - 1) % VUES.length,
        Home: 0, End: VUES.length - 1 }[e.key];
      if (cible === undefined) return;
      e.preventDefault();
      modifier('vue', VUES[cible][0]);
    });
    onglets.append(b);
  }
  return el('div', { classe: 'maison-energie' }, el('div', { classe: 'energie-barre' }, retour, onglets), panneau);
}
