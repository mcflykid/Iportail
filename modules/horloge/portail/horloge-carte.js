import { el, formaterHeure, svg, villeDuFuseau } from '/app/socle.js';
import { COORDONNEES, TERRES } from './horloge-geographie.js';

const rad = Math.PI / 180;

// Position du Soleil par approximation NOAA, à partir de la date UTC.
// https://gml.noaa.gov/grad/solcalc/solareqns.PDF
function ombre(date) {
  const an = date.getUTCFullYear();
  const debut = Date.UTC(an, 0), fin = Date.UTC(an + 1, 0);
  const g = 2 * Math.PI * (+date - debut - 43_200_000) / (fin - debut);
  const equation = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const declinaison = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g)
    - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g)
    - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const minutes = (+date - debut) % 86_400_000 / 60_000;
  const centre = (540 - (minutes + equation) / 4) % 360;
  const cotes = [-1, 1].map(sens => Array.from({ length: 181 }, (_, y) => {
    const latitude = (90 - y) * rad;
    const seuil = Math.tan(latitude) * Math.tan(declinaison);
    const demiLargeur = Math.acos(Math.max(-1, Math.min(1, seuil))) / rad;
    return `${(centre + sens * demiLargeur).toFixed(2)} ${y}`;
  }));
  return 'M' + [...cotes[0], ...cotes[1].reverse()].join('L') + 'Z';
}

export function ouvrirCarte(dialogue, villes, source, maintenant) {
  const nuits = [-360, 0, 360].map(x => svg('path', { class: 'horloge-carte-nuit', transform: `translate(${x} 0)` }));
  const points = [], lignes = [];
  for (const fuseau of villes) {
    const ville = villeDuFuseau(fuseau);
    const heure = el('time');
    lignes.push({ fuseau, heure, ligne: el('li', {}, el('span', { texte: ville }), heure) });
    const position = COORDONNEES.get(fuseau) ?? COORDONNEES.get(new Intl.DateTimeFormat('fr', { timeZone: fuseau }).resolvedOptions().timeZone);
    if (position) points.push(svg('circle', { cx: position[1] + 180, cy: 90 - position[0], r: 2 },
      svg('title', { texte: ville })));
  }
  const terminer = el('button', { type: 'button', classe: 'horloge-capsule', texte: 'Terminé', onclick: () => feuille.close() });
  const feuille = el('dialog', { classe: 'horloge-feuille horloge-carte', 'aria-label': 'Carte jour et nuit' },
    el('header', {}, el('h2', { texte: 'Carte jour et nuit' }), terminer),
    svg('svg', { viewBox: '0 0 360 180', role: 'img', 'aria-label': 'Carte du monde. La zone ombrée représente la nuit.' },
      svg('path', { class: 'horloge-carte-terres', d: TERRES, 'fill-rule': 'evenodd' }), ...nuits, ...points),
    el('ul', {}, lignes.map(({ ligne }) => ligne)));
  function actualiser() {
    const date = maintenant(), d = ombre(date);
    for (const zone of nuits) zone.setAttribute('d', d);
    for (const { fuseau, heure } of lignes) {
      heure.dateTime = date.toISOString();
      heure.textContent = formaterHeure(date, { fuseau });
    }
  }
  actualiser();
  const timer = setInterval(actualiser, 60_000);
  const fermer = () => feuille.close();
  dialogue.addEventListener('close', fermer, { once: true });
  feuille.addEventListener('close', () => {
    clearInterval(timer);
    dialogue.removeEventListener('close', fermer);
    feuille.remove();
    if (dialogue.open) source.focus({ preventScroll: true });
  }, { once: true });
  dialogue.append(feuille);
  feuille.showModal();
  terminer.focus({ preventScroll: true });
}
