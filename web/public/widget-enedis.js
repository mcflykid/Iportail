import { surveillerSource } from './rafraichissement.js';
// Widget « Électricité » : consommation du compteur Linky, lue chez MyElectricalData par le serveur
// (route privée /admin/api/prive/enedis ; ni PDL ni jeton n'arrivent ici). Demande du propriétaire, 26 novembre 2026.
// Le résumé donne le dernier total, la courbe montre la puissance et la tendance rassemble les 30 jours.
import { el, svg, iconeMono, tenirSurUneLigne } from './dom.js';
import { bilansTempo, comparaisonMois, courbesTempo, moisElectricite } from './electricite-modele.js';
import { messageCourbeAbsente } from './enedis-heures-modele.js';
import { heuresDuJour } from './widget-enedis-heures.js';
import { CADENCES } from './cadences-sources.js';
import { infoReleveDepuisDate } from './releve.js';
import { RELEVE } from './dom.js';

export { messageCourbeAbsente };

const unDecimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const entier = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const jourSemaine = new Intl.DateTimeFormat('fr-FR', { weekday: 'narrow', timeZone: 'UTC' });
const jourLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const jourCourt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const moisAbrege = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
const nomMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' });
const dateUtc = (jour) => new Date(jour + 'T12:00:00Z');
const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const euro = (valeur) => Number.isFinite(valeur) ? euros.format(valeur) : '—';
export const kwh = (wh) => (wh >= 100_000 ? entier.format(wh / 1000) : unDecimal.format(wh / 1000)) + ' kWh';

// Chiffres du widget, calculés une fois (fonction pure, testée).
export function bilanEnedis(jours, aujourdhui) {
  const liste = Array.isArray(jours) ? jours.filter((j) => Number.isFinite(j?.wh) && /^\d{4}-\d\d-\d\d$/.test(j?.date)) : [];
  const dernier = liste.at(-1) ?? null, veille = liste.at(-2) ?? null;
  const mois = dernier?.date.slice(0, 7) ?? null;
  const duMois = liste.filter((j) => j.date.startsWith(mois));
  const somme = (l) => l.reduce((s, j) => s + j.wh, 0);
  const hier = aujourdhui ? new Date(Date.parse(aujourdhui + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10) : null;
  return {
    dernier, estHier: Boolean(dernier && dernier.date === hier),
    variation: dernier && veille?.wh > 0 ? Math.round(((dernier.wh - veille.wh) / veille.wh) * 100) : null,
    mois, totalMois: duMois.length ? somme(duMois) : null, joursMois: duMois.length,
    annee: liste.length >= 28 ? somme(liste.slice(-365)) : null,
    sept: liste.slice(-7), trente: liste.slice(-30),
  };
}

function barres(jours, { etiquettes = false, bornes = false, reperes = false } = {}) {
  if (!jours.length) return null;
  const n = jours.length, largeur = 100 / n;
  const pic = jours.reduce((a, b) => b.wh >= a.wh ? b : a);
  const max = Math.max(1, pic.wh);
  const hauteur = (wh) => Math.max(wh > 0 ? 1.5 : 0, (38 * wh) / max);
  const moyenne = jours.reduce((total, j) => total + j.wh, 0) / n;
  const yMoyen = 40 - 38 * moyenne / max;
  const texteMoyenne = 'moy. ' + unDecimal.format(moyenne / 1000);
  const description = jours.map((j) => jourLong.format(dateUtc(j.date)) + ' · ' + kwh(j.wh)).join(', ');
  const trace = svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', role: 'img',
    'aria-label': (reperes ? texteMoyenne + ' kWh. ' : '') + 'Consommation par jour : ' + description },
    ...jours.map((j, i) => svg('rect', { x: i * largeur + largeur * 0.15, y: 40 - hauteur(j.wh),
      width: largeur * 0.7, height: hauteur(j.wh), rx: Math.min(1.2, largeur * 0.2),
      class: i === n - 1 ? 'dernier' : '' }, svg('title', { texte: jourLong.format(dateUtc(j.date)) + ' · ' + kwh(j.wh) }))),
    reperes ? svg('line', { class: 'enedis-moyenne', x1: 0, x2: 100, y1: yMoyen, y2: yMoyen }) : null);
  const indicePic = jours.lastIndexOf(pic);
  const decalerPic = indicePic !== n - 1 && (n - 1 - indicePic) * largeur < 20;
  const valeur = (i, decalage) => {
    const j = jours[i], x = (i + 0.5) * largeur, y = (40 - hauteur(j.wh)) * 2.5;
    const repere = el('span', { classe: 'enedis-valeur', 'data-barre': i, texte: unDecimal.format(j.wh / 1000) });
    repere.style.left = x + '%';
    repere.style.top = `calc(${y}% - ${decalage}px)`;
    return repere;
  };
  const legende = reperes ? el('span', { classe: 'enedis-moyenne-texte', texte: texteMoyenne, 'aria-hidden': 'true' }) : null;
  if (legende) legende.style.top = yMoyen * 2.5 + '%';
  return el('figure', { classe: 'enedis-barres' + (etiquettes ? ' avec-jours' : '') + (reperes ? ' enedis-barres-reperes' : '') },
    reperes ? el('figcaption', { classe: 'enedis-barres-titre', texte: 'kWh par jour' }) : null,
    reperes ? el('div', { classe: 'enedis-jours-zone' + (decalerPic ? ' pic-decale' : '') },
      el('div', { classe: 'enedis-moyenne-colonne' }, legende),
      el('div', { classe: 'enedis-jours-trace' }, trace,
        el('div', { classe: 'enedis-valeurs-jours', 'aria-hidden': 'true' },
          indicePic === n - 1 ? null : valeur(indicePic, decalerPic ? 20 : 8), valeur(n - 1, 8)))) : trace,
    etiquettes ? el('figcaption', { 'aria-hidden': 'true' }, jours.map((j) => el('span', { texte: jourSemaine.format(dateUtc(j.date)) }))) : null,
    bornes ? el('div', { classe: 'enedis-bornes', 'aria-hidden': 'true' },
      el('span', { texte: jourCourt.format(dateUtc(jours[0].date)) }),
      jours.length > 1 ? el('span', { texte: jourCourt.format(dateUtc(jours.at(-1).date)) }) : null) : null);
}

