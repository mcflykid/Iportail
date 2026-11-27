// Widget « Électricité » : consommation du compteur Linky, lue chez MyElectricalData par le serveur
// (route privée /admin/api/prive/enedis ; ni PDL ni jeton n'arrivent ici). Demande du propriétaire, 26 novembre 2026.
// Petit : hier et l'écart avec la veille. Moyen : hier, le mois, 7 jours en barres. Grand : hier, le mois, 12 mois,
// 30 jours en barres et la courbe d'hier par demi-heure. Enedis ne publie que les données de la veille.
import { el, svg, planifier, jsonGet, iconeMono } from './dom.js';
import { comparaisonMois, moisElectricite } from './electricite-modele.js';

const unDecimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const entier = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const jourSemaine = new Intl.DateTimeFormat('fr-FR', { weekday: 'narrow', timeZone: 'UTC' });
const jourLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const nomMois = new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' });
const dateUtc = (jour) => new Date(jour + 'T12:00:00Z');
const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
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

function barres(jours, { etiquettes = false } = {}) {
  if (!jours.length) return null;
  const max = Math.max(1, ...jours.map((j) => j.wh)), n = jours.length, largeur = 100 / n;
  const description = jours.map((j) => jourLong.format(dateUtc(j.date)) + ' · ' + kwh(j.wh)).join(', ');
  return el('figure', { classe: 'enedis-barres' + (etiquettes ? ' avec-jours' : '') },
    svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Consommation par jour : ' + description },
      ...jours.map((j, i) => {
        const h = Math.max(j.wh > 0 ? 1.5 : 0, (38 * j.wh) / max);
        return svg('rect', { x: i * largeur + largeur * 0.15, y: 40 - h, width: largeur * 0.7, height: h, rx: Math.min(1.2, largeur * 0.2),
          class: i === n - 1 ? 'dernier' : '' }, svg('title', { texte: jourLong.format(dateUtc(j.date)) + ' · ' + kwh(j.wh) }));
      })),
    etiquettes ? el('figcaption', { 'aria-hidden': 'true' }, jours.map((j) => el('span', { texte: jourSemaine.format(dateUtc(j.date)) }))) : null);
}

