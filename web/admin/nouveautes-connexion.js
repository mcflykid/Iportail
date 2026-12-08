// Feuille « Depuis votre dernière visite » : après une connexion ou à la reprise d’une session, elle montre les
// connexions et tentatives venues d’AUTRES appareils depuis le dernier passage de celui-ci. Rien ne s’ouvre s’il n’y a
// rien de nouveau. « J’ai vu » n’avance que le repère de cet appareil (côté serveur) : un intrus ne peut pas la masquer.
import { el } from '/app/dom.js';
import { formatDate } from '/app/region.js';
import { TYPES, METHODES, lieuApproximatif } from './journal-connexions.js';

const LIGNES_VISIBLES = 4;          // la feuille tient sur un écran d’iPad sans défilement ; le reste est dans le Journal
const dates = formatDate('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const SYSTEME = new Set(['alteration', 'saturation']);
const nombres = new Intl.NumberFormat('fr-FR');
const RESUME = [
  ['connexion', 'connexion réussie', 'connexions réussies'], ['refus', 'tentative refusée', 'tentatives refusées'],
  ['blocage', 'tentative limitée', 'tentatives limitées'], ['effacement', 'tentative d’effacement', 'tentatives d’effacement'],
  ['reglage', 'changement de sécurité', 'changements de sécurité'],
];
const CLE_ALERTE_VUE = 'iportail-journal-altere-vu';

function feuilleCss() {
  const href = '/admin/app/nouveautes-connexion.css';
  if (!document.querySelector(`link[href="${href}"]`)) document.head.append(el('link', { rel: 'stylesheet', href }));
}

function resume(totaux) {
  const morceaux = RESUME.filter(([cle]) => totaux[cle])
    .map(([cle, un, plusieurs]) => nombres.format(totaux[cle]) + ' ' + (totaux[cle] === 1 ? un : plusieurs));
  if (!morceaux.length) return '';
  return morceaux.length === 1 ? morceaux[0] : morceaux.slice(0, -1).join(', ') + ' et ' + morceaux.at(-1);
}

function ligneEvenement(ligne) {
  const [titre, etat, ton] = TYPES[ligne.evenement] ?? [ligne.evenement, '', ''];
  const appareil = [ligne.appareil, ligne.navigateur].filter(v => v && v !== 'Inconnu').join(', ');
  const methode = METHODES[ligne.methode];
  // Un constat d’Iportail (altération, saturation) n’a ni appareil ni lieu : seule sa cause compte.
  const details = SYSTEME.has(ligne.evenement) ? ligne.entree
    : [appareil || 'Appareil inconnu', lieuApproximatif(ligne), ligne.evenement === 'reglage' ? ligne.entree : methode].filter(Boolean).join(' · ');
  return el('li', { classe: 'nouveaute' },
    el('div', { classe: 'nouveaute-tete' },
      el('span', { classe: 'nouveaute-titre', texte: titre + (ligne.nombre > 1 ? ` (${nombres.format(ligne.nombre)})` : '') }),
      etat ? el('span', { classe: 'nouveaute-etat', 'data-ton': ton || 'neutre', texte: etat }) : null),
    el('time', { classe: 'nouveaute-date', datetime: new Date(ligne.date).toISOString(), texte: dates.format(ligne.date) }),
    el('p', { classe: 'nouveaute-details', texte: details }));
}

function alerteIntegrite({ etat, ruptures = [], derniereAlteration, saturation }) {
  const alertes = [];
  if (etat === 'altere') {
    const cause = ruptures[0]?.texte ?? derniereAlteration?.entree;
    alertes.push(el('div', { classe: 'nouveautes-alerte', 'data-ton': 'erreur', role: 'alert' },
      el('h2', { texte: 'Journal altéré' }),
      el('p', { texte: 'Le fichier du journal a été modifié en dehors d’Iportail.' + (cause ? ' ' + cause + '.' : '') }),
      el('p', { texte: 'Vérifiez qui a accès au serveur, puis changez votre mot de passe.' })));
  }
  if (saturation) {
    alertes.push(el('div', { classe: 'nouveautes-alerte', 'data-ton': 'attention' },
      el('h2', { texte: 'Journal saturé' }),
      el('p', { texte: 'Un afflux inhabituel de visites ou d’échecs est regroupé par heure. Aucune connexion n’est perdue.' })));
  }
  return alertes;
}

// La feuille s’affiche seule : tant qu’une fenêtre, un menu ou l’édition occupe l’écran, elle attend.
function ecranLibre(occupe, actuelle) {
  const pret = () => !actuelle() || !occupe();
  if (pret()) return Promise.resolve();
  return new Promise((resolve) => {
    const observateur = new MutationObserver(() => {
      if (!pret()) return;
      observateur.disconnect();
      resolve();
    });
    observateur.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden', 'class'] });
  });
}

// Interroge le serveur et ouvre la feuille si nécessaire. Un échec de lecture laisse simplement la page tranquille.
export async function afficherNouveautesConnexion({ api, ouvrirJournal, occupe, actuelle }) {
  await ecranLibre(occupe, actuelle);
  if (!actuelle()) return false;
  const r = await api('prive/securite/nouveautes');
  // Une fenêtre a pu s’ouvrir pendant la lecture.
  await ecranLibre(occupe, actuelle);
  if (!actuelle() || !r.ok || !r.donnees || document.querySelector('dialog.nouveautes-feuille')) return false;
  const { lignes = [], totaux = {}, appareilConnu, depuis, dernierId = 0, integrite = {} } = r.donnees;
  // Une altération reste signalée tant qu’elle dure ; seule une répétition dans le même onglet est évitée.
  const altere = integrite.etat === 'altere' || Boolean(integrite.saturation);
  if (!lignes.length && (!altere || sessionStorage.getItem(CLE_ALERTE_VUE) === '1')) return false;
  if (altere) sessionStorage.setItem(CLE_ALERTE_VUE, '1');
  feuilleCss();

  const total = Object.values(totaux).reduce((s, n) => s + n, 0);
  const phrase = resume(totaux);
  const introduction = appareilConnu
    ? `Depuis le ${dates.format(depuis)}, sur d’autres appareils : ${phrase || 'aucune connexion'}.`
    : `Premier passage de cet appareil. Voici les 7 derniers jours sur d’autres appareils : ${phrase || 'aucune connexion'}.`;
  const visibles = lignes.slice(0, LIGNES_VISIBLES);
  const restants = Math.max(0, total - visibles.reduce((s, l) => s + l.nombre, 0));

  const vu = el('button', { type: 'submit', value: 'vu', classe: 'nouveautes-principal', autofocus: true, texte: 'J’ai vu' });
  const journal = el('button', { type: 'submit', value: 'journal', classe: 'nouveautes-secondaire', texte: 'Ouvrir le Journal' });
  const dialogue = el('dialog', { classe: 'nouveautes-feuille', 'aria-labelledby': 'nouveautes-titre', 'aria-describedby': 'nouveautes-introduction' },
    el('h1', { id: 'nouveautes-titre', texte: 'Depuis votre dernière visite' }),
    el('p', { id: 'nouveautes-introduction', classe: 'nouveautes-introduction', texte: lignes.length ? introduction : 'Aucune nouvelle connexion sur d’autres appareils.' }),
    alerteIntegrite(integrite),
    visibles.length ? el('ol', { classe: 'nouveautes-liste', role: 'list' }, visibles.map(ligneEvenement)) : null,
    restants ? el('p', { classe: 'nouveautes-reste', texte: `Et ${nombres.format(restants)} autre${restants > 1 ? 's' : ''} dans le Journal.` }) : null,
    el('form', { method: 'dialog', classe: 'nouveautes-actions' }, journal, vu));
  dialogue.addEventListener('close', async () => {
    const choix = dialogue.returnValue;
    dialogue.returnValue = '';
    dialogue.remove();
    // Échap ou geste de retour : rien n’est marqué comme vu, la feuille reviendra.
    if (choix === 'vu' || choix === 'journal') await api('prive/securite/nouveautes/vu', { method: 'POST', corps: { id: dernierId } });
    if (choix === 'journal') ouvrirJournal?.();
  }, { once: true });
  document.body.append(dialogue);
  dialogue.showModal();
  return true;
}
