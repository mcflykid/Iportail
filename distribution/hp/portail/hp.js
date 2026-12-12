import { equiperFenetre, restaurerFenetre, actionBarre, equiperBarreApp, el, jsonGet, svg } from '/app/socle.js';

const SEUIL_BAS = 15;
const nombre = new Intl.NumberFormat('fr-FR');
const jourCourt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const niveau = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
const mot = (v) => typeof v === 'string' && v.trim() ? v : null;

// Traduit les mesures en un état unique : [ton, titre, conseil].
function resumer(lire, encreLue) {
  const etat = mot(lire('État'));
  if (lire('Connexion') === 'Hors ligne') return ['veille', 'En veille ou éteinte', null];
  if (etat === 'Arrêtée' && lire('Papier') === 'Bourrage') return ['erreur', 'Bourrage papier', 'Retirez la feuille coincée, puis actualisez.'];
  if ((etat === 'Arrêtée' && lire('Bac')) || etat === 'Papier requis') return ['erreur', 'Papier requis', 'Ajoutez du papier dans le bac, puis actualisez.'];
  if (etat === 'Arrêtée') return ['erreur', 'Erreur', mot(lire('Motif')) ?? 'Regardez l’écran ou les voyants de l’imprimante.'];
  if (etat === 'Au repos') return ['prete', 'Prête', null];
  if (etat === 'En veille') return ['veille', 'En veille', null];
  if (etat === 'Impression') return ['occupee', 'Impression en cours', null];
  if (etat && !['Inconnu', 'État non communiqué'].includes(etat)) return ['occupee', etat + '…', null];
  if (lire('Connexion') === 'En ligne' || encreLue) return ['veille', 'Imprimante joignable', null];
  return ['veille', 'État inconnu', null];
}

const dessinImprimante = () => svg('svg', { class: 'hp-dessin', viewBox: '0 0 160 116', 'aria-hidden': 'true' },
  svg('path', { class: 'hp-papier', d: 'M40 8h80l6 34H34z' }),
  svg('rect', { class: 'hp-coque', x: 12, y: 38, width: 136, height: 52, rx: 14 }),
  svg('circle', { class: 'hp-voyant', cx: 130, cy: 62, r: 4 }),
  svg('rect', { class: 'hp-fente', x: 36, y: 68, width: 76, height: 8, rx: 4 }),
  svg('path', { class: 'hp-papier', d: 'M40 74h68l10 34H30z' }),
  svg('path', { class: 'hp-lignes', d: 'M48 86h50M45 95h56' }));

const CORPS = 'M12 38a10 10 0 0 1 10-10h56a10 10 0 0 1 10 10v102a12 12 0 0 1-12 12H24a12 12 0 0 1-12-12z';

// Cartouche remplie à hauteur du niveau. La tricolore est une seule cartouche : trois bandes, un seul niveau.
function cartouche(nom, valeur, teintes) {
  const id = 'hp-decoupe-' + teintes[0];
  const h = 112 * (valeur ?? 0) / 100;
  const largeur = 76 / teintes.length;
  const bas = valeur !== null && valeur <= SEUIL_BAS;
  const dessin = svg('svg', { viewBox: '0 0 100 160', 'aria-hidden': 'true' },
    svg('clipPath', { id }, svg('path', { d: CORPS })),
    svg('rect', { class: 'hp-bouchon', x: 30, y: 8, width: 40, height: 22, rx: 6 }),
    svg('g', { 'clip-path': `url(#${id})` },
      svg('rect', { class: 'hp-vide', width: 100, height: 160 }),
      ...(valeur === null ? [] : teintes.map((teinte, i) => svg('rect', { class: 'hp-teinte-' + teinte, x: 12 + i * largeur, y: 152 - h, width: largeur, height: h })))),
    svg('path', { class: 'hp-contour', d: CORPS }));
  return el('section', { classe: 'hp-carte hp-encre' + (bas ? ' hp-bas' : ''), role: 'meter', 'aria-label': 'Encre ' + nom.toLowerCase(),
    'aria-valuemin': '0', 'aria-valuemax': '100', ...(valeur === null ? { 'aria-valuetext': 'Niveau inconnu' } : { 'aria-valuenow': String(valeur) }) },
    dessin, el('strong', { texte: valeur === null ? '—' : `${valeur} %` }), el('span', { texte: bas ? `${nom} · bientôt vide` : nom }));
}

