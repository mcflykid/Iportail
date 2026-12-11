import { el, formaterHeure, fuseauReglages, iconeMono, localeReglages, partiesHeure, planifier, svg, villeDuFuseau, VILLES_DEFAUT } from '/app/socle.js';

import { cadran } from '../horloge-cadran.js';
import { anglesAiguilles, estNuit } from '../horloge-modele.js';

let compteur = 0;

// ---------- Horloge : analogique façon iOS (par défaut) ou numérique ----------
function heureDans(f) {
  const o = {}; for (const p of f.formatToParts(new Date())) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { h: o.hour, m: o.minute, s: o.second };
}
// Deux styles au choix dans la fenêtre du widget : analogique (cadran d'iPadOS, par défaut) ou numérique (heure bleue, minutes roses).
export function monter(noeud, w, it) {
  const variante = w.config.variante ?? w.config.style;
  if (variante === 'mondiale' || variante === 'ville') return horlogeVilles(noeud, w, it);
  return variante === 'numerique' ? horlogeNumerique(noeud, w, it) : horlogeAnalogique(noeud, w, it);
}
function horlogeVilles(noeud, w, it) {
  const mondiale = w.config.variante === 'mondiale';
  const fuseaux = mondiale ? (w.config.fuseaux ?? VILLES_DEFAUT).slice(0, 4) : [w.config.fuseau || fuseauReglages()];
  const liste = el('ul', { classe: 'horloge-villes-liste' });
  const titre = mondiale ? 'Horloge mondiale' : villeDuFuseau(fuseaux[0]);
  noeud.classList.add('horloge-villes');
  noeud.append(el('header', {}, el('h3', {}, iconeMono('activite'), el('span', { texte: titre }))), liste);
  noeud.dataset.variante = w.config.variante;
  const grand = mondiale && it.h >= 4;
  noeud.dataset.format = grand ? 'grand' : 'compact';
  const villes = fuseaux.map((fuseau) => {
    const ville = villeDuFuseau(fuseau);
    const heure = el('time');
    const date = el('small');
    const analogique = grand ? cadran({ secondes: false }) : null;
    liste.append(el('li', {}, analogique?.noeud, mondiale ? el('span', { texte: ville, title: ville }) : null, heure, date));
    const fd = new Intl.DateTimeFormat(localeReglages(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: fuseau });
    return (maintenant) => {
      heure.textContent = formaterHeure(maintenant, { fuseau });   // 24 h ou 12 h selon Langue et région
      heure.dateTime = maintenant.toISOString();
      date.textContent = fd.format(maintenant);
      if (analogique) {
        analogique.regler(anglesAiguilles(maintenant, fuseau));
        analogique.noeud.classList.toggle('nuit', estNuit(maintenant, fuseau));
      }
    };
  });
  function tick() {
    const maintenant = new Date();
    villes.forEach((mettreAJour) => mettreAJour(maintenant));
    if (!it.apercu) planifier(tick, 60_050 - maintenant.getTime() % 60_000, { repete: false });
  }
  tick();
}
function horlogeAnalogique(noeud, w, it) {
  const fuseau = w.config.fuseau || fuseauReglages(), ville = (fuseau.split('/')[1] || fuseau).replace(/_/g, ' ');
  // Deux tracés suffisent pour les 60 graduations : 12 heures (épaisses) et 48 minutes (fines).
  const graduation = (haut, heures) => Array.from({ length: 60 }, (_, i) => i).filter((i) => (i % 5 === 0) === heures)
    .map((i) => { const a = i * Math.PI / 30, c = Math.cos(a), sn = Math.sin(a); return `M${(sn * haut).toFixed(3)} ${(-c * haut).toFixed(3)}L${(sn * 92).toFixed(3)} ${(-c * 92).toFixed(3)}`; }).join('');
  const traits = [svg('path', { d: graduation(88, false), class: 'cad-minute' }), svg('path', { d: graduation(80, true), class: 'cad-heure' })];
  const chiffres = [[12, 0, -64], [3, 64, 0], [6, 0, 64], [9, -64, 0]].map(([n, x, y]) => svg('text', { x, y, class: 'cad-chiffre', 'text-anchor': 'middle', 'dominant-baseline': 'central', texte: String(n) }));
  const aigH = svg('line', { x1: 0, y1: 8, x2: 0, y2: -46, class: 'cad-aig-h' }), aigM = svg('line', { x1: 0, y1: 10, x2: 0, y2: -68, class: 'cad-aig-m' });
  const aigS = svg('g', {}, svg('line', { x1: 0, y1: 16, x2: 0, y2: -76, class: 'cad-aig-s' }), svg('circle', { cx: 0, cy: 0, r: 4.5, class: 'cad-sec-pivot' }));
  const cadran = svg('svg', { viewBox: '-100 -100 200 200', class: 'cadran', 'aria-hidden': 'true' },
    svg('circle', { cx: 0, cy: 0, r: 99, class: 'cad-face' }), ...traits, ...chiffres,
    svg('text', { x: 0, y: -30, class: 'cad-ville', 'text-anchor': 'middle', texte: ville.toUpperCase() }), aigH, aigM, aigS, svg('circle', { cx: 0, cy: 0, r: 3, class: 'cad-pivot' }));
  const numerique = el('div', { classe: 'cad-num' }), date = el('div', { classe: 'cad-date' });
  noeud.classList.add('horloge-ios');
  noeud.classList.toggle('large', it.w >= 4);
  noeud.append(el('div', { classe: 'cad-zone' }, cadran));
  if (it.w >= 4) noeud.append(el('div', { classe: 'cad-texte' }, numerique, date));
  if (w.config.variante) noeud.dataset.cadran = w.config.variante === 'analogique-sombre' ? 'sombre' : 'clair';
  if (!noeud.hasAttribute('role')) noeud.setAttribute('role', 'img');
  const formatHorloge = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', timeZone: fuseau });
  const fd = new Intl.DateTimeFormat(localeReglages(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: fuseau });
  function tick() {
    const { h, m, s } = heureDans(formatHorloge);
    aigH.setAttribute('transform', `rotate(${(h % 12) * 30 + m * 0.5})`);
    aigM.setAttribute('transform', `rotate(${m * 6 + s * 0.1})`);
    aigS.setAttribute('transform', `rotate(${s * 6})`);
    numerique.textContent = formaterHeure(new Date(), { fuseau }); date.textContent = fd.format(new Date());
    noeud.setAttribute('aria-label', `${ville} : ${numerique.textContent}`);
  }
  tick(); planifier(tick, 1000);
}

