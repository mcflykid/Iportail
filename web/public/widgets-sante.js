import { equiperFenetre, restaurerFenetre } from './fenetres.js';
import { el, jsonGet } from './dom.js';

const ETATS = {
  running: 'En cours', exited: 'Arrêté', restarting: 'Redémarrage', dead: 'Mort',
  created: 'Créé', paused: 'En pause', removing: 'Suppression',
};
const SANTES = {
  sain: 'Sain', defaillant: 'Défaillant', 'en-demarrage': 'Démarrage', aucune: 'Sans sonde',
  healthy: 'Sain', unhealthy: 'Défaillant', starting: 'Démarrage',
};
const INCONNUE = 'inconnue';
const libelle = (table, cle) => Object.hasOwn(table, cle) ? table[cle] : INCONNUE;
export const enService = ({ etat, sante }) => etat === 'running' && ['sain', 'aucune'].includes(sante);
export const aSurveiller = (c) => !enService(c) || c.redemarrages >= 3;
// Niveau du socle (forme + mot) : arrêté, mort ou défaillant = critique ; démarrage, pause ou redémarrages répétés = à surveiller.
export function niveauConteneur(c) {
  if (!aSurveiller(c)) return 'ok';
  return c.sante === 'defaillant' || ['exited', 'dead'].includes(c.etat) ? 'critique' : 'attention';
}

export function ageConteneur(secondes) {
  if (!Number.isFinite(secondes)) return INCONNUE;
  if (secondes >= 86400) return Math.floor(secondes / 86400) + ' j';
  if (secondes >= 3600) return Math.floor(secondes / 3600) + ' h';
  if (secondes >= 60) return Math.floor(secondes / 60) + ' min';
  return Math.floor(secondes) + ' s';
}

export function statutSante(c) {
  if (c.sante === 'defaillant') return 'Défaillant';
  if (c.etat !== 'running') return libelle(ETATS, c.etat);
  if (c.redemarrages >= 3) return 'Redémarrages répétés';
  if (c.sante === 'aucune') return 'En cours';
  return libelle(SANTES, c.sante);
}

export function actionDetailConteneur(nom, enfants, { classe, mesures, formater, titre = nom }) {
  return el('button', {
    type: 'button', classe: 'conteneur-action ' + classe, title: titre, 'aria-haspopup': 'dialog',
    onclick: (e) => {
      if (!document.body.classList.contains('edition')) {
        void ouvrirDetail(e.currentTarget, nom, mesures?.(), formater);
      }
    },
  }, enfants);
}

async function ouvrirDetail(bouton, nom, mesures, formater) {
  if (restaurerFenetre('conteneur')) return;
  const dialogue = el('dialog', { classe: 'conteneur-detail', 'aria-label': 'Conteneur ' + nom });
  const contenu = el('div', {}, el('p', { role: 'status', texte: 'Chargement…' }));
  const annuler = new AbortController();
  const barre = el('header', { classe: 'detail-entete' }, el('h2', { texte: nom }));
  dialogue.append(barre, contenu);
  dialogue.addEventListener('close', () => {
    annuler.abort();
    dialogue.remove();
    if (bouton.isConnected) bouton.focus({ preventScroll: true });
  }, { once: true });
  // Le détail quitte la page avec son widget si la session se ferme ou si la page change.
  document.body.append(dialogue);
  equiperFenetre(dialogue, barre, { id: 'conteneur', titre: 'Détail du conteneur', privee: true, source: bouton });

  let d;
  try {
    // La liste Docker et les fiches ont deux jeux de démonstration distincts.
    d = mesures?.demo ? mesures : await jsonGet('/admin/api/prive/conteneur/' + encodeURIComponent(nom), {
      signal: AbortSignal.any([annuler.signal, AbortSignal.timeout(6000)]),
    });
  } catch (e) {
    if (dialogue.isConnected) {
      contenu.replaceChildren(el('p', { role: 'status',
        texte: e.message === 'HTTP 404' ? 'Conteneur introuvable.' : 'Fiche du conteneur indisponible.' }));
    }
    return;
  }
  if (!dialogue.isConnected) return;
  const mesure = (v, unite) => Number.isFinite(v) ? formater(v, unite) : INCONNUE;
  const champs = [
    ['État', libelle(ETATS, d.etat)], ['Santé', libelle(SANTES, d.sante)], ['Image', d.image || INCONNUE],
    ['Âge de l’image', ageConteneur(d.imageAge)], ['Démarré depuis', ageConteneur(d.demarre)],
    ['Redémarrages', d.redemarrages ?? INCONNUE],
    ['CPU', mesure(mesures?.cpu, '%')], ['RAM', mesure(mesures?.memoire, 'o')],
    ['Limite CPU (cœurs)', mesure(d.limites?.cpu)], ['Limite RAM', mesure(d.limites?.memoire, 'o')],
    ['Réception', mesure(mesures?.rx, 'o/s')], ['Émission', mesure(mesures?.tx, 'o/s')],
  ];
  contenu.replaceChildren(el('dl', {}, champs.map(([titre, valeur]) => el('div', {},
    el('dt', { texte: titre }), el('dd', { texte: valeur, title: valeur })))));
  if (d.demo) contenu.prepend(el('p', { classe: 'conteneur-detail-note', texte: 'Données de démonstration' }));
}