function courbeJour(courbe) {
  const points = courbe?.points ?? [];
  if (points.length < 4) return null;
  const max = Math.max(1, ...points.map((p) => p.w)), pic = points.reduce((a, b) => (b.w > a.w ? b : a));
  const x = (i) => (i / (points.length - 1)) * 100, y = (w) => 38 - (36 * w) / max;
  const ligne = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)} ${y(p.w).toFixed(2)}`).join(' ');
  const cadence = courbe.intervalleMinutes === 30 ? 'demi-heure' : Number.isFinite(courbe.intervalleMinutes) ? `pas de ${courbe.intervalleMinutes} minutes` : 'pas variable';
  const resume = `Puissance d’hier, ${cadence}, pic ${unDecimal.format(pic.w / 1000)} kW à ${pic.heure}`;
  return el('section', { classe: 'enedis-courbe' },
    el('h4', {}, el('span', { texte: 'Hier · courbe de charge' }), el('small', { texte: `pic ${unDecimal.format(pic.w / 1000)} kW · ${pic.heure}` })),
    svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', role: 'img', 'aria-label': resume },
      svg('path', { class: 'aire', d: `${ligne} L100 40 L0 40 Z` }), svg('path', { class: 'trait', d: ligne })),
    el('div', { classe: 'enedis-heures', 'aria-hidden': 'true' }, ['0 h', '6 h', '12 h', '18 h', '24 h'].map((h) => el('span', { texte: h }))));
}

// Hier : part des heures creuses et pleines (barre partagée).
function repartitionHier(hc, hp, creuses) {
  const part = Math.round((100 * hc) / (hc + hp));
  const barre = el('span', { classe: 'enedis-hchp-barre', 'aria-hidden': 'true' }, el('i'));
  barre.firstChild.style.setProperty('--part', String(part));
  const texte = `Heures creuses ${part} % (${kwh(hc)}) · pleines ${100 - part} % (${kwh(hp)})`;
  return el('div', { classe: 'enedis-hchp', role: 'img', 'aria-label': 'Hier : ' + texte + (creuses ? ' · creuses ' + creuses : ''), title: creuses ? 'Heures creuses : ' + creuses : '' },
    barre, el('small', { texte: `Creuses ${part} % · pleines ${100 - part} %` }));
}

const mesure = (libelle, valeur, detail, classe = '') => {
  const chiffre = el('b', { texte: valeur, title: valeur });
  chiffre.style.fontSize = Math.max(11, Math.min(18, 145 / Math.max(8, valeur.length))) + 'px';
  return el('div', { classe: 'enedis-mesure ' + classe }, el('span', { texte: libelle, title: libelle }), chiffre,
    detail ? el('small', { texte: detail, title: detail }) : null);
};

// Consommation mois par mois (12 derniers mois), pour la variante Historique en grand.
export function parMois(jours) {
  const mois = new Map();
  for (const j of Array.isArray(jours) ? jours : []) mois.set(j.date.slice(0, 7), (mois.get(j.date.slice(0, 7)) ?? 0) + j.wh);
  return [...mois].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([m, wh]) => ({ date: m + '-15', wh }));
}

function barresMontants(mois) {
  if (mois.length < 2) return null;
  const max = Math.max(1, ...mois.map((m) => m.totalTtc ?? 0)), largeur = 100 / mois.length;
  return el('figure', { classe: 'enedis-barres enedis-barres-montants' },
    svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none', role: 'img',
      'aria-label': 'Coût par mois : ' + mois.map((m) => m.mois + ' · ' + euros.format(m.totalTtc ?? 0)).join(', ') },
    ...mois.map((m, i) => {
      const montant = m.totalTtc ?? 0;
      const h = Math.max(montant > 0 ? 1.5 : 0, 38 * montant / max);
      return svg('rect', { x: i * largeur + largeur * .15, y: 40 - h, width: largeur * .7, height: h, rx: 1,
        class: i === mois.length - 1 ? 'dernier' : '' }, svg('title', { texte: m.mois + ' · ' + euros.format(montant) }));
    })),
    el('figcaption', { 'aria-hidden': 'true' }, mois.map((m) => el('span', { texte: nomMois.format(dateUtc(m.mois + '-15')).slice(0, 1).toUpperCase() }))));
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
  'enedis-courbe': 'Hier / aujourd’hui', 'enedis-historique': 'Tendance', 'enedis-cout': 'Coût',
  'enedis-hchp': 'Heures creuses / pleines', 'enedis-comparaison-12m': '12 mois glissants',
  'enedis-comparaison-mois': 'Ce mois / l’an dernier', 'enedis-taxes': 'Taxes estimées',
};

export function carteEnedis(titreBase, format, { lire = () => jsonGet('/admin/api/prive/enedis'), maintenant = () => Date.now(), variante = 'enedis-resume' } = {}) {
  const titre = NOMS_VARIANTES[variante] && titreBase !== NOMS_VARIANTES[variante] ? `${titreBase} · ${NOMS_VARIANTES[variante]}` : titreBase;
  const petit = format.w < 4, grand = format.h >= 4;
  const badge = el('small', { classe: 'enedis-demo', texte: 'Démo', hidden: true });
  const etat = el('small', { classe: 'enedis-alerte', role: 'status' });
  const corps = el('div', { classe: 'enedis-corps', role: 'status', texte: 'Chargement…' });
  const carte = el('article', { classe: 'carte widget-enedis', 'data-variante': variante, 'data-format': petit ? 'petit' : grand ? 'grand' : 'moyen' },
    el('header', {}, el('h3', {}, iconeMono('activite'), el('span', { texte: titre, title: titre })), badge, etat), corps);

  function afficher(d) {
    badge.hidden = !d.demo;
    etat.textContent = d.alerte === 'consentement' ? 'Accès à renouveler' : d.alerte ? 'Relevé ancien' : '';
    etat.title = d.alerte === 'consentement' ? 'Renouvelez votre consentement sur myelectricaldata.fr' : '';
    const aujourdhui = new Intl.DateTimeFormat('fr-CA', { dateStyle: 'short', timeZone: 'Europe/Paris' }).format(maintenant());
    const b = bilanEnedis(d.jours, aujourdhui);
    if (!b.dernier) { corps.replaceChildren(el('p', { classe: 'enedis-vide', texte: 'Aucun relevé pour le moment.' })); return; }
    const libelleJour = b.estHier ? 'Hier' : jourLong.format(dateUtc(b.dernier.date));
    const ecart = b.variation === null ? null : `${b.variation > 0 ? '▲' : b.variation < 0 ? '▼' : '='} ${Math.abs(b.variation)} % / veille`;
    // Coût (si les prix sont saisis dans Réglages) : « ≈ » quand il est estimé (part d'heures creuses moyenne).
    const cout = (c) => (c ? (c.estimee ? '≈ ' : '') + euros.format(c.euros) : null);
    const principal = mesure(libelleJour, kwh(b.dernier.wh), [ecart, petit ? null : cout(d.cout?.hier)].filter(Boolean).join(' · ') || null, 'principale');
    if (b.variation !== null) principal.dataset.sens = b.variation > 0 ? 'hausse' : b.variation < 0 ? 'baisse' : 'egal';
    const moisTexte = b.mois ? nomMois.format(dateUtc(b.mois + '-15')) : '';
    const comparaison = comparaisonMois(d, aujourdhui);
    const historique = moisElectricite(d);
    const hc = d.cout?.hier?.whCreuses, hp = d.cout?.hier?.whPleines;
    const repartitionToujours = Number.isFinite(hc) && Number.isFinite(hp) && hc + hp > 0 ? repartitionHier(hc, hp, d.contrat?.creuses) : null;
    let contenu;
    if (variante === 'enedis-courbe') {
      // Cette variante reste centrée sur la courbe et la puissance de fond, sans répéter les coûts ni la répartition HC/HP.
      const points = d.courbe?.points ?? [];
      const fond = points.length ? Math.min(...points.map((p) => p.w)) : null;
      contenu = [courbeJour(d.courbe) ?? el('p', { classe: 'enedis-vide', texte: 'Courbe horaire indisponible (à activer chez Enedis).' }),
        el('div', { classe: 'enedis-mesures' }, mesure('Hier', kwh(b.dernier.wh), null, 'principale'),
          fond !== null ? mesure('Consommation de fond', unDecimal.format(fond / 1000) + ' kW', 'puissance minimale') : null)];
    } else if (variante === 'enedis-historique') {
      const total30 = b.trente.reduce((s, j) => s + j.wh, 0);
      contenu = [el('div', { classe: 'enedis-mesures' }, mesure('30 jours', kwh(total30)),
        comparaison.courant && comparaison.precedent ? mesure('Ce mois / l’an dernier',
          (comparaison.ecartPourcent > 0 ? '+' : '') + comparaison.ecartPourcent + ' %',
          kwh(comparaison.courant.wh) + ' / ' + kwh(comparaison.precedent.wh)) : null),
      barres(b.trente, { etiquettes: !grand })];
    } else if (variante === 'enedis-cout') {
      if (!d.cout) contenu = [el('p', { classe: 'enedis-vide', texte: 'Saisissez vos prix dans Réglages pour voir le coût.' })];
      else {
        const [an, mo] = (b.mois ?? '2000-01').split('-').map(Number);
        const joursDuMois = new Date(Date.UTC(an, mo, 0)).getUTCDate();
        const fin = b.joursMois ? (d.cout.mois.euros / b.joursMois) * joursDuMois : null;
        const moisCout = mesure('Ce mois', cout(d.cout.mois), `${moisTexte} · ${d.cout.joursConnus ?? b.joursMois} j relevés`, 'principale');
        const douze = historique.slice(-12);
        const totalDouze = douze.reduce((s, m) => s + (m.totalTtc ?? 0), 0);
        contenu = [el('div', { classe: 'enedis-mesures' }, moisCout,
          fin !== null ? mesure('Fin du mois', '≈ ' + euros.format(fin), 'estimation') : null,
          mesure('12 derniers mois', euros.format(totalDouze))),
        null];
      }
    } else if (variante === 'enedis-hchp') {
      contenu = [repartitionToujours ?? el('p', { classe: 'enedis-vide', texte: 'Répartition indisponible.' }),
        d.contrat?.creuses ? el('p', { classe: 'enedis-ligne', texte: 'Heures creuses · ' + d.contrat.creuses }) : null];
    } else if (variante === 'enedis-comparaison-12m') {
      const glissants = historique.slice(-12), precedents = historique.slice(-24, -12);
      const total = (l, cle) => l.reduce((s, m) => s + (m[cle] ?? 0), 0);
      const courantWh = total(glissants, 'wh'), precedentWh = total(precedents, 'wh');
      const courantEuros = total(glissants, 'totalTtc'), precedentEuros = total(precedents, 'totalTtc');
      const ecart = (a, b) => b > 0 ? Math.round((a - b) * 100 / b) : null;
      contenu = [el('div', { classe: 'enedis-mesures' },
        mesure('12 mois', euros.format(courantEuros), 'contre ' + euros.format(precedentEuros), 'principale'),
        mesure('Énergie', kwh(courantWh), ecart(courantWh, precedentWh) === null ? 'comparaison en cours'
          : (ecart(courantWh, precedentWh) > 0 ? '+' : '') + ecart(courantWh, precedentWh) + ' %'),
        mesure('Coût', ecart(courantEuros, precedentEuros) === null ? '—'
          : (ecart(courantEuros, precedentEuros) > 0 ? '+' : '') + ecart(courantEuros, precedentEuros) + ' %')),
      barresMontants(glissants)];
    } else if (variante === 'enedis-comparaison-mois') {
      contenu = [el('div', { classe: 'enedis-mesures' },
        mesure('Ce mois', comparaison.courant ? kwh(comparaison.courant.wh) : '—', null, 'principale'),
        mesure('Même mois l’an dernier', comparaison.precedent ? kwh(comparaison.precedent.wh) : '—', null),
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
        mesure('Énergie HT', euros.format(taxes.energieHt)), mesure('Accise', euros.format(taxes.accise)),
        mesure('Abonnement HT · CTA incluse', euros.format(taxes.abonnementHt)), mesure('TVA', euros.format(taxes.tva))),
      el('p', { classe: 'enedis-ligne', texte: `Total TTC estimé · ${euros.format(taxes.totalTtc)}${taxes.partiel ? ` · ${taxes.joursConnus}/${taxes.joursMois} jours relevés` : ''}` })];
    } else {
      contenu = [el('div', { classe: 'enedis-mesures' }, principal), barres(grand ? b.trente : b.sept, { etiquettes: !grand })];
    }
    corps.replaceChildren(...contenu.filter(Boolean));
  }

  async function maj() {
    try { afficher(await lire()); }
    catch { if (!corps.querySelector('.enedis-mesures')) corps.replaceChildren(el('p', { classe: 'enedis-vide', texte: 'Consommation indisponible.' })); }
  }
  if (format.apercu && format.exemple) afficher(format.exemple); else { maj(); planifier(maj, 15 * 60_000); }
  return carte;
}
