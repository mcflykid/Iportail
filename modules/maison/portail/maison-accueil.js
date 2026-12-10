// Résumé en tête de l’écran Maison : lumières, lampes injoignables, électricité et activité.
// Lecture seule : les puces mènent à la lampe, à l’onglet ou au journal concerné.
import { el, svg } from '/app/socle.js';
import { resumeAccueil } from './maison-accueil-modele.js';

const PICTOS = {
  lumieres: ['M9.5 18h5', 'M10.5 21h3', 'M12 3a6 6 0 0 0-4 10.5c.8.8 1.2 1.7 1.2 2.5h5.6c0-.8.4-1.7 1.2-2.5A6 6 0 0 0 12 3z'],
  injoignables: ['M12 3l10 18H2z', 'M12 10v5', 'M12 18h.01'],
  energie: ['M13 2 5 14h6l-1 8 8-12h-6z'],
  activite: ['M12 7v5l3 2', 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z'],
};

export function creerResume({ voirInjoignable, ouvrirElectricite, ouvrirActivite }) {
  const actions = { injoignables: voirInjoignable, energie: ouvrirElectricite, activite: ouvrirActivite };
  const puces = new Map(resumeAccueil().map(({ id, titre }) => {
    const nom = el('strong', { texte: titre });
    const etat = el('small');
    const action = actions[id];
    const noeud = el(action ? 'button' : 'div', { classe: 'maison-puce verre-reflet', 'data-puce': id },
      el('span', { classe: 'maison-puce-picto' }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, PICTOS[id].map((d) => svg('path', { d })))),
      el('span', { classe: 'maison-puce-texte' }, nom, etat));
    if (action) {
      noeud.type = 'button';
      noeud.addEventListener('click', () => action(noeud));
    }
    return [id, { noeud, nom, etat }];
  }));
  const noeud = el('div', { classe: 'maison-resume', role: 'group', 'aria-label': 'Résumé de la maison' }, [...puces.values()].map((p) => p.noeud));

  // Remplace le texte seulement s’il change : le focus et la lecture d’écran ne sont pas dérangés.
  const ecrire = (cible, valeur) => { if (cible.textContent !== valeur) cible.textContent = valeur; };
  function actualiser(donnees = {}) {
    for (const { id, titre, etat, alerte, masquee } of resumeAccueil(donnees)) {
      const puce = puces.get(id);
      ecrire(puce.nom, titre);
      ecrire(puce.etat, etat);
      puce.noeud.classList.toggle('alerte', alerte);
      puce.noeud.hidden = Boolean(masquee);
    }
  }
  actualiser();
  return { noeud, actualiser };
}
