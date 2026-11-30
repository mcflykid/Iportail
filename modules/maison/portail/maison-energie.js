import { el, svg } from '/app/dom.js';
import { bilanEnergie, formatDuree, formatWh, joursEnergie, PERIODES_ENERGIE } from '/app/maison-energie.js';
import { bilansTempo, comparaisonAnnuelle, courbesTempo, moisElectricite } from '/app/electricite-modele.js';

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const nombres = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const pourcentages = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 });
const prixUnitaire = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 4 });
const dates = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'short' });

function graphique(jours, cle, titre, formater) {
  const valeur = bilanEnergie(jours)[cle];
  const section = el('section', { classe: 'maison-mesure' }, el('h2', { texte: titre }));
  if (valeur === null) { section.append(el('p', { texte: 'Aucune donnée sur cette période.' })); return section; }
  section.append(el('strong', { texte: formater(valeur) }));
  const max = Math.max(1, ...jours.map((j) => j[cle] ?? 0));
  const pas = 600 / jours.length;
  const trace = el('div', { classe: 'energie-graphique energie-graphique-maison' },
    echelleGraphique([max, max / 2, 0].map(formater)),
    el('div', { classe: 'energie-trace-zone' },
      svg('svg', { viewBox: '0 0 600 120', 'aria-hidden': 'true', class: 'maison-barres' },
        ...[8, 63, 118].map((y) => svg('path', { d: `M0 ${y}h600`, class: 'energie-grille' })),
        jours.flatMap((j, i) => {
          if (j[cle] === null) return [];
          const h = Math.max(2, j[cle] / max * 110);
          const largeur = Math.min(65, pas * .68);
          return [svg('rect', { x: pas * (i + .5) - largeur / 2, y: 118 - h, width: largeur, height: h, rx: Math.min(4, h / 2) }, [
            svg('title', { texte: `${dates.format(new Date(j.date))} · ${formater(j[cle])}` }),
          ])];
        })),
      el('div', { classe: 'maison-axe-energie', 'aria-hidden': 'true' },
        el('span', { texte: dates.format(new Date(jours[0].date)) }),
        jours.length > 1 ? el('span', { texte: dates.format(new Date(jours.at(-1).date)) }) : null)));
  const lignes = jours.filter((j) => j[cle] !== null).map((j) => el('li', { texte: `${dates.format(new Date(j.date))} · ${formater(j[cle])}` }));
  section.append(trace, el('details', {}, el('summary', { texte: 'Valeurs par jour' }), el('ul', {}, ...lignes)));
  return section;
}

const dateMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const moisCourt = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
const formateurKwh = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 });
const formateurGraduationKwh = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });
const kwh = (wh) => formateurKwh.format((wh ?? 0) / 1000) + ' kWh';
const graduationKwh = (wh) => formateurGraduationKwh.format(wh / 1000) + ' kWh';
const eur = (n) => euros.format(n);

// « AAAA-MM » vers « novembre 2026 » ; le 15 à midi UTC évite tout glissement de mois selon le fuseau.
const libelleMois = (mois) => dateMois.format(new Date(mois + '-15T12:00:00Z'));

// Trois lignes horizontales (haut, milieu, bas) communes aux graphiques Linky en viewBox 0 0 100 42.
const grilleGraphique = () => [2, 21, 40].map((y) => svg('path', { d: `M0 ${y}H100`, class: 'energie-grille' }));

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

const VUES = [['bilan', 'Bilan'], ['conso', 'Conso'], ['puissance', 'Puissance'], ['facture', 'Facture'], ['appareils', 'Appareils']];
const PERIODES_LINKY = [['jour', '30 jours'], ['mois', 'Mois'], ['annee', 'Tempo'], ['comparaison', 'Comparer'], ['hchp', 'HC / HP']];
const JOURS = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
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

