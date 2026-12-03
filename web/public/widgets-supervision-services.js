import { lireSource, surveillerSource } from './rafraichissement.js';
import { el, iconeMono, jsonGet } from './dom.js';
import { equiperFenetre } from './fenetres.js';
import { etat as etatVisuel } from './visualisation.js';

const CHEMIN = '/admin/api/prive/services-supervises';
const TITRE = 'Services surveillés';
const nombre = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const dateHeure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });
const ETAT = { ok: 'Disponible', panne: 'Indisponible' };
const etat = (service) => service.disponible ? 'ok' : 'panne';
const pourcent = (valeur) => nombre.format(valeur) + ' %';
const jour = 86_400_000;
const heure = 3_600_000;

function age(ms) {
  if (ms >= jour) return Math.floor(ms / jour) + ' j';
  if (ms >= heure) return Math.floor(ms / heure) + ' h';
  return Math.floor(ms / 60_000) + ' min';
}

function texteEtat(service) {
  return el('span', { classe: 'suivi-services-etat', 'data-etat': etat(service), texte: ETAT[etat(service)] });
}

function ligne(nom, valeur) {
  return el('div', {}, el('dt', { texte: nom }), el('dd', { texte: valeur }));
}

function creerHistorique(service) {
  const tableau = el('table', {}, el('caption', { texte: 'Observations par heure · heure de Paris' }),
    el('thead', {}, el('tr', {}, ['Heure', 'Réussis', 'Contrôles'].map((texte) => el('th', { scope: 'col', texte })))));
  const corps = el('tbody', {});
  const details = el('details', {}, el('summary', { texte: 'Relevés horaires' }), tableau);
  tableau.append(corps);
  details.addEventListener('toggle', () => {
    if (!details.open || corps.childNodes.length) return;
    corps.append(...service.historique.toReversed().map(({ date, reussites, observations }) => el('tr', {},
      el('th', { scope: 'row', texte: dateHeure.format(date) }), el('td', { texte: reussites }), el('td', { texte: observations }))));
  });
  return details;
}

function carteService(service) {
  const mesures = [
    ligne('Dernier contrôle', dateHeure.format(service.date)),
    Number.isFinite(service.tempsReponseMs) ? ligne('Réponse', nombre.format(service.tempsReponseMs) + ' ms') : null,
    Number.isFinite(service.disponibilite24h) ? ligne('Disponibilité 24 h', pourcent(service.disponibilite24h) + ' · ' + service.observations24h + ' obs.') : null,
    ligne('Disponibilité 7 j', pourcent(service.disponibilite7j) + ' · ' + service.observations7j + ' obs.'),
  ];
  const dernier = service.historique.at(-1).date;
  const parHeure = new Map(service.historique.map((p) => [p.date, p]));
  const frise = el('div', { classe: 'suivi-services-frise', 'aria-hidden': 'true' }, Array.from({ length: 24 }, (_, i) => {
    const date = dernier - (23 - i) * heure;
    const point = parHeure.get(date);
    const etat = !point ? 'absent' : point.reussites === point.observations ? 'ok' : point.reussites ? 'mixte' : 'panne';
    return el('span', { 'data-etat': etat,
      title: dateHeure.format(date) + (point ? ` · ${point.reussites}/${point.observations} réussis` : ' · Aucun relevé') });
  }));
  return el('article', { classe: 'suivi-services-fiche' },
    el('header', {}, el('h3', { texte: service.nom }), texteEtat(service)), el('dl', {}, mesures.filter(Boolean)),
    el('p', { classe: 'suivi-services-legende', texte: '24 h jusqu’au dernier contrôle · réussi, partiel, panne ou sans relevé' }),
    frise, creerHistorique(service));
}

function carteSauvegarde(sauvegarde) {
  return el('article', { classe: 'suivi-services-fiche' },
    el('header', {}, el('h3', { texte: sauvegarde.nom }),
      el('span', { classe: 'suivi-services-etat', 'data-etat': sauvegarde.ancienne ? 'mixte' : 'ok',
        texte: sauvegarde.ancienne ? 'Ancienne' : 'À jour' })),
    el('dl', {}, ligne('Dernière sauvegarde', dateHeure.format(sauvegarde.date)), ligne('Âge', age(sauvegarde.ageMs)),
      ligne('Délai prévu', sauvegarde.seuilJours + ' j'), ligne('Date du relevé', dateHeure.format(sauvegarde.observe))));
}