function courbeJour(courbe) {
  const points = courbe?.points ?? [];
  if (points.length < 4) return null;
  const valides = points.filter((p) => Number.isFinite(p.w) && /^\d\d:\d\d$/.test(p.heure));
  if (valides.length < 4) return null;
  const max = Math.max(1, ...valides.map((p) => p.w)), pic = valides.reduce((a, b) => (b.w > a.w ? b : a));
  const pas = Number.isFinite(courbe.intervalleMinutes) ? courbe.intervalleMinutes : 30;
  const position = (p) => { const [h, m] = p.heure.split(':').map(Number); return h * 60 + m; };
  const x = (p) => (position(p) / 1440) * 120 + 5, y = (w) => 36 - (32 * w) / max;
  const ligne = valides.map((p, i) => {
    const discontinu = i > 0 && position(p) - position(valides[i - 1]) > pas * 1.5;
    return `${i === 0 || discontinu ? 'M' : 'L'}${x(p).toFixed(2)} ${y(p.w).toFixed(2)}`;
  }).join(' ');
  const cadence = courbe.intervalleMinutes === 30 ? 'demi-heure' : Number.isFinite(courbe.intervalleMinutes) ? `pas de ${courbe.intervalleMinutes} minutes` : 'pas variable';
  const date = /^\d{4}-\d\d-\d\d$/.test(courbe.date) ? jourCourt.format(dateUtc(courbe.date)) : '';
  const resume = `Puissance ${date ? 'du ' + date + ', ' : ''}${cadence}, pic ${unDecimal.format(pic.w / 1000)} kW à ${pic.heure}`;
  const niveau = max / 1000;
  const graduations = [niveau, niveau / 2, 0];
  return el('section', { classe: 'enedis-courbe' },
    el('h4', {}, date ? el('span', { texte: date }) : null, el('small', { texte: `Pic ${unDecimal.format(pic.w / 1000)} kW · ${pic.heure}` })),
    el('div', { classe: 'enedis-courbe-zone' },
      el('div', { classe: 'enedis-echelle', 'aria-hidden': 'true' }, graduations.map((w) => el('span', { texte: unDecimal.format(w) + ' kW' }))),
      svg('svg', { viewBox: '0 0 130 40', preserveAspectRatio: 'none', role: 'img', 'aria-label': resume },
        ...[4, 20, 36].map((y) => svg('path', { class: 'grille', d: `M5 ${y}H125` })),
        svg('path', { class: 'aire', d: `${ligne} L${x(valides.at(-1)).toFixed(2)} 36 L${x(valides[0]).toFixed(2)} 36 Z` }),
        svg('path', { class: 'trait', d: ligne }),
        svg('circle', { class: 'pic', cx: x(pic).toFixed(2), cy: y(pic.w).toFixed(2), r: 1.7 },
          svg('title', { texte: `${unDecimal.format(pic.w / 1000)} kW · ${pic.heure}` }))),
      el('div', { classe: 'enedis-heures', 'aria-hidden': 'true' }, ['0 h', '6 h', '12 h', '18 h', '24 h'].map((h) => el('span', { texte: h })))));
}

