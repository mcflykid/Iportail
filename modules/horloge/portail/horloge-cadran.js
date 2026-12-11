import { svg } from '/app/socle.js';

export function cadran({ secondes = true } = {}) {
  const graduations = Array.from({ length: 12 }, (_, i) => svg('line', { class: i % 3 ? 'graduation' : 'graduation repere',
    x1: 100, y1: 12, x2: 100, y2: i % 3 ? 22 : 30, transform: `rotate(${i * 30} 100 100)` }));
  const aiguille = (classe, longueur) => svg('line', { class: 'aiguille ' + classe, x1: 100, y1: 112, x2: 100, y2: 100 - longueur });
  const aiguilles = { heures: aiguille('aiguille-heures', 48), minutes: aiguille('aiguille-minutes', 72), ...(secondes && { secondes: aiguille('aiguille-secondes', 80) }) };
  const noeud = svg('svg', { class: 'horloge-cadran', viewBox: '0 0 200 200', 'aria-hidden': 'true' },
    svg('circle', { class: 'cadran-fond', cx: 100, cy: 100, r: 96 }), ...graduations, ...Object.values(aiguilles));
  return { noeud, regler(angles) {
    for (const [nom, aiguille] of Object.entries(aiguilles)) aiguille.setAttribute('transform', `rotate(${angles[nom]} 100 100)`);
  } };
}