function barresLinky(serie, description) {
  if (!serie.length) return vide('Aucun relevé pour cette période.');
  const maximum = Math.max(0, ...serie.map((x) => x.wh));
  const max = maximum || 100;
  const pas = 100 / serie.length;
  const total = serie.reduce((somme, point) => somme + point.wh, 0);
  const moyenne = total / serie.length;
  const precedent = serie.at(-2);
  const dernier = serie.at(-1);
  const ecart = precedent ? dernier.wh - precedent.wh : null;
  const echelle = [max, max / 2, 0];
  return el('figure', { classe: 'energie-figure' },
    el('div', { classe: 'energie-graphique' }, echelleGraphique(echelle.map(graduationKwh)),
      svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', role: 'img',
      'aria-label': description + ' · ' + serie.map(({ nom, wh }) => nom + ' ' + kwh(wh)).join(', ') },
      ...grilleGraphique(),
      ...serie.map(({ nom, wh }, i) => {
        const hauteur = wh > 0 ? 39 * wh / max : .35;
        return svg('rect', { x: (i + .15) * pas, y: 40 - hauteur, width: pas * .7, height: hauteur,
          class: i === serie.length - 1 ? 'dernier' : '' }, svg('title', { texte: nom + ' · ' + kwh(wh) }));
      }))),
      el('figcaption', { classe: 'energie-axe' }, el('span', { texte: serie[0].nom }),
        serie.length > 1 ? el('span', { texte: serie.at(-1).nom }) : null),
    el('p', { classe: 'energie-resume', texte: `Total ${kwh(total)} · moyenne ${kwh(moyenne)} par relevé · ${serie.length} relevé${serie.length > 1 ? 's' : ''}${ecart === null ? '' : ` · dernier ${ecart > 0 ? '+' : ''}${kwh(ecart)} par rapport à ${precedent.nom}`}` }));
}

function bilanLinky(d) {
  const recents = (d.jours ?? []).slice(-7);
  if (!recents.length) return vide('Aucun relevé Linky disponible.');
  const dernier = recents.at(-1);
  const mois = moisElectricite(d).at(-1);
  const cout = d.cout?.mois;
  const periode = mois ? libelleMois(mois.mois) : '';
  const couverture = cout?.partiel ? `${cout.joursConnus} jours relevés sur ${cout.joursCalendaires}` : '';
  return el('section', { classe: 'energie-section' },
    el('h2', { texte: d.source === 'historique' ? 'Consommation du foyer' : 'Consommation Linky' }),
    el('dl', { classe: 'energie-indicateurs' },
      paire('Dernier relevé', valeurKwh(dernier.wh), depuisIso(dernier.date)),
      paire('Consommation du mois', valeurKwh(mois?.wh), periode),
      paire(cout?.estimee ? 'Coût mensuel estimé' : 'Coût mensuel', valeurEur(cout?.euros), couverture)),
    barresLinky(recents.map((j) => ({ nom: dates.format(new Date(j.date)), wh: j.wh })), 'Consommation des sept derniers jours'));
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

function courbeTempo(jours) {
  const annees = courbesTempo(jours);
  if (!annees.length) return vide('Aucune année Tempo disponible.');
  const couleurs = ['#4c92e6', '#a773d6', '#dd804f', '#4ba384', '#bc709f', '#8a93a3'];
  const maximum = Math.max(0, ...annees.flatMap((a) => a.points.map((p) => p.wh)));
  const max = maximum || 100;
  const graduations = [max, max / 2, 0];
  const bilans = bilansTempo(annees).toReversed().map(({ annee, wh, debut, fin, variation, joursCommuns }) => {
    const periode = `${dates.format(new Date(debut))} – ${dates.format(new Date(fin))}`;
    const comparaison = variation === null ? '' : ` · ${variation > 0 ? '+' : ''}${pourcentages.format(variation)} sur ${joursCommuns} j commun${joursCommuns > 1 ? 's' : ''}`;
    return paire(annee, kwh(wh), periode + comparaison);
  });
  return el('section', { classe: 'energie-section' }, el('h2', { texte: 'Années Tempo' }),
    el('dl', { classe: 'energie-indicateurs energie-saisons' }, ...bilans),
    el('figure', { classe: 'energie-figure' },
      el('div', { classe: 'energie-graphique' }, echelleGraphique(graduations.map(graduationKwh)),
        svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', role: 'img',
        'aria-label': 'Consommation quotidienne en kWh · ' + annees.map((a) => a.annee).join(', ') },
      ...grilleGraphique(),
      ...annees.map(({ points }, i) => svg('path', { class: 'energie-trace', stroke: couleurs[i % couleurs.length],
        d: traitsLinky(points.map(({ jour, wh }) => ({ jour, valeur: wh })), max,
          (p, avant) => [p.jour / 365 * 100, avant && p.jour !== avant.jour + 1]) }))))),
        el('figcaption', { classe: 'energie-axe' }, el('span', { texte: 'Septembre' }), el('span', { texte: 'kWh/jour' }), el('span', { texte: 'Août' })),
    el('ul', { classe: 'energie-legende' }, ...annees.map(({ annee }, i) => el('li', {},
      svg('svg', { viewBox: '0 0 16 8', 'aria-hidden': 'true' },
        svg('path', { class: 'energie-trace', d: 'M1 4H15', stroke: couleurs[i % couleurs.length] })), annee))));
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
  const max = Math.max(0, ...mesures.map((m) => m.hcWh + m.hpWh)) || 100;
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
  const resume = mesures.map((m) => `${libelle(m)} : HC ${kwh(m.hcWh)}, HP ${kwh(m.hpWh)}, ${m.joursCreuxConnus} j`).join(' ; ');
  return el('section', { classe: 'energie-section' }, titre,
    el('dl', { classe: 'energie-indicateurs energie-repartition' }, paire('Heures creuses', kwh(hc), part(hc)), paire('Heures pleines', kwh(hp), part(hp))),
    el('figure', { classe: 'energie-figure' },
      el('div', { classe: 'energie-graphique' }, echelleGraphique([max, max / 2, 0].map(graduationKwh)),
        svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', role: 'img', 'aria-label': resume },
          ...grilleGraphique(), ...barres)),
      el('figcaption', { classe: 'energie-axe' }, el('span', { texte: libelle(mois[0]) }),
        mois.length > 1 ? el('span', { texte: libelle(mois.at(-1)) }) : null),
      el('p', { classe: 'energie-resume', texte: `Répartition calculée sur ${jours} jour${jours > 1 ? 's' : ''} de mesure.` })));
}