const mesure = (libelle, valeur, detail, classe = '') => {
  const texte = valeur ?? '—';
  const chiffre = el('b', { texte, title: texte });
  chiffre.style.setProperty('--enedis-longueur', Math.max(1, texte.length));
  return el('div', { classe: 'enedis-mesure ' + classe }, el('span', { texte: libelle, title: libelle }), chiffre,
    detail ? el('small', { texte: detail, title: detail }) : null);
};

function legendeMois(mois) {
  return el('figcaption', { 'aria-hidden': 'true' }, mois.map((m) => {
    const date = dateUtc(m.mois + '-15');
    const texte = mois.length <= 6 ? moisAbrege.format(date) : nomMois.format(date).slice(0, 1).toUpperCase();
    return el('span', { texte });
  }));
}

function barresMontants(mois) {
  if (mois.length < 2) return null;
  const max = Math.max(1, ...mois.map((m) => m.totalTtc ?? 0)), largeur = 100 / mois.length;
  const figure = el('figure', { classe: 'enedis-barres enedis-barres-montants' },
    svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', role: 'img',
      'aria-label': 'Coût par mois : ' + mois.map((m) => m.mois + ' · ' + euros.format(m.totalTtc ?? 0)).join(', ') },
    ...mois.map((m, i) => {
      const montant = m.totalTtc ?? 0;
      const h = Math.max(montant > 0 ? 1.5 : 0, 38 * montant / max);
      return svg('rect', { x: i * largeur + largeur * .15, y: 40 - h, width: largeur * .7, height: h, rx: 1,
        class: i === mois.length - 1 ? 'dernier' : '' }, svg('title', { texte: m.mois + ' · ' + euros.format(montant) }));
    })),
    legendeMois(mois));
  figure.style.setProperty('--enedis-points', String(mois.length));
  return figure;
}

function barresMensuelles(mois) {
  if (!mois.length) return null;
  const valides = mois.filter((m) => Number.isFinite(m.wh));
  if (!valides.length) return null;
  const max = Math.max(1, ...valides.map((m) => m.wh)), largeur = 100 / mois.length;
  const figure = el('figure', { classe: 'enedis-barres enedis-barres-mensuelles' },
    svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', role: 'img',
      'aria-label': 'Énergie par mois : ' + valides.map((m) => m.mois + ' · ' + kwh(m.wh)).join(', ') },
    ...mois.map((m, i) => {
      const wh = Number.isFinite(m.wh) ? m.wh : 0;
      const hauteur = Math.max(wh > 0 ? 1.5 : 0, 38 * wh / max);
      return svg('rect', { x: i * largeur + largeur * .15, y: 40 - hauteur, width: largeur * .7, height: hauteur, rx: 1,
        class: i === mois.length - 1 ? 'dernier' : '' }, svg('title', { texte: m.mois + ' · ' + kwh(wh) }));
    })),
    legendeMois(mois));
  figure.style.setProperty('--enedis-points', String(mois.length));
  return figure;
}

