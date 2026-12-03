// Onglet Accueil de Maison : bandeau de résumé, scènes, pièces, énergie récente et dernière activité.
// Lecture seule : les capsules et les pièces ouvrent un onglet, les scènes gardent leurs commandes existantes.
import { el, svg } from '/app/dom.js';
import { derniersEvenements, piecesAccueil, resumeAccueil, serieAccueil } from './maison-accueil-modele.js';

const PICTOS = {
  'Lumières': ['M9.5 18h5', 'M10.5 21h3', 'M12 3a6 6 0 0 0-4 10.5c.8.8 1.2 1.7 1.2 2.5h5.6c0-.8.4-1.7 1.2-2.5A6 6 0 0 0 12 3z'],
  'Énergie': ['M13 2 5 14h6l-1 8 8-12h-6z'],
  'Caméras': ['M3 7h12v10H3z', 'M15 10.5l6-3.5v10l-6-3.5'],
  'Activité': ['M12 7v5l3 2', 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z'],
  'Appareils': ['M3 5h18v11H3z', 'M8 20h8', 'M12 16v4'],
};
const PICTOS_EVENEMENT = { lumieres: 'Lumières', cameras: 'Caméras', appareils: 'Appareils' };
const QUALITES = { mesure: 'Mesuré', estime: 'Heure estimée', absent: 'Relevé absent' };
const kwh = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const picto = (nom) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, (PICTOS[nom] ?? PICTOS['Appareils']).map((d) => svg('path', { d })));

// Remplace le texte seulement s’il change : le focus et la lecture d’écran ne sont pas dérangés.
function texte(noeud, valeur) { if (noeud.textContent !== valeur) noeud.textContent = valeur; }
function attribut(noeud, nom, valeur) {
  if (valeur === null) { if (noeud.hasAttribute(nom)) noeud.removeAttribute(nom); }
  else if (noeud.getAttribute(nom) !== valeur) noeud.setAttribute(nom, valeur);
}

