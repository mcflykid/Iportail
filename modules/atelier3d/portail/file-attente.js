import { el } from '/app/dom.js';
import { api } from '/app/connexion.js';

const ROUTE = 'prive/atelier3d/file-attente';
const ACTIONS = [
  ['monter', 'Monter'], ['descendre', 'Descendre'], ['retirer', 'Retirer'],
];

export function creerFileAttente(lireContexte, preparer, occuperAjouts) {
  const titre = el('summary', { texte: 'File d’attente' });
  const etat = el('p', { role: 'status' });
  const liste = el('ol', { classe: 'atelier3d-impressions', role: 'list' });
  const prochaine = el('button', { type: 'button', texte: 'Préparer la prochaine impression', 'aria-haspopup': 'dialog' });
  const actionsLancement = el('div', { classe: 'atelier3d-actions', hidden: true }, prochaine);
  const element = el('details', { classe: 'atelier3d-carte atelier3d-file-attente' }, titre, etat, liste, actionsLancement);
  let vue, imprimante = null, modifiable = false, enCours = false, generationVue = 0;
  let ouverte = false;
  const boutons = new Map();

  function disponibilite() {
    const contexte = lireContexte();
    actionsLancement.hidden = !modifiable || !vue?.entrees.length;
    const bloquee = !contexte?.lancement || vue?.entrees[0]?.a_verifier === true;
    if ((actionsLancement.hidden || bloquee) && document.activeElement === prochaine) {
      titre.focus({ preventScroll: true });
    }
    prochaine.disabled = bloquee;
    prochaine.setAttribute('aria-disabled', String(enCours || prochaine.disabled));
    for (const actions of boutons.values()) {
      for (const bouton of actions.values()) bouton.setAttribute('aria-disabled', String(enCours || bouton.disabled));
    }
    occuperAjouts(enCours);
  }

  function dessiner() {
    boutons.clear();
    const entrees = vue?.entrees ?? [];
    liste.replaceChildren(...entrees.map((entree, index) => {
      const actions = new Map();
      if (modifiable) {
        for (const [action, libelle] of ACTIONS) {
          actions.set(action, el('button', { type: 'button', texte: libelle, 'aria-label': libelle + ' ' + entree.nom,
            disabled: (action === 'monter' && index === 0) || (action === 'descendre' && index === entrees.length - 1),
            onclick: event => void demander(action, entree.reference, event.currentTarget) }));
        }
      }
      boutons.set(entree.reference, actions);
      return el('li', {}, el('strong', { texte: entree.nom }),
        modifiable ? el('div', { classe: 'atelier3d-actions' }, [...actions.values()]) : null,
        entree.a_verifier === true ? el('small', { texte: 'Envoi à vérifier' }) : null);
    }));
    disponibilite();
  }

  function synchroniser() {
    noterOuverture();
    const contexte = lireContexte();
    const cible = contexte?.imprimante;
    const permis = contexte?.commandes === true;
    if (cible !== imprimante) {
      generationVue++;
      imprimante = cible;
      vue = null;
      etat.textContent = cible ? '' : 'Sélectionnez une imprimante pour consulter sa file.';
      liste.replaceChildren();
      boutons.clear();
    }
    if (modifiable !== permis) {
      modifiable = permis;
      dessiner();
    }
    disponibilite();
    if (element.open && imprimante && !vue && !enCours) void charger();
  }

  async function demander(action, reference, origine) {
    noterOuverture();
    const contexte = lireContexte();
    if (enCours || !contexte?.imprimante || (action && !contexte.commandes)) return;
    const cible = contexte.imprimante;
    const generation = generationVue;
    const reponsePerimee = () => generation !== generationVue || (!action && !element.open);
    if (action === 'ajouter' && vue?.imprimante === cible && vue.entrees.length >= 30) {
      element.open = true;
      etat.textContent = 'La file d’attente est pleine.';
      return;
    }
    enCours = true;
    etat.textContent = action ? 'Mise à jour de la file…' : 'Lecture de la file…';
    liste.setAttribute('aria-busy', 'true');
    disponibilite();
    try {
      const resultat = action
        ? await api(ROUTE + '/modifier', { method: 'POST', corps: { imprimante: cible, action, reference } })
        : await api(ROUTE + '?' + new URLSearchParams({ imprimante: cible }));
      noterOuverture();
      if (lireContexte()?.imprimante !== cible || reponsePerimee()) return;
      if (action === 'ajouter') element.open = true;
      if (!resultat.ok || resultat.donnees?.imprimante !== cible || !Array.isArray(resultat.donnees.entrees)) {
        etat.textContent = action ? 'Modification indisponible. Actualisez les fichiers Cloud et la file.'
          : 'File d’attente indisponible.';
        return;
      }
      const restituerFocus = origine && element.contains(origine) && document.activeElement === origine;
      vue = resultat.donnees;
      dessiner();
      if (restituerFocus) {
        const commandes = boutons.get(reference);
        const meme = commandes?.get(action);
        (meme && !meme.disabled ? meme : [...(commandes?.values() ?? [])].find(b => !b.disabled) ?? titre)
          .focus({ preventScroll: true });
      }
      etat.textContent = !vue.entrees.length ? 'La file d’attente est vide.' : {
        ajouter: 'Fichier ajouté à la file d’attente.', retirer: 'Fichier retiré de la file d’attente.',
        monter: 'Ordre de la file modifié.', descendre: 'Ordre de la file modifié.',
      }[action] ?? '';
    } finally {
      enCours = false;
      liste.removeAttribute('aria-busy');
      disponibilite();
      if (lireContexte()?.imprimante !== cible || reponsePerimee()) synchroniser();
    }
  }

  function charger() {
    if (element.open) return demander();
  }

  function noterOuverture(maintenant = element.open) {
    if (maintenant === ouverte) return;
    ouverte = maintenant;
    if (!ouverte) {
      generationVue++;
      vue = null;
      etat.textContent = '';
      dessiner();
    }
  }

  // Le clic sur le résumé précède l’événement toggle, qui peut arriver après une nouvelle requête.
  titre.addEventListener('click', () => noterOuverture(!element.open));
  element.addEventListener('toggle', () => {
    noterOuverture();
    if (element.open && !vue) synchroniser();
  });
  prochaine.addEventListener('click', () => {
    const premiere = vue?.entrees[0];
    if (premiere && !prochaine.disabled && !enCours && lireContexte()?.lancement) {
      preparer(premiere, prochaine, () => element.open && !enCours && vue?.entrees[0]?.reference === premiere.reference &&
        lireContexte()?.imprimante === vue.imprimante);
    }
  });
  return { element, synchroniser, charger, occupee: () => enCours,
    ajouter: (fichier, bouton) => demander('ajouter', fichier.reference, bouton) };
}