// Les mois incomplets sont comparés en moyenne par jour HC/HP effectivement relevé.
function barresHCmensuelles(mois) {
  const valides = mois.filter((m) => Number.isFinite(m.hcWh) && Number.isFinite(m.hpWh) && m.joursCreuxConnus > 0).slice(-6);
  if (!valides.length) return null;
  const valeurs = valides.map((m) => ({ ...m, hcJour: m.hcWh / m.joursCreuxConnus, hpJour: m.hpWh / m.joursCreuxConnus }));
  const max = Math.max(1, ...valeurs.map((m) => m.hcJour + m.hpJour));
  const largeur = 100 / valeurs.length;
  const descriptif = valeurs.map((m) => `${m.mois}: creuses ${kwh(m.hcJour)}/jour, pleines ${kwh(m.hpJour)}/jour, ${m.joursCreuxConnus} jours`).join('; ');
  return el('figure', { classe: 'enedis-barres enedis-hchp-mois' },
    svg('svg', { viewBox: '0 0 100 36', preserveAspectRatio: 'none', role: 'img', 'aria-label': `Moyennes HC et HP par jour relevé, six derniers mois disponibles. ${descriptif}` },
      ...valeurs.flatMap((m, i) => {
        const hHC = 32 * m.hcJour / max, hHP = 32 * m.hpJour / max, x = i * largeur + largeur * .2, w = largeur * .6;
        const titre = `${m.mois} · HC ${kwh(m.hcJour)}/j · HP ${kwh(m.hpJour)}/j · ${m.joursCreuxConnus} j relevés`;
        return [svg('rect', { x, y: 34 - hHC, width: w, height: hHC, class: 'hc' }, svg('title', { texte: titre })),
          svg('rect', { x, y: 34 - hHC - hHP, width: w, height: hHP, class: 'hp' }, svg('title', { texte: titre }))];
      })),
    legendeMois(valeurs));
}

function barreTaxes(taxes) {
  const montants = [taxes.energieHt, taxes.accise, taxes.abonnementHt, taxes.tva].map((n) => Number.isFinite(n) ? Math.max(0, n) : 0);
  const total = Math.max(0.01, montants.reduce((s, n) => s + n, 0));
  let x = 0;
  const barres = montants.map((n, i) => {
    const largeur = n / total * 100, debut = x;
    x += largeur;
    return svg('rect', { x: debut, y: 1, width: largeur, height: 8, class: ['energie', 'accise', 'abonnement', 'tva'][i] },
      svg('title', { texte: euros.format(n) }));
  });
  return el('figure', { classe: 'enedis-taxes-barre' },
    svg('svg', { viewBox: '0 0 100 10', preserveAspectRatio: 'none', role: 'img',
      'aria-label': 'Répartition estimée hors taxes, accise, abonnement hors taxes et TVA' }, barres));
}

const NOMS_VARIANTES = {
  'enedis-courbe': 'Puissance', 'enedis-heures': 'Heure par heure', 'enedis-historique': 'Tendance', 'enedis-cout': 'Coût',
  'enedis-hchp': 'Heures creuses / pleines', 'enedis-comparaison-12m': '12 mois glissants',
  'enedis-comparaison-mois': 'Ce mois / l’an dernier', 'enedis-taxes': 'Taxes estimées',
};