function consoLinky(d, etat, modifier) {
  const periode = etat.periodeLinky;
  const choix = el('div', { classe: 'electricite-periodes', role: 'group', 'aria-label': 'Période Linky' },
    ...PERIODES_LINKY.map(([id, nom]) => el('button', { type: 'button', 'data-periode-linky': id,
      'aria-pressed': String(periode === id), texte: nom, onclick: () => modifier('periodeLinky', id) })));
  if (periode === 'comparaison') return [choix, vueComparaisonAnnuelle(d.jours, etat.semestre, modifier)];
  if (periode === 'annee') return [choix, courbeTempo(d.jours)];
  if (periode === 'hchp') return [choix, repartitionMensuelle(d)];
  const serie = periode === 'jour'
    ? (d.jours ?? []).slice(-30).map((j) => ({ nom: dates.format(new Date(j.date)), wh: j.wh }))
    : moisElectricite(d).slice(-12).map((m) => ({ nom: libelleMois(m.mois), wh: m.wh }));
  const titre = periode === 'jour' ? 'Consommation quotidienne' : 'Consommation mensuelle';
  return [choix, el('section', { classe: 'energie-section' }, el('h2', { texte: titre }),
    barresLinky(serie, titre + ' en kWh'))];
}

function puissanceLinky(d, puissanceActuelle) {
  const courbe = d?.courbe;
  const points = courbe?.points?.filter((p) => Number.isFinite(p.w)) ?? [];
  const actuelle = Number.isFinite(puissanceActuelle) ? paire('Puissance actuelle', watts(puissanceActuelle)) : null;
  if (!points.length) return el('section', { classe: 'energie-section' }, el('h2', { texte: 'Courbe de charge' }),
    actuelle ? el('dl', { classe: 'energie-indicateurs' }, actuelle) : null, vide('La courbe de charge n’est pas disponible.'));
  // Enedis donne l’heure en fin d’intervalle. Minuit termine la journée précédente.
  const mesures = points.map(({ heure, w, intervalleMinutes }) => {
    const [h, m] = heure.split(':').map(Number);
    return { heure, valeur: w, minute: (h * 60 + m) || 1440, intervalleMinutes };
  }).sort((a, b) => a.minute - b.minute);
  const pic = mesures.reduce((a, b) => b.valeur > a.valeur ? b : a);
  const minimum = Math.min(...mesures.map((p) => p.valeur));
  const chemin = traitsLinky(mesures, Math.max(1, pic.valeur), (p, avant) => {
    const pas = p.intervalleMinutes ?? courbe.intervalleMinutes;
    return [p.minute / 1440 * 100, avant && Number.isFinite(pas) && p.minute - avant.minute > pas];
  });
  const repartition = d.repartition?.[courbe.date];
  const cadence = Number.isFinite(courbe.intervalleMinutes) ? 'Relevés toutes les ' + courbe.intervalleMinutes + ' min' : '';
  const maximum = pic.valeur || 10;
  const echelle = [maximum, maximum / 2, 0];
  const heureReleve = (p) => p.minute === 1440 ? '24:00' : p.heure;
  const marqueur = svg('line', { class: 'energie-trace energie-repere-puissance', y1: 2, y2: 40 });
  const valeur = el('output', { 'aria-live': 'polite' });
  const afficherReleve = (p) => {
    const x = (p.minute / 1440 * 100).toFixed(2);
    marqueur.setAttribute('x1', x);
    marqueur.setAttribute('x2', x);
    valeur.textContent = `${watts(p.valeur)} à ${heureReleve(p)}`;
  };
  afficherReleve(pic);
  const choix = el('div', { classe: 'energie-commandes energie-releve' },
    el('label', {}, 'Relevé', el('select', { onchange: (e) => afficherReleve(mesures[Number(e.target.value)]) },
      ...mesures.map((p, i) => el('option', { value: String(i), selected: p === pic, texte: heureReleve(p) })))), valeur);
  const figure = el('figure', { classe: 'energie-figure' },
    el('div', { classe: 'energie-graphique' }, echelleGraphique(echelle.map(watts)),
      svg('svg', { viewBox: '0 0 100 42', preserveAspectRatio: 'none', role: 'img',
        'aria-label': 'Puissance en watts · ' + mesures.map((p) => p.heure + ' ' + p.valeur).join(', ') },
      ...grilleGraphique(),
      svg('path', { class: 'energie-trace energie-trace-puissance', d: chemin }), marqueur)),
    el('figcaption', { classe: 'energie-axe' }, ...['0 h', '6 h', '12 h', '18 h', '24 h'].map((texte) => el('span', { texte }))));
  return el('section', { classe: 'energie-section' },
    el('h2', { texte: 'Courbe de charge' }),
    el('p', { classe: 'energie-note', texte: [courbe.date ? depuisIso(courbe.date) : '', cadence].filter(Boolean).join(' · ') }),
    el('dl', { classe: 'energie-indicateurs' }, actuelle, paire('Pic de puissance', watts(pic.valeur), heureReleve(pic)), paire('Minimum', watts(minimum))),
    choix, figure,
    repartition ? el('dl', { classe: 'energie-pied' }, paire('Heures creuses', valeurKwh(repartition.hcWh)),
      paire('Heures pleines', valeurKwh(repartition.hpWh))) : null);
}

