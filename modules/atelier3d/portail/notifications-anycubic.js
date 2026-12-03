// Boîte de notifications du compte Anycubic (#227). La consultation est toujours possible en privé ;
// marquer comme lu et effacer modifient le compte : ces actions n’apparaissent qu’avec les commandes actives,
// et l’effacement passe par une demande préparée par le lecteur puis une saisie exacte.
import { api } from '/app/connexion.js';
import { el } from '/app/dom.js';

const CHEMIN = 'prive/atelier3d/notifications';
const SAISIE = 'EFFACER';
export const RESULTATS = Object.freeze({
  terminee: 'Impression terminée', arretee: 'Impression arrêtée', echec: 'Échec de l’impression',
  pause: 'Impression en pause', info: 'Notification d’impression',
});
const ETATS = {
  acceptee: null,
  rejetee: 'Anycubic a refusé la demande ou elle a expiré. Actualisez la liste.',
  occupee: 'Une autre opération est en cours. Réessayez dans quelques secondes.',
  incertaine: 'Résultat incertain. Actualisez la liste avant un nouvel essai.',
  partielle: 'Une partie seulement a été prise en compte. La liste a été relue.',
  journal_indisponible: 'Journal des commandes indisponible : rien n’a été envoyé.',
};
const DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

/** Complément du nom accessible du bouton « Notifications » : le texte visible reste en tête. */
export function complementNonLus(nonLus) {
  return Number.isSafeInteger(nonLus) && nonLus > 0 ? ', ' + nonLus + (nonLus > 1 ? ' non lues' : ' non lue') : '';
}

/** Filtre local d’une page : « non lues » écarte aussi les entrées dont l’état de lecture est inconnu. */
export function filtrer(notifications, { nonLues, resultat }) {
  return notifications.filter(n => (!nonLues || n.lu === false) && (!resultat || n.resultat === resultat));
}

function valide(page) {
  return page?.etat === 'disponible' && Array.isArray(page.notifications) && page.notifications.length <= 20 &&
    typeof page.suite === 'boolean' && page.notifications.every(n => /^[0-9a-f]{32}$/.test(n?.cle ?? '') &&
      Object.hasOwn(RESULTATS, n.resultat) && typeof n.nom === 'string' && typeof n.imprimante === 'string');
}

