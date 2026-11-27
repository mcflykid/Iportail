// Les deux canaux gardent les préférences et les destinations déjà enregistrées par l’atelier.
import { api } from '/app/connexion.js';
import { el } from '/app/dom.js';

const langues = { fr: 'Français', en: 'English', es: 'Español', de: 'Deutsch', it: 'Italiano' };

function caseACocher(texte, active) {
  const champ = el('input', { type: 'checkbox', checked: active });
  return { champ, ligne: el('label', {}, champ, el('span', { texte })) };
}

function canalDiscord(id, titre) {
  const chemin = 'prive/notifications/atelier3d/' + id;
  const retour = el('p', { role: 'status', texte: 'Chargement…' });
  const panneau = el('section', { classe: 'ios-notif-carte' }, el('h3', { texte: titre }), retour);
  let formulaire;
  async function charger(message) {
    const rep = await api(chemin);
    if (!rep.ok) {
      retour.textContent = rep.statut === 401 ? 'Reconnectez-vous au portail.' : 'Réglages indisponibles.';
      return;
    }
    const etat = rep.donnees;
    const actif = caseACocher(id === 'bilans' ? 'Envoyer les bilans à 8 h et 21 h' : 'Envoyer les alertes d’impression', etat.actif);
    const nom = caseACocher('Inclure le nom du fichier imprimé', etat.nomFichier);
    const evenements = etat.choix.map(({ id, nom }) => ({ id, ...caseACocher(nom, etat.evenements.includes(id)) }));
    const langue = el('select', {}, ...Object.entries(langues).map(([id, texte]) => el('option', { value: id, texte })));
    langue.value = etat.langue;
    const adresse = el('input', { type: 'password', autocomplete: 'new-password', maxlength: '250',
      placeholder: etat.configure ? 'Laisser vide pour garder le salon' : 'Adresse du webhook Discord' });
    const champs = el('fieldset', { classe: 'ios-atelier-champs' }, actif.ligne,
      el('label', {}, el('span', { texte: 'Salon Discord' }), adresse),
      el('label', {}, el('span', { texte: 'Langue des messages' }), langue),
      id === 'alertes' ? nom.ligne : null,
      ...evenements.map(({ ligne }) => ligne),
      el('button', { type: 'submit', classe: 'ios-notif-action', texte: 'Enregistrer' }),
      etat.configure ? el('button', { type: 'button', classe: 'ios-notif-action', texte: 'Envoyer un test',
        onclick: () => action({ operation: 'tester' }) }) : null,
      etat.configure ? el('button', { type: 'button', classe: 'ios-notif-action ios-notif-supprimer', texte: 'Retirer le salon',
        onclick: () => { if (confirm('Retirer le salon « ' + titre + ' » ?')) void action({ operation: 'retirer' }); } }) : null);
    async function action(corps) {
      if (champs.disabled) return;
      champs.disabled = true;
      try {
        const r = await api(chemin, { method: 'POST', corps });
        if (!r.ok) {
          retour.textContent = r.statut === 409 ? 'Choisissez un salon distinct pour les alertes et les bilans.'
            : r.statut === 429 ? 'Patientez une minute avant de refaire un test.'
            : r.statut === 400 ? 'Vérifiez l’adresse du webhook et les options.'
            : 'L’opération a échoué. Réessayez.';
        } else if (corps.operation === 'tester') retour.textContent = 'Message de test confirmé.';
        else await charger(corps.operation === 'retirer' ? 'Salon retiré.' : 'Réglages enregistrés.');
      } finally { champs.disabled = false; }
    }
    const nouveau = el('form', { classe: 'ios-notif-formulaire', onsubmit(e) {
      e.preventDefault();
      const corps = { operation: 'enregistrer', actif: actif.champ.checked, langue: langue.value, nomFichier: nom.champ.checked,
        evenements: evenements.filter(e => e.champ.checked).map(e => e.id) };
      if (adresse.value.trim()) corps.adresse = adresse.value.trim();
      void action(corps);
    } }, champs);
    if (formulaire) formulaire.replaceWith(nouveau);
    else panneau.append(nouveau);
    formulaire = nouveau;
    retour.textContent = message || (etat.configure ? 'Salon enregistré.' : 'Aucun salon enregistré.');
  }
  void charger();
  return panneau;
}

export function notificationsImprimante() {
  return [canalDiscord('alertes', 'Alertes de l’atelier et de l’ACE'), canalDiscord('bilans', 'Bilans d’impression')];
}
