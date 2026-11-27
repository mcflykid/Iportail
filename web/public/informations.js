// Navigation et contenu public communs aux Réglages administrateur et visiteur.
import { el, jsonGet } from './dom.js';

const RUBRIQUES = [
  ['confidentialite', 'Confidentialité'], ['conditions', 'Conditions d’utilisation'], ['cookies', 'Cookies'],
];
let lecture;

function bloc([balise, morceaux]) {
  return el(balise === 'h2' ? 'h2' : 'p', {}, morceaux.map((m) => {
    if (typeof m === 'string') return el('span', { texte: m });
    return typeof m.href === 'string' && /^(https:\/\/|mailto:)[^\s<>"']+$/.test(m.href)
      ? el('a', { href: m.href, texte: m.text, rel: 'noopener noreferrer', target: '_blank' })
      : el('span', { texte: m.text });
  }));
}

const pied = () => el('footer', { classe: 'informations-pied', texte: '© Iportail' });
const grandTitre = (texte) => el('h1', { classe: 'informations-grand-titre', tabindex: '-1', texte });

export function contenuInformations(page, { retour, parent } = {}) {
  const titre = el('div', { classe: 'informations-titre-barre', tabindex: '-1' });
  const corps = el('div', { classe: 'informations-defilement' });
  const boutonRetour = el('button', { type: 'button', classe: 'informations-retour', onclick: revenir });
  const zone = el('section', { classe: 'informations-panneau' },
    el('header', { classe: 'informations-barre' }, boutonRetour, titre), corps);
  const pile = [];
  let courante = { titre: page === 'credits' ? 'Crédits' : 'Mentions légales',
    contenu: el('p', { role: 'status', texte: 'Chargement…' }) };

  function afficher() {
    const precedent = pile.at(-1)?.page.titre ?? parent;
    boutonRetour.hidden = !precedent;
    if (precedent) boutonRetour.setAttribute('aria-label', 'Retour à ' + precedent);
    titre.textContent = courante.titre;
    corps.replaceChildren(courante.contenu);
    corps.scrollTop = 0;
  }

  function ouvrir(nouvelle, origine) {
    pile.push({ page: courante, origine, defilement: corps.scrollTop });
    courante = nouvelle;
    afficher();
    (courante.contenu.querySelector('.informations-grand-titre') || titre).focus({ preventScroll: true });
  }

  function revenir() {
    const precedent = pile.pop();
    if (!precedent) { retour?.(); return; }
    courante = precedent.page;
    afficher();
    corps.scrollTop = precedent.defilement;
    precedent.origine.focus({ preventScroll: true });
  }

  function ligne(id, libelle, destination) {
    const bouton = el('button', { type: 'button', classe: 'informations-ligne',
      'data-destination': id, onclick: () => ouvrir(destination(), bouton) },
    el('span', { texte: libelle }));
    return bouton;
  }

  function documentLegal(titreBarre, d) {
    return { titre: titreBarre, contenu: el('article', { classe: 'informations-document' },
      grandTitre(d.title), d.date && el('p', { classe: 'informations-date', texte: d.date }), d.blocks.map(bloc), pied()) };
  }

  function credits(d) {
    const licence = ligne('licence', 'Lire le texte des licences', () => ({
      titre: 'Licence', contenu: el('article', { classe: 'informations-document' }, grandTitre('Licence'),
        el('pre', { texte: d.licencePolices }), pied()),
    }));
    return { titre: 'Crédits', contenu: el('article', { classe: 'informations-document' }, grandTitre('Licences et crédits'),
      d.credits?.map(({ titre, texte, licence: libelle }, i) => {
        const licencePolices = i === 0 && Boolean(d.licencePolices);
        return el('section', { classe: 'informations-credit' }, el('h2', { texte: titre }),
          (libelle || licencePolices) && el('p', { classe: 'informations-date', texte: libelle || 'Bitstream Vera et Arev' }),
          el('p', { texte }), licencePolices && licence);
      }), d.avisAtelier && ligne('credits-atelier3d', 'Imprimante 3D · composants et licences', () => ({
        titre: 'Crédits de l’imprimante 3D', contenu: el('article', { classe: 'informations-document' },
          grandTitre('Composants de l’atelier'), el('pre', { texte: d.avisAtelier }), pied()),
      })), pied()) };
  }

  afficher();
  lecture ??= jsonGet('/api/mentions-legales').catch(() => { lecture = null; });
  lecture.then((d) => {
    if (!d) {
      courante.contenu = el('p', { role: 'status', texte: 'Texte indisponible pour le moment.' });
    } else if (page === 'credits') {
      courante = credits(d);
    } else {
      courante.contenu = el('nav', { classe: 'informations-rubriques', 'aria-label': 'Rubriques des mentions légales' },
        RUBRIQUES.filter(([id]) => d[id]).map(([id, libelle]) => ligne(id, libelle, () => documentLegal(libelle, d[id]))),
        Array.isArray(d.credits) && ligne('credits', 'Licences et crédits', () => credits(d)));
    }
    afficher();
  });
  return zone;
}

// Décision du propriétaire (24 novembre 2026) : plus de bouton « ? » sur l'écran ; les mentions légales sont dans Réglages > Général > Informations > Mentions légales (aussi en mode visiteur).
