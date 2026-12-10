import { el, svg, jsonGet } from '/app/socle.js';
import { debit } from './freebox-resume.js';

const PERIODES = [['heure', 'Heure'], ['jour', 'Jour'], ['semaine', 'Semaine'], ['mois', 'Mois']];
const SERIES = ['Réception', 'Émission'];
const nombres = new Intl.NumberFormat('fr-FR');
const dates = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });

export function courbeDebits({ points = [], debut, fin }) {
  const valeurs = points.flatMap(p => p.valeurs).filter(Number.isFinite);
  if (!valeurs.length || fin <= debut) return el('p', { classe: 'freebox-vide', texte: 'Aucun historique pour cette période.' });
  const maximum = Math.max(...valeurs);
  const echelle = Math.max(1, maximum);
  const series = SERIES.flatMap((nom, i) => {
    let suite = false;
    const dessin = [], isoles = [];
    for (const [j, p] of points.entries()) {
      const v = p.valeurs[i];
      if (!Number.isFinite(v)) { suite = false; continue; }
      const x = 4 + 592 * (p.date - debut) / (fin - debut);
      const y = 116 - 112 * v / echelle;
      dessin.push((suite ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1));
      if (!suite && !Number.isFinite(points[j + 1]?.valeurs[i])) isoles.push(svg('circle', { cx: x, cy: y, r: 2 }));
      suite = true;
    }
    const dernier = points.findLast(p => Number.isFinite(p.valeurs[i]));
    return dernier ? [{
      trace: svg('g', { 'data-switch-serie': i }, svg('path', { d: dessin.join(' '), 'vector-effect': 'non-scaling-stroke' }), ...isoles),
      legende: el('li', { 'data-switch-serie': i, texte: nom + ' · ' + debit(dernier.valeurs[i]) }),
    }] : [];
  });
  return el('figure', { classe: 'freebox-switch-figure' },
    el('figcaption', { texte: 'Débits · ' + dates.formatRange(new Date(debut * 1000), new Date(fin * 1000)) }),
    svg('svg', { viewBox: '0 0 600 120', preserveAspectRatio: 'none', role: 'img',
      'aria-label': 'Débits en réception et en émission, maximum ' + debit(maximum) },
    ...[4, 60, 116].map(y => svg('line', { x1: 4, x2: 596, y1: y, y2: y })), ...series.map(s => s.trace)),
    el('ul', { classe: 'freebox-switch-legende', 'aria-label': 'Derniers débits mesurés' }, ...series.map(s => s.legende)));
}

function compteurs(groupes = []) {
  if (!groupes.length) return el('p', { classe: 'freebox-vide', texte: 'Aucun compteur relevé pour ce port.' });
  return el('div', { classe: 'freebox-switch-compteurs' }, ...groupes.map(({ titre, mesures }) =>
    el('section', {}, el('h3', { texte: titre }), el('dl', {}, ...mesures.map(({ libelle, valeur, unite }) =>
      el('div', {}, el('dt', { texte: libelle }), el('dd', { texte: unite === 'o/s' ? debit(valeur) : nombres.format(valeur) })))))));
}

export function creerVueSwitch() {
  const ports = el('div', { classe: 'freebox-switch-ports', role: 'group', 'aria-label': 'Prises Ethernet' });
  const periode = el('select', { id: 'freebox-switch-periode' }, ...PERIODES.map(([value, texte]) => el('option', { value, texte })));
  const entete = el('div', { classe: 'freebox-switch-commandes' }, ports,
    el('label', { for: periode.id, texte: 'Période' }), periode);
  const statut = el('p', { classe: 'freebox-vide', role: 'status' });
  const detail = el('div', { classe: 'freebox-switch-detail' });
  const noeud = el('section', { classe: 'freebox-switch', 'aria-label': 'Commutateur Ethernet' }, entete, statut, detail);
  let version = 0, selection, demande;

  function afficher(d) {
    const focusPort = document.activeElement?.dataset.portSwitch;
    selection = d.port;
    ports.replaceChildren(...d.ports.map(({ numero, vitesse, lien }) => {
      const etat = lien === true ? (Number.isFinite(vitesse) ? nombres.format(vitesse) + ' Mbit/s' : 'Connecté')
        : lien === false ? 'Déconnecté' : 'Non relevé';
      return el('button', { type: 'button', 'data-port-switch': numero, 'aria-pressed': String(numero === selection),
        onclick: () => void charger(numero) }, el('strong', { texte: 'Port ' + numero }), el('small', { texte: etat }));
    }));
    if (focusPort) ports.querySelector('[data-port-switch="' + focusPort + '"]')?.focus();
    detail.replaceChildren(...(selection ? [courbeDebits(d), compteurs(d.groupes)] : []));
    statut.textContent = d.ports.length ? (selection ? '' : 'Ce port ne figure plus dans le relevé.') : 'Aucune prise Ethernet relevée.';
    statut.hidden = !statut.textContent;
  }

  async function charger(port = selection) {
    const appel = ++version;
    const parametres = new URLSearchParams({ periode: periode.value });
    if (port) parametres.set('port', port);
    statut.hidden = false;
    statut.textContent = 'Lecture du commutateur…';
    const requete = jsonGet('/admin/api/prive/freebox/switch?' + parametres);
    demande = requete;
    try {
      const d = await requete;
      if (appel === version) afficher(d);
    } catch {
      if (appel === version) statut.textContent = 'Relevés du commutateur indisponibles.';
    } finally { if (appel === version) demande = null; }
  }
  periode.addEventListener('change', () => void charger());
  return { noeud, actualiser: () => demande ?? charger() };
}
