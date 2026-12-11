// Briques communes des apps qui suivent une machine : onglets flottants, cartes, courbes, disques et fiche.
// Chaque app alimente ses propres séries.
import { el } from './dom.js';
import { barreCapacite, miniCourbe } from './visualisation.js';
export { creerHistorique, creerHistoriqueMachine } from './historique-courbes.js';

export function feuilleMachine() {
  if (!document.querySelector('link[href="/app/vues-machine.css"]')) document.head.append(el('link', { rel: 'stylesheet', href: '/app/vues-machine.css' }));
}

// Onglets : rôles et flèches du clavier. Les boutons sont gardés d’un rendu à l’autre pour ne pas perdre le focus.
export function creerOnglets(libelle, choisir) {
  const noeud = el('nav', { classe: 'vm-onglets verre-reflet', role: 'tablist', 'aria-label': libelle });
  let liste = [];
  function suivre(rubriques, active) {
    if (rubriques.map((r) => r.id).join() !== liste.map((r) => r.id).join()) {
      liste = rubriques;
      noeud.replaceChildren(...liste.map(({ id, libelle: texte, icone }) => {
        const b = el('button', { type: 'button', role: 'tab', 'data-rubrique': id }, icone, el('span', { texte }));
        b.addEventListener('click', () => choisir(id));
        b.addEventListener('keydown', (e) => {
          const i = liste.findIndex((r) => r.id === id), n = liste.length;
          const cible = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
          if (cible === undefined) return;
          e.preventDefault();
          choisir(liste[cible].id);
          noeud.children[cible].focus();
        });
        return b;
      }));
    }
    for (const b of noeud.children) {
      const actif = b.dataset.rubrique === active;
      b.setAttribute('aria-selected', String(actif));
      b.tabIndex = actif ? 0 : -1;
    }
  }
  return { noeud, suivre };
}

export const carte = (classe, titre, ...contenu) => el('section', { classe: 'vm-carte verre-reflet ' + classe },
  titre ? el('h2', { texte: titre }) : null, ...contenu);
export const vide = (texte) => el('p', { classe: 'vm-vide', texte });
export const point = (ton, texte) => el('span', { classe: 'vm-point', 'data-ton': ton ?? 'inconnu', texte });
export const ligne = (nom, valeur, precision) => el('div', { classe: 'vm-ligne' },
  el('dt', {}, nom, precision ? el('small', { texte: precision }) : null), el('dd', {}, valeur ?? 'Non disponible'));
export const lignes = (...elements) => el('dl', { classe: 'vm-lignes' }, ...elements);

// L’absence de réponse prime sur les dernières mesures. Une mesure manquante n’est pas un état d’appareil.
export function etatAppareil({ repond, horsLigne = false, causes = [], veille, occupation, texte }) {
  if (!repond) return { ton: 'inconnu', titre: horsLigne ? 'Hors ligne' : 'Inconnu', texte };
  if (causes.length) return {
    ton: causes.some((c) => c.ton === 'erreur') ? 'erreur' : 'attention', titre: 'Erreur', causes,
  };
  if (veille) return { ton: 'attention', titre: 'En veille', texte: veille };
  if (occupation) return { ton: 'attention', titre: 'Occupé', texte: occupation };
  return { ton: 'ok', titre: 'Prêt' };
}

// Bandeau d’état : le mot d’abord, la couleur ensuite ; chaque cause mène à sa rubrique.
export function bandeau({ ton, titre, texte, causes = [] }, aller) {
  if (ton === 'ok') return null;
  return el('section', { classe: 'vm-etat verre-reflet', 'data-ton': ton, 'aria-label': 'État général' },
    el('span', { classe: 'vm-pastille', 'aria-hidden': 'true', texte: ton === 'inconnu' ? '?' : '!' }),
    el('div', {}, el('h2', { texte: titre }),
      causes.length ? el('ul', {}, causes.slice(0, 3).map((c) => el('li', {}, c.rubrique
        ? el('button', { type: 'button', 'data-cle': 'cause-' + c.id, texte: c.texte, onclick: () => aller(c.rubrique) })
        : c.texte))) : el('p', { texte })));
}

