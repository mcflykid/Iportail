import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';

const ROUTE = 'prive/atelier3d/fichiers-cloud/gestion/';
const LIBELLES = { renommer: 'Renommer', deplacer: 'Déplacer', supprimer: 'Supprimer' };
const RETOURS = {
  acceptee: 'Demande reçue par Anycubic. Vérifiez le résultat dans les fichiers Cloud.',
  rejetee: 'Demande refusée. Actualisez le dossier puis réessayez.',
  occupee: 'Une autre modification est en cours ou vient de se terminer.',
  incertaine: 'Résultat incertain. Vérifiez le dossier avant de réessayer.',
  journal_indisponible: 'Journal indisponible. La modification n’a pas été envoyée.',
};

export function creerGestionFichiers(autorise, terminer) {
  const titre = el('h1', { id: 'atelier3d-gestion-titre', texte: 'Gérer le fichier' });
  const nom = el('p', { id: 'atelier3d-gestion-nom' });
  const action = el('select', { id: 'atelier3d-gestion-action' });
  const nouveauNom = el('input', { id: 'atelier3d-gestion-nouveau', type: 'text', maxlength: 200 });
  const destination = el('select', { id: 'atelier3d-gestion-destination' });
  const choixNom = el('div', { classe: 'atelier3d-gestion-champ', hidden: true },
    el('label', { for: nouveauNom.id, texte: 'Nouveau nom' }), nouveauNom);
  const choixDestination = el('div', { classe: 'atelier3d-gestion-champ', hidden: true },
    el('label', { for: destination.id, texte: 'Dossier de destination' }), destination);
  const saisie = el('input', { id: 'atelier3d-gestion-saisie', type: 'text', maxlength: 9, autocomplete: 'off',
    spellcheck: 'false', autocapitalize: 'characters' });
  const confirmationSupprimer = el('div', { classe: 'atelier3d-gestion-champ', hidden: true },
    el('label', { for: saisie.id, texte: 'Saisissez SUPPRIMER. Le fichier sera retiré du Cloud.' }), saisie);
  const choix = el('div', { classe: 'atelier3d-choix-bobine' },
    el('label', { for: action.id, texte: 'Action' }), action, choixNom, choixDestination);
  const resume = el('p', {});
  const statut = el('p', { role: 'status' });
  const annuler = el('button', { type: 'button', autofocus: true, texte: 'Annuler' });
  const valider = el('button', { type: 'submit', value: 'confirmer', texte: 'Continuer', disabled: true });
  const formulaire = el('form', {}, choix, resume, confirmationSupprimer, statut,
    el('div', { classe: 'atelier3d-actions' }, annuler, valider));
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-gestion-fichier',
    'aria-labelledby': titre.id, 'aria-describedby': nom.id }, titre, nom, formulaire);

  let selection = null;

  function actualiser() {
    action.disabled = nouveauNom.disabled = destination.disabled = selection?.enCours === true;
    choixNom.hidden = action.value !== 'renommer';
    choixDestination.hidden = action.value !== 'deplacer';
    const suppression = selection?.plan?.action === 'supprimer';
    confirmationSupprimer.hidden = !suppression;
    valider.classList.toggle('atelier3d-arret', suppression);
    valider.disabled = !selection || selection.enCours || (selection.plan
      ? suppression && saisie.value !== 'SUPPRIMER'
      : !action.value || (!choixNom.hidden && !nouveauNom.value.trim()) ||
        (!choixDestination.hidden && !destination.value));
  }

  action.addEventListener('change', actualiser);
  destination.addEventListener('change', actualiser);
  nouveauNom.addEventListener('input', actualiser);
  saisie.addEventListener('input', actualiser);

  function fermer() {
    selection = null;
    if (dialogue.open) dialogue.close();
  }
  annuler.addEventListener('click', fermer);
  dialogue.addEventListener('cancel', event => {
    event.preventDefault();
    if (!selection?.plan || !selection.enCours) fermer();
  });

  function ouvrir(fichier, bouton, dossiers) {
    if (!autorise() || dialogue.open) return;
    selection = { fichier, plan: null, enCours: false };
    nom.textContent = fichier.nom;
    titre.textContent = 'Gérer le fichier';
    resume.textContent = statut.textContent = saisie.value = nouveauNom.value = '';
    action.replaceChildren(el('option', { value: '', disabled: true, texte: 'Choisir une action' }),
      ...Object.entries(LIBELLES).filter(([id]) => id !== 'deplacer' || dossiers.length)
        .map(([value, texte]) => el('option', { value, texte })));
    destination.replaceChildren(el('option', { value: '', disabled: true, texte: 'Choisir un dossier' }),
      ...dossiers.map(([value, texte]) => el('option', { value, texte })));
    action.value = destination.value = '';
    choix.hidden = false;
    valider.textContent = 'Continuer';
    actualiser();
    bouton.focus({ preventScroll: true });
    dialogue.showModal();
  }

  formulaire.addEventListener('submit', async event => {
    event.preventDefault();
    const courant = selection;
    if (!courant || !autorise() || valider.disabled) return;
    courant.enCours = true;
    actualiser();
    if (courant.plan) {
      annuler.disabled = true;
      statut.textContent = 'Envoi de la demande…';
      const plan = courant.plan;
      const r = await api(ROUTE + 'confirmer', { method: 'POST', corps: {
        jeton: plan.jeton, ...(plan.action === 'supprimer' && { saisie: saisie.value }),
      } });
      annuler.disabled = false;
      if (courant !== selection || !autorise()) return;
      fermer();
      terminer(RETOURS[r.donnees?.etat] ?? RETOURS.incertaine);
      return;
    }

    const demande = { action: action.value, reference: courant.fichier.reference,
      ...(!choixNom.hidden && { nom: nouveauNom.value.trim() }),
      ...(!choixDestination.hidden && { destination: destination.value }),
    };
    statut.textContent = 'Vérification du fichier…';
    const r = await api(ROUTE + 'preparer', { method: 'POST', corps: demande });
    if (courant !== selection || !autorise()) return;
    courant.enCours = false;
    const plan = r.donnees;
    if (!r.ok || plan?.action !== demande.action || plan.fichier !== courant.fichier.nom ||
        !/^[a-f0-9]{32}$/.test(plan.jeton ?? '') ||
        (demande.action === 'renommer' && !plan.nouveau_nom) || (demande.action === 'deplacer' && !plan.destination)) {
      statut.textContent = 'Impossible de préparer cette modification. Vérifiez le nom ou actualisez le dossier.';
      actualiser();
      return;
    }
    courant.plan = plan;
    choix.hidden = true;
    titre.textContent = LIBELLES[plan.action] + ' le fichier ?';
    resume.textContent = plan.nouveau_nom || plan.destination || '';
    statut.textContent = '';
    valider.textContent = LIBELLES[plan.action];
    actualiser();
    annuler.focus();
  });

  return { dialogue, ouvrir, fermer };
}