export function creerAccueil({ ouvrir, choisirPiece, icone, scenes, tuiles }) {
  const capsules = new Map(resumeAccueil().map(({ vue }) => {
    const etat = el('small');
    const bouton = el('button', { type: 'button', classe: 'maison-capsule', 'data-vue': vue, onclick: () => ouvrir(vue) },
      el('span', { classe: 'maison-capsule-picto' }, picto(vue)),
      el('span', { classe: 'maison-capsule-texte' }, el('strong', { texte: vue }), etat));
    return [vue, { bouton, etat }];
  }));
  const bandeau = el('nav', { classe: 'maison-resume', 'aria-label': 'Résumé de la maison' }, [...capsules.values()].map((c) => c.bouton));

  const bloc = (titre, ...enfants) => el('section', { classe: 'maison-accueil-bloc', 'aria-label': titre }, el('h2', { texte: titre }), ...enfants);
  const grillePieces = el('div', { classe: 'maison-accueil-pieces' });
  const videPieces = el('p', { classe: 'maison-accueil-vide', texte: 'Chargement des pièces…' });
  const graphique = svg('svg', { class: 'maison-accueil-graphique', viewBox: '0 0 140 60', preserveAspectRatio: 'none', role: 'img' });
  const joursGraphique = el('div', { classe: 'maison-accueil-jours', 'aria-hidden': 'true' });
  const videEnergie = el('p', { classe: 'maison-accueil-vide', texte: 'Chargement des relevés…' });
  const listeActivite = el('ul', { classe: 'maison-accueil-activite' });
  const videActivite = el('p', { classe: 'maison-accueil-vide', texte: 'Chargement de l’activité…' });
  const blocScenes = bloc('Scènes', scenes);

  const noeud = el('div', { classe: 'maison-accueil' }, bandeau,
    tuiles,
    el('div', { classe: 'maison-accueil-milieu' }, blocScenes, bloc('Pièces', grillePieces, videPieces)),
    el('div', { classe: 'maison-accueil-bas' },
      bloc('Énergie · 7 jours', el('div', { classe: 'maison-accueil-energie' }, graphique, joursGraphique), videEnergie),
      bloc('Dernière activité', listeActivite, videActivite)));

  let signaturePieces, signatureSerie, signatureActivite;

  function actualiserPieces(groupes) {
    const pieces = Array.isArray(groupes) ? piecesAccueil(groupes) : [];
    const signature = JSON.stringify([groupes === undefined, groupes === null, pieces]);
    if (signature === signaturePieces) return;
    signaturePieces = signature;
    const pieceFocalisee = grillePieces.contains(document.activeElement) ? document.activeElement.dataset.piece : undefined;
    const boutons = pieces.map(({ nom, etat, alerte, allumees }) => el('button', {
      type: 'button', classe: 'maison-accueil-piece' + (allumees ? ' allumee' : '') + (alerte ? ' alerte' : ''), 'aria-label': `${nom} : ${etat}. Ouvrir dans Lumières`,
      'data-piece': nom,
      onclick: () => choisirPiece(nom),
    }, el('span', { classe: 'maison-accueil-piece-picto' }, icone(nom)),
    el('span', { classe: 'maison-capsule-texte' }, el('strong', { texte: nom }), el('small', { texte: etat }))));
    grillePieces.replaceChildren(...boutons);
    if (pieceFocalisee !== undefined) {
      const retour = boutons.find((bouton) => bouton.dataset.piece === pieceFocalisee) ?? boutons[0] ?? capsules.get('Lumières').bouton;
      retour.focus({ preventScroll: true });
    }
    videPieces.hidden = pieces.length > 0;
    texte(videPieces, groupes === undefined ? 'Chargement des pièces…' : groupes === null ? 'Lumières indisponibles.' : 'Aucune pièce : reliez des lumières dans les réglages.');
  }

  function actualiserEnergie(enedis, maintenant) {
    const serie = serieAccueil(enedis, maintenant);
    const signature = JSON.stringify([enedis === undefined, serie]);
    if (signature === signatureSerie) return;
    signatureSerie = signature;
    const mesures = serie.filter((j) => j.wh !== null);
    const max = Math.max(1, ...mesures.map((j) => j.wh));
    const largeur = 140 / Math.max(1, serie.length);
    graphique.replaceChildren(...serie.flatMap(({ wh }, i) => wh === null ? [] : [svg('rect', {
      x: (i * largeur + largeur * 0.2).toFixed(2), width: (largeur * 0.6).toFixed(2),
      y: (60 - (wh / max) * 56).toFixed(2), height: ((wh / max) * 56).toFixed(2), rx: 1.5,
    })]));
    joursGraphique.replaceChildren(...serie.map(({ jour }) => el('span', { texte: jour })));
    graphique.setAttribute('aria-label', mesures.length
      ? 'Consommation quotidienne : ' + serie.map(({ jour, wh }) => `le ${jour}, ${wh === null ? 'relevé absent' : kwh.format(wh / 1000) + ' kWh'}`).join(' ; ')
      : 'Aucun relevé');
    graphique.parentElement.hidden = !mesures.length;
    videEnergie.hidden = mesures.length > 0;
    texte(videEnergie, enedis === undefined ? 'Chargement des relevés…' : 'Aucun relevé Linky pour l’instant.');
  }

  function actualiserActivite(evenements) {
    const derniers = derniersEvenements(evenements);
    const signature = JSON.stringify([evenements === undefined, evenements === null, derniers]);
    if (signature === signatureActivite) return;
    signatureActivite = signature;
    listeActivite.replaceChildren(...derniers.map(({ categorie, texte: phrase, qualite, heure }) =>
      el('li', { classe: 'maison-accueil-evenement' },
        el('span', { classe: 'maison-accueil-evenement-picto' }, picto(PICTOS_EVENEMENT[categorie])),
        el('span', { classe: 'maison-accueil-evenement-texte' }, el('span', { texte: phrase }),
          Object.hasOwn(QUALITES, qualite) ? el('small', { texte: QUALITES[qualite] }) : null),
        el('time', { texte: heure }))));
    videActivite.hidden = derniers.length > 0;
    texte(videActivite, evenements === undefined ? 'Chargement de l’activité…' : evenements === null
      ? 'Activité indisponible pour l’instant.' : 'Aucun événement relevé ces 14 derniers jours.');
  }

  function actualiser({ lampes, groupes, enedis, cameras, evenements, appareils, maintenant = Date.now() }) {
    for (const { vue, etat, alerte, detail } of resumeAccueil({ lampes, enedis, cameras, evenements, appareils, maintenant })) {
      const capsule = capsules.get(vue);
      texte(capsule.etat, etat);
      // Échec complet : capsule en erreur. Défaut partiel (une lampe injoignable) : simple signal, détail lu et en infobulle.
      capsule.bouton.classList.toggle('alerte', alerte && !detail);
      capsule.bouton.classList.toggle('signal', alerte && Boolean(detail));
      attribut(capsule.bouton, 'title', detail || null);
      attribut(capsule.bouton, 'aria-busy', etat === 'Chargement…' ? 'true' : null);
      attribut(capsule.bouton, 'aria-label', `${vue} : ${etat}${detail ? ', ' + detail : ''}. Ouvrir l’onglet`);
    }
    actualiserPieces(groupes);
    actualiserEnergie(enedis, maintenant);
    actualiserActivite(evenements);
  }

  return { noeud, actualiser, scenes: blocScenes };
}