export function creerNotificationsAnycubic(autorise, signalerNonLus, lireImprimante) {
  const titre = el('h3', { id: 'atelier3d-notifications-titre', texte: 'Notifications Anycubic' });
  const statut = el('p', { role: 'status' });
  const toutes = el('button', { type: 'button', texte: 'Toutes', 'aria-pressed': 'true' });
  const nonLues = el('button', { type: 'button', texte: 'Non lues', 'aria-pressed': 'false' });
  const filtreResultat = el('select', { id: 'atelier3d-notifications-resultat' },
    el('option', { value: '', texte: 'Tous les résultats' }),
    ...Object.entries(RESULTATS).map(([value, texte]) => el('option', { value, texte })));
  const filtres = el('div', { classe: 'atelier3d-filtres atelier3d-notifications-filtres' },
    el('div', { classe: 'atelier3d-notifications-lecture', role: 'group', 'aria-label': 'Lecture' }, toutes, nonLues),
    el('div', {}, el('label', { for: filtreResultat.id, texte: 'Résultat' }), filtreResultat));
  const liste = el('ul', { classe: 'atelier3d-impressions atelier3d-notifications', 'aria-labelledby': titre.id });
  const marquer = el('button', { type: 'button', texte: 'Marquer comme lu', disabled: true });
  const effacer = el('button', { type: 'button', texte: 'Effacer…', 'aria-haspopup': 'dialog', disabled: true });
  const actions = el('div', { classe: 'atelier3d-actions', hidden: true }, marquer, effacer);
  const precedent = el('button', { type: 'button', texte: 'Précédente', disabled: true });
  const suivant = el('button', { type: 'button', texte: 'Suivante', disabled: true });
  const relire = el('button', { type: 'button', texte: 'Actualiser' });
  const pagination = el('div', { classe: 'atelier3d-actions atelier3d-pagination' }, precedent, suivant, relire);

  const titreConfirmation = el('h2', { id: 'atelier3d-notifications-effacer-titre', texte: 'Effacer des notifications' });
  const aideConfirmation = el('p', { id: 'atelier3d-notifications-effacer-aide' });
  const saisie = el('input', { type: 'text', id: 'atelier3d-notifications-saisie', autocomplete: 'off', spellcheck: 'false',
    'aria-describedby': aideConfirmation.id });
  const annuler = el('button', { type: 'button', texte: 'Annuler' });
  const confirmer = el('button', { type: 'button', texte: 'Effacer', disabled: true });
  const statutConfirmation = el('p', { role: 'status' });
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-notifications-effacer',
    'aria-labelledby': titreConfirmation.id, 'aria-describedby': aideConfirmation.id },
  titreConfirmation, aideConfirmation,
  el('label', { for: saisie.id, texte: 'Saisissez « ' + SAISIE + ' » pour confirmer.' }), saisie,
  el('div', { classe: 'atelier3d-actions' }, annuler, confirmer), statutConfirmation);

  const element = el('section', { classe: 'atelier3d-notifications-anycubic', 'aria-labelledby': titre.id },
    titre, statut, filtres, actions, liste, pagination, dialogue);
  let page = 1, vue = null, generation = 0, envoi = false, jeton = null, ouverture = 0;
  const coches = new Set();

  const modifiable = () => autorise() === true;
  const filtre = () => ({ nonLues: nonLues.getAttribute('aria-pressed') === 'true', resultat: filtreResultat.value });

  function disponibilite() {
    actions.hidden = !modifiable() || !vue?.notifications.length;
    marquer.disabled = effacer.disabled = envoi || !coches.size;
    precedent.disabled = envoi || page <= 1;
    suivant.disabled = envoi || !vue?.suite;
  }

  function ligne(n) {
    const date = n.date ? new Date(n.date) : null;
    const contenu = [
      el('strong', { texte: RESULTATS[n.resultat] }),
      el('span', { texte: n.nom }),
      el('span', { texte: [n.imprimante, date && !Number.isNaN(date.getTime()) ? DATE.format(date) : ''].filter(Boolean).join(' · ') }),
    ];
    if (n.raison) contenu.push(el('span', { texte: n.raison }));
    if (Number.isSafeInteger(n.code_erreur)) contenu.push(el('span', { texte: 'Code ' + n.code_erreur }));
    if (n.lu === false) contenu.unshift(el('span', { classe: 'sr-only', texte: 'Non lue.' }));
    const corps = el('div', { classe: 'atelier3d-notification-corps' }, ...contenu);
    const item = el('li', { classe: 'atelier3d-notification', 'data-resultat': n.resultat,
      'data-lu': n.lu === false ? 'non' : 'oui' });
    if (!modifiable()) {
      item.append(corps);
      return item;
    }
    const id = 'atelier3d-notification-' + n.cle;
    const case_ = el('input', { type: 'checkbox', id, checked: coches.has(n.cle) });
    case_.addEventListener('change', () => {
      if (case_.checked) coches.add(n.cle); else coches.delete(n.cle);
      disponibilite();
    });
    // Le libellé englobe toute la fiche : grande cible tactile, nom accessible = contenu de la notification.
    item.append(el('label', { for: id, classe: 'atelier3d-notification-choix' }, case_, corps));
    return item;
  }

  function dessiner() {
    const visibles = filtrer(vue?.notifications ?? [], filtre());
    for (const cle of coches) if (!visibles.some(n => n.cle === cle)) coches.delete(cle);
    liste.replaceChildren(...visibles.map(ligne));
    if (vue && !visibles.length) {
      liste.replaceChildren(el('li', { texte: vue.notifications.length ? 'Aucune notification pour ces filtres sur cette page.'
        : 'Aucune notification.' }));
    }
    disponibilite();
  }

  async function lire(numero = page) {
    const tour = ++generation;
    const imprimante = lireImprimante();
    if (!imprimante) {
      statut.textContent = 'Choisissez une imprimante pour lire les notifications du compte.';
      return disponibilite();
    }
    statut.textContent = 'Lecture des notifications Anycubic…';
    const r = await api(CHEMIN + '?' + new URLSearchParams({ page: String(numero), imprimante }));
    if (tour !== generation || lireImprimante() !== imprimante) return;
    if (!r.ok || !valide(r.donnees)) {
      statut.textContent = r.donnees?.etat === 'echange_limite' ? 'Anycubic limite les échanges. Réessayez dans une minute.'
        : 'Notifications Anycubic indisponibles. Réessayez plus tard.';
      return disponibilite();
    }
    page = numero;
    vue = r.donnees;
    coches.clear();
    statut.textContent = '';
    signalerNonLus(Number.isSafeInteger(vue.non_lus) ? vue.non_lus : null);
    dessiner();
  }

  function resultat(r) {
    const etat = r.ok ? r.donnees?.etat : null;
    if (r.statut === 403) return 'Commandes désactivées sur ce serveur.';
    return etat === 'acceptee' ? null : ETATS[etat] ?? ETATS.incertaine;
  }

  marquer.addEventListener('click', async () => {
    if (envoi || !coches.size || !modifiable()) return;
    envoi = true;
    disponibilite();
    statut.textContent = 'Envoi de la demande…';
    const r = await api(CHEMIN + '/lire', { method: 'POST', corps: { cles: [...coches] } });
    envoi = false;
    const message = resultat(r);
    await lire(page);
    if (message) statut.textContent = message;
  });

  effacer.addEventListener('click', async () => {
    if (envoi || !coches.size || !modifiable() || dialogue.open) return;
    const tour = ++ouverture;
    envoi = true;
    disponibilite();
    statut.textContent = 'Préparation de l’effacement…';
    const r = await api(CHEMIN + '/effacer/preparer', { method: 'POST', corps: { cles: [...coches] } });
    envoi = false;
    disponibilite();
    if (tour !== ouverture) return;
    if (!r.ok || !/^[a-f0-9]{32}$/.test(r.donnees?.jeton ?? '') || !Number.isSafeInteger(r.donnees?.nombre)) {
      statut.textContent = r.statut === 403 ? 'Commandes désactivées sur ce serveur.'
        : 'Effacement indisponible : rien n’a été envoyé. Actualisez la liste.';
      return;
    }
    statut.textContent = '';
    jeton = r.donnees.jeton;
    const nombre = r.donnees.nombre;
    aideConfirmation.textContent = (nombre > 1 ? nombre + ' notifications seront effacées' : '1 notification sera effacée') +
      ' de votre compte Anycubic. Cette action est définitive.';
    saisie.value = '';
    confirmer.disabled = true;
    statutConfirmation.textContent = '';
    dialogue.showModal();
    saisie.focus();
  });

  saisie.addEventListener('input', () => { confirmer.disabled = !jeton || envoi || saisie.value !== SAISIE; });
  annuler.addEventListener('click', () => dialogue.close());
  confirmer.addEventListener('click', async () => {
    if (!jeton || envoi || saisie.value !== SAISIE || !modifiable()) return;
    const tour = ouverture;
    envoi = true;
    confirmer.disabled = annuler.disabled = true;
    statutConfirmation.textContent = 'Envoi de la demande…';
    const r = await api(CHEMIN + '/effacer', { method: 'POST', corps: { jeton, saisie: SAISIE } });
    envoi = false;
    annuler.disabled = false;
    if (tour !== ouverture) return;
    const message = resultat(r);
    // Le lecteur refuse avant d’envoyer la mutation et garde le jeton pour un nouvel essai.
    if (dialogue.open && r.ok && r.donnees?.etat === 'occupee') {
      statutConfirmation.textContent = message;
      confirmer.disabled = !modifiable() || saisie.value !== SAISIE;
      return;
    }
    jeton = null;
    if (dialogue.open) dialogue.close();
    await lire(page);
    statut.textContent = message ?? 'Notifications effacées et confirmées par Anycubic.';
  });
  // Fermer oublie le jeton : une confirmation tardive ne peut plus partir.
  dialogue.addEventListener('close', () => { ouverture++; jeton = null; saisie.value = ''; confirmer.disabled = true; });

  for (const [bouton, valeur] of [[toutes, false], [nonLues, true]]) {
    bouton.addEventListener('click', () => {
      toutes.setAttribute('aria-pressed', String(!valeur));
      nonLues.setAttribute('aria-pressed', String(valeur));
      dessiner();
    });
  }
  filtreResultat.addEventListener('change', dessiner);
  precedent.addEventListener('click', () => lire(page - 1));
  suivant.addEventListener('click', () => lire(page + 1));
  relire.addEventListener('click', () => lire(page));

  return {
    element, lire,
    /** Le droit de modifier a changé (interrupteur serveur, compte) : redessine sans relire. */
    actualiser() {
      if (!modifiable()) { coches.clear(); if (dialogue.open) dialogue.close(); }
      dessiner();
    },
    /** Compte dissocié ou imprimante changée : rien de l’ancien compte ne reste affiché. */
    oublier() {
      generation++;
      vue = null;
      page = 1;
      coches.clear();
      if (dialogue.open) dialogue.close();
      liste.replaceChildren();
      statut.textContent = '';
      signalerNonLus(null);
      disponibilite();
    },
  };
}