const QUAND = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

const DATE = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });

// Tuile « grand chiffre et courbe » ; un bouton quand elle mène à une rubrique.
export function tuileCourbe({ nom, valeur, aide, points, max, pas, dateLongue, action, classe = '', messageVide = 'Courbe disponible dans quelques minutes' }) {
  let courbe;
  if (points.length > 1) {
    courbe = miniCourbe(points.map((p) => p.valeur), {
      libelle: nom, min: 0, max, formater: (v) => String(Math.round(v)), pas, dates: pas ? points.map((p) => p.date) : undefined,
    });
    courbe.setAttribute('preserveAspectRatio', 'none');
    courbe.setAttribute('aria-hidden', 'true');
  }
  const contenu = [el('span', { classe: 'vm-nom', texte: nom }), el('strong', { texte: valeur ?? 'Non disponible' }), courbe,
    el('small', { texte: [aide, courbe ? 'depuis ' + (dateLongue ? DATE : QUAND).format(points[0].date) : messageVide].filter(Boolean).join(' · ') })];
  return action
    ? el('button', { type: 'button', classe: 'vm-carte vm-tuile verre-reflet ' + classe, 'data-cle': 'tuile-' + nom, onclick: action }, ...contenu)
    : el('div', { classe: 'vm-carte vm-tuile verre-reflet ' + classe }, ...contenu);
}

export function volume({ nom, part, occupation, detail, seuils, action }) {
  const contenu = [el('span', { classe: 'vm-volume-tete' }, el('strong', { texte: nom }), el('span', { texte: occupation })),
    part === null ? null : barreCapacite(part, { libelle: nom, texte: occupation, seuils }), el('small', { texte: detail })];
  return action ? el('button', { type: 'button', classe: 'vm-volume', 'data-cle': 'volume-' + nom, onclick: (e) => { e.currentTarget.focus(); action(); } }, ...contenu)
    : el('div', { classe: 'vm-volume' }, ...contenu);
}

// Disques en façade : un bouton par disque, la fiche dit le reste.
export function disques(libelle, liste) {
  return el('ul', { classe: 'vm-disques', 'aria-label': libelle }, liste.map((d) => el('li', {},
    el('button', { type: 'button', classe: 'vm-disque', 'data-ton': d.ton ?? 'inconnu', 'data-cle': d.cle, 'aria-haspopup': 'dialog',
      // Safari ne donne pas le focus à un bouton cliqué : sans lui, la fiche ne saurait pas où le rendre.
      onclick: (e) => { e.currentTarget.focus(); d.ouvrir(); } },
      el('strong', { texte: d.nom }), el('span', { texte: d.etat }), el('span', { texte: d.temperature })))));
}

// Fiche : dialogue natif (Échap, focus piégé), fermée aussi d’un appui à côté ; le focus revient au bouton d’origine.
export function ouvrirFiche(parent, titre, contenu) {
  const origine = document.activeElement?.dataset?.cle;
  const fiche = el('dialog', { classe: 'vm-fiche', 'aria-label': titre, closedby: 'any' });
  fiche.append(el('header', {}, el('h2', { texte: titre }),
    el('button', { type: 'button', classe: 'verre-reflet', 'aria-label': 'Fermer la fiche', autofocus: true, texte: '×', onclick: () => fiche.close() })), ...contenu.filter(Boolean));
  // Safari ignore closedby : même fermeture d’un appui à côté, sans fermer sur un appui dans la marge de la fiche.
  if (!('closedBy' in HTMLDialogElement.prototype)) fiche.addEventListener('click', (e) => {
    const r = fiche.getBoundingClientRect();
    if (e.target === fiche && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) fiche.close();
  });
  fiche.addEventListener('close', () => {
    fiche.remove();
    if (origine) parent.querySelector(`[data-cle="${CSS.escape(origine)}"]`)?.focus();
  }, { once: true });
  parent.append(fiche);
  fiche.showModal();
  return fiche;
}