function puissanceDuJour(d, grand) {
  // La courbe garde son contexte de relevé et la limite du contrat à côté des mesures calculées.
  const points = d.courbe?.points ?? [];
  const watts = points.map((p) => p.w).filter(Number.isFinite);
  const moyenne = watts.length ? watts.reduce((s, w) => s + w, 0) / watts.length : null;
  return [courbeJour(d.courbe) ?? el('p', { classe: 'enedis-vide', texte: messageCourbeAbsente(d.courbeEtat) }),
    watts.length ? el('div', { classe: 'enedis-mesures' },
      mesure('Moyenne', `${unDecimal.format(moyenne / 1000)} kW`),
      mesure('Maximum', `${unDecimal.format(Math.max(...watts) / 1000)} kW`),
      grand ? mesure('Minimum', `${unDecimal.format(Math.min(...watts) / 1000)} kW`) : null,
      grand ? mesure('Pointe mesurée', Number.isFinite(d.puissanceMax?.va) ? `${unDecimal.format(d.puissanceMax.va / 1000)} kVA` : '—', d.puissanceMax?.date ? `relevée le ${jourCourt.format(dateUtc(d.puissanceMax.date))}` : 'historique Enedis') : null,
      grand ? mesure('Puissance souscrite', d.contrat?.puissance ?? '—', 'limite du contrat') : null) : null];
}