// Courbe des niveaux : l'axe horizontal suit les dates réelles, un jour sans relevé reste un écart.
function courbe(points) {
  const titre = el('div', { classe: 'hp-titre' }, el('h2', { texte: 'Encre sur 90 jours' }));
  if (points.length < 2) return [titre, el('p', { texte: 'La courbe apparaîtra après deux jours de relevés.' })];
  const temps = points.map((p) => Date.parse(p.jour));
  const x = (i) => ((temps[i] - temps[0]) / (temps.at(-1) - temps[0] || 1) * 300).toFixed(1);
  const trace = (cle) => points.flatMap((p, i) => p[cle] === null ? [] : [`${x(i)},${(92 - p[cle] * .88).toFixed(1)}`]).join(' ');
  const evolution = (nom, cle) => {
    const connus = points.filter((p) => p[cle] !== null);
    return connus.length ? `${nom} de ${connus[0][cle]} à ${connus.at(-1)[cle]} %` : `${nom} inconnu`;
  };
  titre.append(el('small', {}, el('span', { classe: 'hp-legende-noir', texte: 'Noir' }), el('span', { classe: 'hp-legende-couleur', texte: 'Couleur' })));
  return [titre, svg('svg', { viewBox: '0 0 300 96', preserveAspectRatio: 'none', role: 'img',
    'aria-label': `Depuis le ${jourCourt.format(temps[0])} : ${evolution('noir', 'noir')}, ${evolution('couleur', 'couleur')}.` },
  svg('path', { class: 'hp-seuil', d: `M0 ${92 - SEUIL_BAS * .88}h300` }),
  svg('polyline', { class: 'hp-trace-noir', points: trace('noir') }),
  svg('polyline', { class: 'hp-trace-couleur', points: trace('couleur') }))];
}

function feuille(href) {
  if (!document.querySelector(`link[href="${href}"]`)) document.head.append(el('link', { rel: 'stylesheet', href }));
}

