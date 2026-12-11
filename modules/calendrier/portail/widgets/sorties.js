import { el, iconeMono, jourCivil, vivant } from '/app/socle.js';

const MOIS_COURT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });

export function monter(noeud, w, it) {
  const liste = el('ul');
  const petit = it.w === 2, grand = it.h >= 4;
  const demo = el('span', { classe: 'media-demo', hidden: true, texte: 'Démonstration' });
  noeud.classList.add('sorties');
  noeud.append(el('header', {},
    el('h3', {}, iconeMono('sorties'), el('span', { texte: w.label || 'Sorties', title: w.label || 'Sorties' })), demo), liste);
  if (petit) noeud.classList.add('sorties-petit');
  if (grand) noeud.classList.add('sorties-semaine');
  noeud.append(el('button', { type: 'button', classe: 'sorties-ouvrir', 'data-ouvrir-module': 'calendrier',
    'aria-label': (w.label || 'Sorties') + ' · Ouvrir Calendrier' }));
  vivant(noeud, it.sourcesPrivees ? '/admin/api/prive/widget/sorties' : '/api/widget/sorties', (d) => {
    const aujourdHui = jourCivil(new Date(), 'Europe/Paris');
    const limite = new Date(aujourdHui + 'T12:00:00Z');
    limite.setUTCDate(limite.getUTCDate() + (it.h >= 6 ? 14 : 7));
    const elements = grand ? d.elements.filter((e) => e.date >= aujourdHui && e.date < limite.toISOString().slice(0, 10))
      : d.elements.slice(0, petit ? 1 : 3);
    const lignes = [];
    let dernierJour;
    for (const e of elements) {
      const dt = new Date(e.date + 'T12:00:00');
      if (grand && dernierJour !== e.date) lignes.push(el('li', { classe: 'sortie-jour', texte: `${MOIS_COURT.format(dt)} ${dt.getDate()}` }));
      dernierJour = e.date;
      lignes.push(el('li', { classe: 'sortie ' + e.type },
        grand ? null : el('div', { classe: 'quand' }, el('b', { texte: MOIS_COURT.format(dt) }), el('small', { texte: e.heure || String(dt.getDate()) })),
        el('span', { classe: 'trait' }),
        el('div', { classe: 'quoi' }, el('strong', { texte: e.titre, title: e.titre }), el('span', { texte: e.detail, title: e.detail }))));
    }
    liste.replaceChildren(...(lignes.length ? lignes : [el('li', { classe: 'sorties-vides', texte: 'Aucune sortie prévue' })]));
    demo.hidden = !d.demo || petit;
  });
}
