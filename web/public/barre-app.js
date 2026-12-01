// Barre d’app commune (docs/direction-artistique.md, « Barre d’app ») : 56 px, titre centré semi-gras,
// début (retour) à gauche, actions en icônes à droite, à la couleur d’accent de l’app.
// Les apps gardent leur propre balisage : equiperBarreApp range les nœuds dans la grille commune (apps-apparence.css).
import { el, svg } from './dom.js';

const TRACES = {
  actualiser: ['M20 12a8 8 0 1 1-2.34-5.66', 'M20 4v4.5h-4.5'],
  externe: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
};

export function iconeBarre(nom) {
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: 'barre-app-icone' },
    (TRACES[nom] ?? TRACES.actualiser).map((d) => svg('path', { d })));
}

// Bouton d’action de la barre : pictogramme seul, libellé accessible et infobulle identiques.
export function actionBarre(nom, icone, onclick, classe = '') {
  return el('button', { type: 'button', classe: ('barre-app-action ' + classe).trim(), 'aria-label': nom, title: nom, onclick },
    typeof icone === 'string' ? iconeBarre(icone) : icone);
}

// Donne à une barre existante la forme commune. titre : nœud du titre (h1) ; centre : à défaut de titre, le contrôle central
// (segments du Calendrier) ; debut, fin : nœuds à placer de part et d’autre. Un nœud absent est ignoré.
// Tout pictogramme seul (bouton ou lien sans texte visible) reçoit une infobulle égale à son libellé ; ceux de fin deviennent des actions.
export function equiperBarreApp(barre, { titre, centre, debut = [], fin = [] } = {}) {
  if (!barre) return barre;
  barre.classList.add('barre-app');
  const gauche = barre.querySelector(':scope > .barre-app-debut') ?? el('div', { classe: 'barre-app-debut' });
  const droite = barre.querySelector(':scope > .barre-app-fin') ?? el('div', { classe: 'barre-app-fin' });
  gauche.append(...debut.filter(Boolean));
  droite.append(...fin.filter(Boolean));
  const milieu = titre ?? centre;
  titre?.classList.add('barre-app-titre');
  if (!titre) centre?.classList.add('barre-app-centre');
  // Ordre du document = ordre de tabulation : début, milieu, fin.
  barre.prepend(gauche);
  if (milieu) gauche.after(milieu);
  (milieu ?? gauche).after(droite);
  for (const a of droite.querySelectorAll('button, a')) a.classList.add('barre-app-action');
  for (const a of barre.querySelectorAll('button, a')) {
    const nom = a.getAttribute('aria-label');
    if (nom && !a.title && !a.textContent.trim()) a.title = nom;
  }
  return barre;
}