export function carteEnedis(titreBase, format, { lire, maintenant = () => Date.now(), variante = 'enedis-resume' } = {}) {
  const titre = NOMS_VARIANTES[variante] && titreBase !== NOMS_VARIANTES[variante] ? `${titreBase} · ${NOMS_VARIANTES[variante]}` : titreBase;
  const petit = format.w < 4, grand = format.h >= 4;
  const badge = el('small', { classe: 'enedis-demo', texte: 'Démo', hidden: true });
  const etat = el('small', { classe: 'enedis-alerte', role: 'status' });
  const corps = el('div', { classe: 'enedis-corps', role: 'status', texte: 'Chargement…' });
  const carte = el('article', { classe: 'carte verre-reflet widget-enedis', 'data-variante': variante, 'data-format': petit ? 'petit' : grand ? 'grand' : 'moyen' },
    el('header', {}, el('h3', {}, iconeMono('activite'), tenirSurUneLigne(el('span', { classe: 'enedis-titre', texte: titre, title: titre }))), badge, etat), corps);

  function afficher(d) {
    badge.hidden = !d.demo;
    etat.textContent = d.alerte === 'consentement' ? 'Accès à renouveler' : '';
    etat.title = d.alerte === 'consentement' ? 'Renouvelez votre consentement sur myelectricaldata.fr' : '';
    if (variante === 'enedis-heures' || variante === 'enedis-courbe') {
      const contenu = variante === 'enedis-heures'
        ? [heuresDuJour(d, { grand, mesure }) ?? el('p', { classe: 'enedis-vide', texte: messageCourbeAbsente(d.courbeEtat) })]
        : puissanceDuJour(d, grand);
      corps.replaceChildren(...contenu.filter(Boolean));
      carte.classList.remove('sans-donnees');
      return;
    }
    const aujourdhui = new Intl.DateTimeFormat('fr-CA', { dateStyle: 'short', timeZone: 'Europe/Paris' }).format(maintenant());
    const b = bilanEnedis(d.jours, aujourdhui);
    if (!b.dernier) { carte.classList.add('sans-donnees'); corps.replaceChildren(el('p', { classe: 'enedis-vide', texte: 'Aucun relevé pour le moment.' })); return; }
    carte.classList.remove('sans-donnees');
    const libelleJour = b.estHier ? 'Hier' : jourCourt.format(dateUtc(b.dernier.date));
    const ecart = b.variation === null ? null : `${b.variation > 0 ? '▲' : b.variation < 0 ? '▼' : '='} ${Math.abs(b.variation)} % / veille`;
    const ecartCompact = b.variation === null ? null : `${b.variation > 0 ? '▲' : b.variation < 0 ? '▼' : '='} ${Math.abs(b.variation)} %`;
    // Coût (si les prix sont saisis dans Réglages) : « ≈ » quand il est estimé (part d'heures creuses moyenne).
    const cout = (c) => (Number.isFinite(c?.euros) ? (c.estimee ? '≈ ' : '') + euro(c.euros) : '—');
    const principal = mesure(libelleJour, kwh(b.dernier.wh), petit ? ecartCompact : ecart, 'principale');
    if (b.variation !== null) principal.dataset.sens = b.variation > 0 ? 'hausse' : b.variation < 0 ? 'baisse' : 'egal';
    const moisTexte = b.mois ? nomMois.format(dateUtc(b.mois + '-15')) : '';
    const comparaison = comparaisonMois(d, aujourdhui);
    const historique = moisElectricite(d);
    const hc = d.cout?.hier?.whCreuses, hp = d.cout?.hier?.whPleines;
    let contenu;
    if (variante === 'enedis-historique') {
      const total30 = b.trente.reduce((s, j) => s + j.wh, 0);
      const douzeMois = historique.slice(-12);
      const saison = grand ? bilansTempo(courbesTempo(d.jours)).at(-1) : null;
      const variation = saison?.variation === null || !saison ? null : Math.round(saison.variation * 100);
      contenu = grand
        ? [el('div', { classe: 'enedis-mesures' }, mesure('12 mois disponibles', kwh(douzeMois.reduce((s, m) => s + m.wh, 0)),
            `${douzeMois.length} mois relevés`, 'principale'),
          mesure('Moyenne / mois', douzeMois.length ? kwh(douzeMois.reduce((s, m) => s + m.wh, 0) / douzeMois.length) : '—'),
          mesure('30 derniers jours', kwh(total30)),
          saison ? mesure('Saison Tempo', kwh(saison.wh), `${saison.annee.replace('-', '–')} · ${variation === null
            ? 'comparaison indisponible' : `${variation > 0 ? '+' : ''}${variation} % sur ${saison.joursCommuns} j commun${saison.joursCommuns > 1 ? 's' : ''}`}`) : null),
          barresMensuelles(douzeMois)]
        : [el('div', { classe: 'enedis-mesures' }, mesure('30 jours', kwh(total30), null, 'principale'),
          mesure('Moyenne / jour', kwh(total30 / b.trente.length))), barres(b.trente, { reperes: true })];
    } else if (variante === 'enedis-cout') {
      if (!d.cout) contenu = [el('p', { classe: 'enedis-vide', texte: 'Saisissez vos prix dans Réglages pour voir le coût.' })];
      else {
        const [an, mo] = (b.mois ?? '2000-01').split('-').map(Number);
        const joursDuMois = new Date(Date.UTC(an, mo, 0)).getUTCDate();
        const moisEnCours = b.mois === aujourdhui.slice(0, 7);
        const joursConnus = Number.isFinite(d.cout.mois?.joursConnus) ? d.cout.mois.joursConnus : b.joursMois;
        const fin = moisEnCours && joursConnus > 0 && Number.isFinite(d.cout.mois?.euros)
          ? (d.cout.mois.euros / joursConnus) * joursDuMois : null;
        const moisCout = mesure(moisEnCours ? 'Ce mois' : 'Mois · ' + moisTexte, cout(d.cout.mois),
          Number.isFinite(d.cout.mois?.euros) ? `${joursConnus} j relevés` : 'Coût indisponible', 'principale');
        const douze = historique.slice(-12).filter((m) => Number.isFinite(m.totalTtc));
        const jour = d.cout.hier;
        // En petit, « calculé » ou « estimé » ne tient plus sous la courbe : seul un défaut reste écrit (revue du 8 décembre 2026).
        const jourCout = () => mesure('Dernier jour', cout(jour),
          !jour ? 'Coût non fourni' : !Number.isFinite(jour.euros) ? 'Coût indisponible' : petit ? null : jour.estimee ? 'estimé' : 'calculé');
        const tendance = () => barresMontants(douze) ?? el('p', { classe: 'enedis-ligne',
          texte: douze.length ? 'Un seul mois tarifé' : 'Sans historique' });
        if (petit) contenu = [el('div', { classe: 'enedis-mesures' }, moisCout, jourCout()), tendance()];
        else if (grand) {
          const bilan = douze.length
            ? mesure('12 derniers mois', euros.format(douze.reduce((s, m) => s + m.totalTtc, 0)), `${douze.length} mois tarifés`)
            : mesure('12 derniers mois', '—', 'Historique indisponible');
          const moyenne = joursConnus > 0 && Number.isFinite(d.cout.mois?.euros)
            ? mesure('Moyenne / jour', euro(d.cout.mois.euros / joursConnus), `${joursConnus} jours relevés`) : null;
          if (fin === null) moisCout.style.gridColumn = '1 / -1';
          if (!moyenne) bilan.style.gridColumn = '1 / -1';
          contenu = [el('div', { classe: 'enedis-mesures' }, moisCout,
            fin !== null ? mesure('Fin du mois', '≈ ' + euros.format(fin), 'estimation') : null,
            bilan, moyenne), barresMontants(douze)];
        } else {
          const precedent = historique.at(-2);
          // « Mois dernier » tient en entier sur trois colonnes ; la tendance des mois remplit le bas du widget (revue du 8 décembre 2026).
          const montantPrecedent = Number.isFinite(precedent?.totalTtc)
            ? mesure('Mois dernier', euro(precedent.totalTtc)) : null;
          const mesures = el('div', { classe: 'enedis-mesures' }, moisCout, jourCout(), montantPrecedent);
          mesures.style.alignItems = 'start';
          contenu = [mesures, tendance()];
        }
      }
    } else if (variante === 'enedis-hchp') {
      const dernierHCHP = d.repartition?.[b.dernier.date];
      const hcMesure = Number.isFinite(dernierHCHP?.hcWh) ? dernierHCHP.hcWh : hc;
      const hpMesure = Number.isFinite(dernierHCHP?.hpWh) ? dernierHCHP.hpWh : hp;
      const hcMensuel = barresHCmensuelles(historique);
      const partJourHC = Number.isFinite(hcMesure) && Number.isFinite(hpMesure) && hcMesure + hpMesure > 0
        ? Math.round(hcMesure * 100 / (hcMesure + hpMesure)) : null;
      contenu = [Number.isFinite(hcMesure) && Number.isFinite(hpMesure) ? el('div', { classe: 'enedis-mesures' },
        mesure('Creuses · hier', kwh(hcMesure), partJourHC === null ? null : `${partJourHC} % du jour`, 'principale'),
        mesure('Pleines · hier', kwh(hpMesure), partJourHC === null ? null : `${100 - partJourHC} % du jour`)) : null,
      hcMensuel ?? el('p', { classe: 'enedis-vide', texte: 'Historique HC/HP indisponible.' })];
    } else if (variante === 'enedis-comparaison-12m') {
      const glissants = historique.slice(-12), precedents = historique.slice(-24, -12);
      const total = (l, cle) => l.reduce((s, m) => s + (Number.isFinite(m[cle]) ? m[cle] : 0), 0);
      const courantWh = total(glissants, 'wh'), precedentWh = total(precedents, 'wh');
      const coutsCourants = glissants.filter((m) => Number.isFinite(m.totalTtc));
      const coutsPrecedents = precedents.filter((m) => Number.isFinite(m.totalTtc));
      const courantEuros = total(coutsCourants, 'totalTtc'), precedentEuros = total(coutsPrecedents, 'totalTtc');
      const ecart = (a, b) => b > 0 ? Math.round((a - b) * 100 / b) : null;
      const ecartWh = ecart(courantWh, precedentWh), ecartEuros = ecart(courantEuros, precedentEuros);
      contenu = [el('div', { classe: 'enedis-mesures' },
        mesure('Énergie · 12 mois', kwh(courantWh), `${glissants.length} mois`, 'principale'),
        mesure('Écart d’énergie', ecartWh === null ? '—' : `${ecartWh > 0 ? '+' : ''}${ecartWh} %`, ecartWh === null ? 'comparaison en cours'
          : 'vs période précédente'),
        coutsCourants.length && coutsPrecedents.length ? mesure('Coût · 12 mois', euro(courantEuros),
          ecartEuros === null ? 'comparaison indisponible' : `${ecartEuros > 0 ? '+' : ''}${ecartEuros} % vs période précédente`) : null),
      barresMensuelles(glissants)];
    } else if (variante === 'enedis-comparaison-mois') {
      contenu = [el('div', { classe: 'enedis-mesures' },
        mesure('Ce mois', comparaison.courant ? kwh(comparaison.courant.wh) : '—', null, 'principale'),
        mesure('Il y a un an', comparaison.precedent ? kwh(comparaison.precedent.wh) : '—', null),
        mesure('Écart', comparaison.ecartPourcent === null ? '—'
          : (comparaison.ecartPourcent > 0 ? '+' : '') + comparaison.ecartPourcent + ' %')),
      comparaison.courant && comparaison.precedent ? barres([
        { date: comparaison.precedent.mois + '-15', wh: comparaison.precedent.wh },
        { date: comparaison.courant.mois + '-15', wh: comparaison.courant.wh },
      ]) : null];
    } else if (variante === 'enedis-taxes') {
      const taxes = d.cout?.taxesMois;
      if (!taxes) contenu = [el('p', { classe: 'enedis-vide', texte: !d.cout ? 'Saisissez vos prix pour estimer les taxes.' : 'Ventilation historique disponible à partir de février 2025.' })];
      else contenu = [barreTaxes(taxes), el('div', { classe: 'enedis-taxes-legende' },
        mesure('Énergie HT', euro(taxes.energieHt)), mesure('Accise', euro(taxes.accise)),
        mesure('Abonn. HT + CTA', euro(taxes.abonnementHt)), mesure('TVA', euro(taxes.tva))),
      tenirSurUneLigne(el('p', { classe: 'enedis-ligne', texte: `TTC estimé · ${euro(taxes.totalTtc)}${taxes.partiel ? ` · ${taxes.joursConnus}/${taxes.joursMois} j` : ''}` }))];
    } else {
      const totalSemaine = b.sept.reduce((s, j) => s + j.wh, 0);
      const totalTrente = b.trente.reduce((s, j) => s + j.wh, 0);
      contenu = petit
        ? [el('div', { classe: 'enedis-mesures' }, principal, mesure('7 jours', kwh(totalSemaine))), barres(b.sept)]
        : grand
          ? [el('div', { classe: 'enedis-mesures' }, principal,
            b.totalMois !== null ? mesure(b.mois === aujourdhui.slice(0, 7) ? 'Mois en cours' : moisTexte, kwh(b.totalMois), `${b.joursMois} j`) : null,
            mesure('30 jours', kwh(totalTrente)),
            mesure('Moyenne / jour', b.trente.length ? kwh(totalTrente / b.trente.length) : '—')),
          barres(b.trente, { bornes: true, reperes: true })]
          : [el('div', { classe: 'enedis-mesures' }, principal,
            b.totalMois !== null ? mesure(b.mois === aujourdhui.slice(0, 7) ? 'Mois en cours' : moisTexte, kwh(b.totalMois), `${b.joursMois} j`) : mesure('7 jours', kwh(totalSemaine))),
          barres(b.sept)];
    }
    corps.replaceChildren(...contenu.filter(Boolean));
  }

  async function maj(lireDonnees) {
    try { afficher(await lireDonnees()); }
    catch { carte.classList.add('sans-donnees'); if (!corps.querySelector('.enedis-mesures, .enedis-courbe, .enedis-hchp, .enedis-taxes-barre')) corps.replaceChildren(el('p', { classe: 'enedis-vide', texte: 'Consommation indisponible.' })); }
  }
  if (format.apercu && format.exemple) afficher(format.exemple);
  else surveillerSource(carte, '/admin/api/prive/enedis', maj, { charger: lire, lireReleve: (donnees) => {
    return infoReleveDepuisDate(donnees?.maj, CADENCES.collecteEnedis, Date.now(), donnees?.[RELEVE]);
  } });
  return carte;
}