// ---------- Horloge numérique : heure bleue, minutes roses, croisement violet ----------
function horlogeNumerique(noeud, w, it) {
  const id = 'mm-' + (++compteur);
  const fuseau = w.config.fuseau || fuseauReglages();
  const hh = svg('text', { x: 12, y: 82 }), mm = svg('text', { x: 52, y: 116 });
  const hhSur = svg('text', { class: 'chiffre croise', x: 12, y: 82, 'clip-path': `url(#${id})` });
  const mmForme = svg('text', { class: 'chiffre', x: 52, y: 116 });
  hh.setAttribute('class', 'chiffre h'); mm.setAttribute('class', 'chiffre m');
  const dessin = svg('svg', { viewBox: '2.5 1 148 148', 'aria-hidden': 'true' },
    svg('defs', {}, svg('clipPath', { id }, mmForme)), mm, hh, hhSur);
  noeud.classList.add('horloge');
  noeud.append(el('div', { classe: 'heure' }, dessin));
  if (!noeud.hasAttribute('role')) noeud.setAttribute('role', 'img');
  // Chiffres seuls : en-GB évite le « 17 h » du format français.
  const fl = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: fuseau });
  function tick() {
    const n = new Date();
    const { heure: h, minute: m } = partiesHeure(n, fuseau);   // Langue et région : 24 h ou 12 h
    for (const t of [hh, hhSur]) t.textContent = h;
    for (const t of [mm, mmForme]) t.textContent = m;
    noeud.setAttribute('aria-label', fl.format(n));
    planifier(tick, 60000 - (n.getSeconds() * 1000 + n.getMilliseconds()) + 50, { repete: false });
  }
  tick();
}