export async function ouvrirHP({ autorise = () => document.body.classList.contains('session-ouverte'), source } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('hp')) return document.querySelector('.hp-fenetre[open]');
  feuille('/app/modules/hp/hp.css');
  const origine = source ?? document.activeElement;

  let lecture;
  const titre = el('h1', { texte: 'Imprimante' });
  const etat = el('h2', { texte: 'Connexion…' });
  const releve = el('p', { role: 'status', texte: '' });
  const principale = el('section', { classe: 'hp-carte hp-etat', 'data-ton': 'veille' }, dessinImprimante(), el('div', {}, etat, releve));
  const alerte = el('p', { classe: 'hp-alerte', role: 'status', hidden: true });
  const avertissementPapier = el('p', { classe: 'hp-alerte', 'data-ton': 'attention', role: 'status', hidden: true });
  const alertes = el('div', { classe: 'hp-alertes', hidden: true }, alerte, avertissementPapier);
  const encres = el('div', { classe: 'hp-encres' });
  const historique = el('section', { classe: 'hp-carte hp-historique' });
  const resume = el('span', { texte: '' });
  const rangee = el('button', { type: 'button', classe: 'hp-carte hp-rangee', onclick: () => montrer(true) }, el('span', { texte: 'Avancé' }), resume);
  const accueil = el('div', { classe: 'hp-accueil' }, principale, alertes, encres, historique, rangee);
  const faits = el('dl', { classe: 'hp-carte hp-faits' });
  const avance = el('div', { classe: 'hp-avance', hidden: true }, faits,
    el('a', { classe: 'hp-carte hp-lien', href: '/admin/api/prive/hp/dashboard', target: '_blank', rel: 'noopener noreferrer',
      texte: 'Ouvrir la page de l’imprimante' }),
    el('p', { texte: 'Adresse, micrologiciel et journaux se trouvent sur la page servie par l’imprimante.' }));

  const retour = el('button', { type: 'button', classe: 'hp-rond verre-reflet', 'aria-label': 'Fermer l’imprimante',
    onclick: () => avance.hidden ? dialogue.close() : montrer(false) }, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: 'M15 5l-7 7 7 7' })));
  const maj = actionBarre('Actualiser l’imprimante', 'actualiser', () => void actualiser(), 'hp-rond verre-reflet');
  const barre = equiperBarreApp(el('header', { classe: 'hp-barre' }), { titre, debut: [retour], fin: [maj] });
  const dialogue = el('dialog', { classe: 'hp-fenetre', 'aria-label': 'Imprimante' }, barre, el('main', { classe: 'hp-contenu' }, accueil, avance));

  function montrer(technique) {
    accueil.hidden = technique;
    avance.hidden = !technique;
    maj.hidden = technique;
    titre.textContent = technique ? 'Avancé' : 'Imprimante';
    retour.setAttribute('aria-label', technique ? 'Revenir à l’imprimante' : 'Fermer l’imprimante');
    (technique ? retour : rangee).focus();
  }

  function afficher(valeurs, { demo, erreur } = {}) {
    const lire = (libelle) => valeurs.find((v) => v.libelle === libelle)?.valeur;
    const noir = niveau(lire('Encre N.'));
    const couleur = niveau(lire('Encre coul'));
    const heure = mot(lire('Dernier relevé'));
    const [ton, libelle, conseil] = erreur ? ['erreur', 'Lecture impossible', 'Le portail n’a pas pu lire l’imprimante. Actualisez dans un instant.'] : resumer(lire, !heure && (noir !== null || couleur !== null));
    const basses = [noir !== null && noir <= SEUIL_BAS && 'noire', couleur !== null && couleur <= SEUIL_BAS && 'couleur'].filter(Boolean);
    principale.dataset.ton = ton;
    etat.textContent = libelle;
    releve.textContent = demo ? 'Données de démonstration' : heure ? `Dernier relevé à ${heure}` : erreur ? '' : 'Relevé à l’instant';
    alerte.textContent = conseil ?? (basses.length ? `Cartouche ${basses.join(' et ')} presque vide : prévoyez la suivante.`
      : lire('Consommables') ? `Consommables : ${String(lire('Consommables')).toLowerCase()}.` : '');
    alerte.hidden = !alerte.textContent;
    alerte.dataset.ton = conseil ? 'erreur' : 'attention';
    avertissementPapier.textContent = mot(lire('Avertissement papier')) ?? '';
    avertissementPapier.hidden = !avertissementPapier.textContent;
    alertes.hidden = alerte.hidden && avertissementPapier.hidden;
    encres.replaceChildren(cartouche('Noir', noir, ['noir']), cartouche('Couleur', couleur, ['cyan', 'magenta', 'jaune']));
    const pages = Number.isSafeInteger(lire('Impressions')) ? nombre.format(lire('Impressions')) : null;
    const connexion = erreur ? '—' : mot(lire('Connexion')) ?? '—';
    resume.textContent = pages ? `${connexion} · ${pages} pages` : connexion;
    faits.replaceChildren(...[['Modèle', mot(lire('Modèle'))], ['Connexion', connexion], ['Pages imprimées', pages], ['Dernier relevé', heure]]
      .map(([nom, valeur]) => el('div', {}, el('dt', { texte: nom }), el('dd', { texte: valeur ?? '—' }))));
  }

  async function actualiser() {
    lecture?.abort();
    const requete = new AbortController(); lecture = requete;
    const actif = () => !requete.signal.aborted && dialogue.open && autorise();
    releve.textContent = 'Actualisation…';
    try {
      const service = await jsonGet('/admin/api/prive/service/imprimante', { signal: requete.signal });
      if (actif()) afficher(Array.isArray(service.valeurs) ? service.valeurs : [], service);
    } catch {
      if (actif()) afficher([], { erreur: true });
    }
    // La courbe est lue après les niveaux : le relevé qui précède vient d'ajouter le point du jour.
    try {
      const reponse = await jsonGet('/admin/api/prive/hp/historique', { signal: requete.signal });
      if (actif()) historique.replaceChildren(...courbe(Array.isArray(reponse.historique) ? reponse.historique : []));
    } catch {
      if (actif()) historique.replaceChildren(el('p', { texte: 'Historique indisponible.' }));
    }
  }

  document.body.append(dialogue);
  dialogue.addEventListener('close', () => { lecture?.abort(); dialogue.remove(); }, { once: true });
  equiperFenetre(dialogue, barre, { id: 'hp', titre: 'Imprimante', systeme: 'hp', privee: true, autorise, source: origine });
  dialogue.showModal();
  void actualiser();
  return dialogue;
}
