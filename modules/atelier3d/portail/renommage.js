// Renommage de l’imprimante dans le compte Anycubic (#225). Le lecteur relit le catalogue à la préparation
// et à la confirmation : un nom changé entre-temps ailleurs fait échouer l’envoi plutôt que de l’écraser.
import { api } from '/app/connexion.js';
import { el } from '/app/dom.js';

const CHEMIN = 'prive/atelier3d/imprimante/renommer';
const SAISIE = 'RENOMMER';
export const LONGUEUR_NOM = 64;

const RESULTATS = {
  acceptee: 'Nom modifié et confirmé par le catalogue Anycubic.',
  rejetee: 'Renommage non envoyé : le nom a changé entre-temps, la demande a expiré ou Anycubic l’a refusé.',
  occupee: 'Une autre opération est en cours. Réessayez dans quelques secondes.',
  incertaine: 'Résultat incertain. Vérifiez le nom dans le catalogue avant un nouvel essai.',
  journal_indisponible: 'Journal des commandes indisponible : rien n’a été envoyé.',
};

/** Nom proposé tel que le lecteur l’acceptera : sans espaces autour, de 1 à 64 caractères. */
export function nomPropose(texte) {
  const nom = String(texte ?? '').normalize('NFC').trim();
  return nom.length >= 1 && nom.length <= LONGUEUR_NOM && !/\p{C}/u.test(nom) ? nom : null;
}

export function creerRenommage(lireCible, autorise, apresEnvoi) {
  const bouton = el('button', { type: 'button', texte: 'Renommer l’imprimante', 'aria-haspopup': 'dialog', hidden: true });
  const titre = el('h2', { id: 'atelier3d-renommage-titre', texte: 'Renommer l’imprimante' });
  const terminer = el('button', { type: 'button', texte: 'Terminé' });
  const aide = el('p', { id: 'atelier3d-renommage-aide',
    texte: 'Le nouveau nom est enregistré dans votre compte Anycubic. De 1 à 64 caractères.' });
  const champ = el('input', { type: 'text', id: 'atelier3d-renommage-nom', maxlength: String(LONGUEUR_NOM),
    autocomplete: 'off', spellcheck: 'false', 'aria-describedby': aide.id });
  const verifier = el('button', { type: 'submit', texte: 'Vérifier', disabled: true });
  const formulaire = el('form', { classe: 'atelier3d-choix-bobine' },
    el('label', { for: champ.id, texte: 'Nouveau nom' }), champ, verifier);
  const ancien = el('dd', {});
  const nouveau = el('dd', {});
  const saisie = el('input', { type: 'text', id: 'atelier3d-renommage-saisie', autocomplete: 'off', spellcheck: 'false' });
  const renommer = el('button', { type: 'button', texte: 'Renommer', disabled: true });
  const modifier = el('button', { type: 'button', texte: 'Modifier le nom' });
  const etape = el('div', { hidden: true },
    el('dl', {}, el('div', { classe: 'atelier3d-mesure' }, el('dt', { texte: 'Nom actuel' }), ancien),
      el('div', { classe: 'atelier3d-mesure' }, el('dt', { texte: 'Nouveau nom' }), nouveau)),
    el('label', { for: saisie.id, texte: 'Saisissez « ' + SAISIE + ' » pour confirmer.' }), saisie,
    el('div', { classe: 'atelier3d-actions' }, modifier, renommer));
  const statut = el('p', { role: 'status' });
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-consigne atelier3d-renommage',
    'aria-labelledby': titre.id, 'aria-describedby': aide.id },
  el('header', {}, titre, terminer), aide, formulaire, etape, statut);
  let generation = 0, cible = null, jeton = null, envoi = false;

  function active(tour) {
    return tour === generation && dialogue.open && autorise() && lireCible() === cible;
  }

  function revenir() {
    jeton = null;
    etape.hidden = true;
    formulaire.hidden = false;
    saisie.value = '';
    renommer.disabled = true;
    verifier.disabled = !nomPropose(champ.value);
  }

  function fermer() {
    if (dialogue.open) dialogue.close();
  }

  formulaire.addEventListener('submit', async event => {
    event.preventDefault();
    const nom = nomPropose(champ.value);
    if (!nom || envoi || !active(generation)) return;
    const tour = generation;
    verifier.disabled = true;
    statut.textContent = 'Lecture du nom actuel dans le catalogue…';
    const r = await api(CHEMIN + '/preparer', { method: 'POST', corps: { nom } });
    if (!active(tour)) return;
    if (!r.ok || !/^[a-f0-9]{32}$/.test(r.donnees?.jeton ?? '')) {
      statut.textContent = r.statut === 403 ? 'Commandes désactivées sur ce serveur.'
        : 'Renommage indisponible : nom identique, invalide ou imprimante injoignable. Actualisez le catalogue.';
      verifier.disabled = false;
      return;
    }
    statut.textContent = '';
    jeton = r.donnees.jeton;
    ancien.textContent = String(r.donnees.ancien ?? '');
    nouveau.textContent = String(r.donnees.nom ?? '');
    formulaire.hidden = true;
    etape.hidden = false;
    saisie.focus();
  });

  renommer.addEventListener('click', async () => {
    if (!jeton || envoi || saisie.value !== SAISIE || !active(generation)) return;
    const tour = generation;
    envoi = true;
    renommer.disabled = modifier.disabled = true;
    statut.textContent = 'Envoi de la demande…';
    const r = await api(CHEMIN, { method: 'POST', corps: { jeton, saisie: SAISIE } });
    envoi = false;
    modifier.disabled = false;
    jeton = null;
    if (tour !== generation || !dialogue.open) return;
    const etat = r.ok ? r.donnees?.etat : null;
    statut.textContent = RESULTATS[etat] ?? 'Résultat incertain. Vérifiez le nom dans le catalogue avant un nouvel essai.';
    revenir();
    if (etat === 'acceptee') champ.value = '';
    verifier.disabled = !nomPropose(champ.value);
    if (etat === 'acceptee' || etat === 'incertaine' || !r.ok) apresEnvoi();
  });

  champ.addEventListener('input', () => { verifier.disabled = !nomPropose(champ.value); });
  saisie.addEventListener('input', () => { renommer.disabled = !jeton || saisie.value !== SAISIE; });
  modifier.addEventListener('click', () => { revenir(); champ.focus(); });
  terminer.addEventListener('click', fermer);
  // Fermer rend caduque toute réponse en vol et oublie le jeton.
  dialogue.addEventListener('close', () => {
    generation++;
    revenir();
    statut.textContent = '';
    bouton.focus({ preventScroll: true });
  });
  bouton.addEventListener('click', () => {
    if (bouton.hidden || dialogue.open || !autorise() || !lireCible()) return;
    cible = lireCible();
    generation++;
    champ.value = '';
    revenir();
    statut.textContent = '';
    dialogue.showModal();
    champ.focus();
  });

  return {
    bouton, dialogue, fermer,
    actualiser(resultat) {
      bouton.hidden = resultat?.commandes_actives !== true || !resultat?.imprimante;
      if (bouton.hidden || resultat.imprimante !== cible) fermer();
    },
  };
}