function factureLinky(d, etat, modifier) {
  const historique = moisElectricite(d).slice(-36).toReversed();
  const m = historique.find((entree) => entree.mois === etat.moisFacture) ?? historique[0];
  const offre = d.contrat?.offre || d.contrat?.nom || '—';
  const puissance = Number.isFinite(d.puissanceMax?.va) ? nombres.format(d.puissanceMax.va / 1000) + ' kVA' : watts(d.puissanceMax?.w);
  const tarifsSaisis = d.tarifs ? [
    ['Prix en heures creuses', `${prixUnitaire.format(d.tarifs.hc)}/kWh`],
    ['Prix en heures pleines', `${prixUnitaire.format(d.tarifs.hp)}/kWh`],
    ...(Number.isFinite(d.tarifs.abonnement) ? [['Abonnement', `${eur(d.tarifs.abonnement)}/mois`]] : []),
  ] : [];
  const choix = m ? el('label', { classe: 'energie-choix-mois' }, 'Mois',
    el('select', { 'data-energie-champ': 'moisFacture', onchange: (e) => modifier('moisFacture', e.target.value) },
      ...historique.map(({ mois }) => el('option', { value: mois, selected: mois === m.mois,
        texte: libelleMois(mois) })))) : null;
  return el('div', { classe: 'energie-facture' },
    lignesDeDonnees('Contrat', [['Offre', offre], ['Heures creuses', d.contrat?.creuses || '—'],
      ['Puissance souscrite', d.contrat?.puissance || '—'], ['Puissance maximale relevée', puissance], ...tarifsSaisis]),
    el('section', { classe: 'energie-section' }, el('h2', { texte: 'Historique mensuel' }), choix,
      m ? lignesDeDonnees('', [['Consommation', valeurKwh(m.wh)], ['Creuses / pleines', valeurKwh(m.hcWh) + ' / ' + valeurKwh(m.hpWh)],
        ['Énergie TTC', valeurEur(m.energieTtc)], ['Abonnement TTC', valeurEur(m.abonnementTtc)], [m.coutEstime ? 'Total TTC estimé' : 'Total TTC', valeurEur(m.totalTtc)]])
        : vide('Aucun mois disponible.'),
      m?.repartitionPartielle ? el('p', { classe: 'energie-note', texte: `Creuses / pleines relevées sur ${m.joursCreuxConnus} jours.` }) : null,
      m?.taxes ? el('details', { classe: 'energie-taxes' }, el('summary', { texte: 'Détail estimé des taxes' }),
        lignesDeDonnees('', [['Accise', valeurEur(m.taxes.accise)], ['TVA', valeurEur(m.taxes.tva)]])) : null));
}