export function panneauServicesSupervises() {
  const corps = el('section', { classe: 'suivi-services-panneau', 'aria-label': 'Supervision' });
  const message = (texte) => el('p', { role: 'status', texte });
  const grille = (titre, elements) => el('section', {}, el('h2', { texte: titre }),
    el('div', { classe: 'suivi-services-grille' }, elements));
  const controle = new AbortController();
  const fermer = () => controle.abort();
  corps.append(message('Chargement de la supervision…'));
  jsonGet(CHEMIN, { signal: controle.signal }).then(({ services, sauvegardes }) => {
    const sections = [];
    if (services.length) sections.push(grille(TITRE, services.map(carteService)));
    if (sauvegardes.length) sections.push(grille('Sauvegardes', sauvegardes.map(carteSauvegarde)));
    corps.replaceChildren(...(sections.length ? sections : [message('Aucun contrôle ni sauvegarde relevés.')]));
  }).catch(() => {
    if (!controle.signal.aborted) corps.replaceChildren(message('Supervision indisponible.'));
  });
  return { corps, fermer };
}

let dialogueActif;
function ouvrirServices(source) {
  if (dialogueActif?.open || document.body.classList.contains('edition')) return;
  const { corps, fermer } = panneauServicesSupervises();
  const titre = el('h2', { id: 'suivi-services-titre', texte: 'Supervision' });
  const barre = el('header', { classe: 'suivi-services-barre' }, titre);
  const dialogue = el('dialog', { classe: 'suivi-services-detail', 'aria-labelledby': titre.id }, barre, corps);
  dialogueActif = dialogue;
  dialogue.addEventListener('close', () => { fermer(); dialogue.remove(); dialogueActif = null; }, { once: true });
  document.body.append(dialogue);
  equiperFenetre(dialogue, barre, { id: 'suivi-services', titre: 'Supervision', privee: true, conserver: false, source });
}

export function widgetSupervisionServices(widget, emplacement) {
  const { w, h } = emplacement;
  const liste = el('ul', { classe: 'suivi-services-liste' });
  const bilan = el('p', { classe: 'suivi-services-bilan', texte: 'Collecte en cours' });
  const bouton = el('button', { type: 'button', texte: widget.label || TITRE, title: 'Ouvrir la supervision',
    'aria-haspopup': 'dialog', onclick: () => ouvrirServices(bouton) });
  const carte = el('article', { classe: 'carte prive-carte suivi-services-widget' },
    el('header', {}, el('h3', {}, iconeMono('activite'), bouton)), bilan, liste);
  // Idée 7 (choix du propriétaire, 1er décembre 2026) : chaque état en forme + mot. Si tout va bien, un seul résumé ;
  // sinon, seulement les sauvegardes anciennes et les services en panne (le grand format liste tous les services).
  async function charger(lire) {
    try {
      const { services, sauvegardes } = await lire();
      const actifs = services.filter((s) => s.disponible).length;
      const anciennes = sauvegardes.filter((s) => s.ancienne);
      const niveau = actifs < services.length ? 'critique' : anciennes.length ? 'attention' : 'ok';
      const total = services.length + ' service' + (services.length > 1 ? 's' : '');
      bilan.replaceChildren(services.length
        ? etatVisuel(niveau, niveau === 'ok' ? (w >= 4 ? 'Tout est disponible · ' + total : 'Aucune panne')
          : niveau === 'attention' ? anciennes.length + (anciennes.length > 1 ? ' sauvegardes anciennes' : ' sauvegarde ancienne')
            : `${actifs} / ${services.length} disponibles`)
        : sauvegardes.length ? etatVisuel(anciennes.length ? 'attention' : 'ok', `${sauvegardes.length} sauvegarde${sauvegardes.length > 1 ? 's' : ''}`)
          : 'Aucun relevé');
      const place = h >= 4 ? 6 : w >= 4 ? 2 : 0;
      const montres = (h >= 4 ? services.toSorted((a, b) => Number(a.disponible) - Number(b.disponible)) : services.filter((s) => !s.disponible));
      const lignes = [
        ...anciennes.map((s) => el('li', {}, etatVisuel('attention', s.nom + ' · sauvegarde ancienne'))),
        ...montres.map((service) => el('li', {},
          etatVisuel(service.disponible ? 'ok' : 'critique', service.nom + ' · ' + ETAT[etat(service)]),
          h >= 4 && Number.isFinite(service.disponibilite24h) ? el('span', { texte: pourcent(service.disponibilite24h), title: 'Disponibilité 24 h' }) : null)),
      ].slice(0, place);
      liste.replaceChildren(...lignes);
    } catch { bilan.textContent = 'Supervision indisponible'; liste.replaceChildren(); }
  }
  if (!emplacement.apercu) surveillerSource(carte, CHEMIN, charger);
  else void charger(() => lireSource(CHEMIN));
  return carte;
}