function vueAppareils(donnees, periode, choisirPeriode, choix, choisirAppareil) {
  if (!donnees || donnees.erreur) return [vide(donnees ? 'Relevés des lumières indisponibles.' : 'Chargement des appareils…')];
  const appareils = donnees.lampes ?? [];
  if (!appareils.length) return [vide('Aucun relevé de lampe.')];
  const filtres = el('div', { classe: 'maison-pastilles', role: 'group', 'aria-label': 'Période' },
    ...PERIODES_ENERGIE.map(([id, nom]) => el('button', { type: 'button', classe: 'maison-pastille',
      'data-periode': id, 'aria-pressed': String(id === periode), texte: nom, onclick: () => choisirPeriode(id) })));
  const options = (appareils.length > 1 || appareils.some((l) => l.prise)) ? el('label', { classe: 'maison-choix-energie' }, 'Appareil',
    el('select', { 'data-energie-champ': 'appareil', onchange: (e) => choisirAppareil(e.target.value) },
      el('option', { value: '', texte: 'Toutes les lampes', selected: !choix }),
      ...appareils.map((l) => el('option', { value: l.id, texte: l.nom, selected: l.id === choix })))) : null;
  const selection = appareils.filter((l) => choix ? l.id === choix : !l.prise);
  const jours = joursEnergie(donnees, periode, selection);
  const bilan = bilanEnergie(jours);
  const energie = graphique(jours, 'wh', `Consommation ${bilan.estimee || bilan.wh === null ? 'estimée' : 'mesurée'}`, formatWh);
  if (bilan.wh !== null && Number.isFinite(donnees.tarifKwh)) energie.append(el('p', { texte: 'Coût estimé · ' + eur(bilan.wh / 1000 * donnees.tarifKwh) }));
  return [el('div', { classe: 'energie-commandes' }, filtres, options),
    el('div', { classe: 'maison-mesures' }, graphique(jours, 'minutes', 'Durée de fonctionnement', formatDuree), energie)];
}

export const NAVIGATION_ENERGIE = { vue: 'bilan', periodeLinky: 'mois', semestre: 0, moisFacture: '' };

export function vueEnergie(donnees, periode, choisirPeriode, choix, choisirAppareil,
  enedis = null, etat = NAVIGATION_ENERGIE, modifier = () => {}) {
  const onglets = el('div', { classe: 'energie-onglets', role: 'tablist', 'aria-label': 'Vues de l’énergie' });
  for (const [i, [id, nom]] of VUES.entries()) {
    const actif = id === etat.vue;
    const b = el('button', { id: 'energie-' + id, type: 'button', role: 'tab', 'data-vue-energie': id,
      'aria-selected': String(actif), tabindex: actif ? '0' : '-1', texte: nom, onclick: () => modifier('vue', id) });
    b.addEventListener('keydown', (e) => {
      const cible = { ArrowRight: (i + 1) % VUES.length, ArrowLeft: (i + VUES.length - 1) % VUES.length,
        Home: 0, End: VUES.length - 1 }[e.key];
      if (cible === undefined) return;
      e.preventDefault();
      modifier('vue', VUES[cible][0]);
    });
    onglets.append(b);
  }
  const panneau = el('div', { classe: 'energie-panneau electricite-app-vue', role: 'tabpanel',
    'aria-labelledby': 'energie-' + etat.vue, tabindex: '0' });
  if (etat.vue === 'appareils') {
    panneau.append(...vueAppareils(donnees, periode, choisirPeriode, choix, choisirAppareil));
  } else {
    const maison = donnees?.maison;
    const d = enedis?.jours?.length ? enedis : maison?.jours?.length ? maison : enedis;
    if (!enedis) panneau.append(vide('Chargement des données Linky…'));
    else if (enedis.alerte) panneau.append(vide(enedis.alerte === 'consentement'
      ? 'Renouvelez le consentement Enedis dans MyElectricalData.' : 'Connexion à MyElectricalData indisponible.'));
    if (d === maison && maison?.source === 'historique') panneau.append(vide('Historique local · relevés antérieurs.'));
    if (etat.vue === 'puissance' && (d || Number.isFinite(maison?.watts))) panneau.append(puissanceLinky(d, maison?.watts));
    if (d) {
      if (etat.vue === 'bilan') panneau.append(bilanLinky(d));
      if (etat.vue === 'conso') panneau.append(...consoLinky(d, etat, modifier));
      if (etat.vue === 'facture') panneau.append(factureLinky(d, etat, modifier));
    }
  }
  return el('div', { classe: 'maison-energie' }, onglets, panneau);
}
