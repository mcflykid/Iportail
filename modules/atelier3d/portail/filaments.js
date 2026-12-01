import { el, jsonGet } from '/app/dom.js';
import { api } from '/app/connexion.js';

const CHEMIN = 'prive/atelier3d/filaments';
const RACINE = '/admin/api/' + CHEMIN;

async function apercuPhoto(fichier) {
  if (fichier.size > 8 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(fichier.type)) {
    throw new Error('Choisissez une image PNG, JPEG ou WebP de 8 Mo maximum.');
  }
  const url = URL.createObjectURL(fichier);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const rapport = 160 / Math.max(image.naturalWidth, image.naturalHeight, 160);
    const canevas = el('canvas', { width: Math.max(1, Math.round(image.naturalWidth * rapport)),
      height: Math.max(1, Math.round(image.naturalHeight * rapport)) });
    canevas.getContext('2d').drawImage(image, 0, 0, canevas.width, canevas.height);
    return canevas.toDataURL('image/png').split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function creerCatalogueFilaments(autorise, actualiser) {
  const bouton = el('button', { type: 'button', texte: 'Catalogue de filaments', 'aria-haspopup': 'dialog' });
  const fermerBouton = el('button', { type: 'button', autofocus: true, texte: 'Fermer' });
  const titre = el('h2', { id: 'atelier3d-titre-filaments', texte: 'Catalogue de filaments' });
  const liste = el('select', {});
  const ajouter = el('button', { type: 'button', texte: 'Ajouter une fiche locale' });
  const statut = el('p', { role: 'status' });
  const contenu = el('div', {});
  const choix = el('div', { classe: 'atelier3d-choix-filament', hidden: true },
    el('label', {}, 'Fiche', liste), ajouter);
  const dialogue = el('dialog', { classe: 'atelier3d-carte atelier3d-confirmation atelier3d-filaments',
    'aria-labelledby': titre.id }, el('header', {}, fermerBouton, titre), choix, statut, contenu);
  let generation = 0, ecriture = false, declencheur;

  function effacer() {
    generation++;
    choix.hidden = true;
    liste.replaceChildren();
    contenu.replaceChildren();
    statut.textContent = '';
  }
  function fermer() {
    effacer();
    if (dialogue.open) dialogue.close();
  }
  const courant = identifiant => generation === identifiant && dialogue.open && autorise();
  const champ = (libelle, attrs, valeur) => {
    const entree = el('input', attrs);
    if (valeur != null) entree.value = valeur;
    return { entree, etiquette: el('label', {}, libelle, entree) };
  };

  function formulaire(fiche = {}) {
    const nom = champ('Nom', { required: true, maxlength: 64 }, fiche.nom);
    const matiere = champ('Matière', { required: true, maxlength: 32 }, fiche.matiere);
    const sku = champ('Référence fabricant (facultative)', { maxlength: 40, pattern: '[A-Z0-9][A-Z0-9\\-]{0,39}' }, fiche.sku);
    const temperature = champ('Température en °C', { type: 'number', min: 30, max: 95 }, fiche.temperature);
    const heures = champ('Durée en heures', { type: 'number', min: 1, max: 48 }, fiche.heures);
    const photo = champ('Photo (facultative)', { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
    const effacerPhoto = el('input', { type: 'checkbox' });
    const annuler = el('button', { type: 'button', texte: 'Annuler', onclick: () => void charger(fiche.id ?? liste.value) });
    const enregistrer = el('button', { type: 'submit', texte: 'Enregistrer la fiche' });
    const form = el('form', {},
      el('h3', { texte: fiche.id ? 'Modifier la fiche' : 'Nouvelle fiche locale' }),
      nom.etiquette, matiere.etiquette, sku.etiquette,
      el('fieldset', {}, el('legend', { texte: 'Conseil de séchage (facultatif)' }), temperature.etiquette, heures.etiquette),
      photo.etiquette, fiche.photo && el('label', { classe: 'atelier3d-photo-retirer' }, effacerPhoto, 'Retirer la photo actuelle'),
      el('div', { classe: 'atelier3d-actions' }, annuler, enregistrer));
    form.addEventListener('submit', async evenement => {
      evenement.preventDefault();
      if (ecriture || !autorise()) return;
      const valeurs = { action: 'enregistrer', id: fiche.id, nom: nom.entree.value, matiere: matiere.entree.value,
        sku: sku.entree.value || null, temperature: temperature.entree.valueAsNumber || null,
        heures: heures.entree.valueAsNumber || null };
      if ((valeurs.temperature === null) !== (valeurs.heures === null)) {
        statut.textContent = 'Renseignez la température et la durée du conseil de séchage.';
        (valeurs.temperature === null ? temperature : heures).entree.focus();
        return;
      }
      const identifiant = generation;
      ecriture = enregistrer.disabled = true;
      statut.textContent = 'Enregistrement de la fiche…';
      try {
        if (photo.entree.files[0]) valeurs.photo = await apercuPhoto(photo.entree.files[0]);
        else if (effacerPhoto.checked) valeurs.photo = null;
        if (!courant(identifiant)) return;
        const resultat = await api(CHEMIN + '/modifier', { method: 'POST', corps: valeurs });
        if (courant(identifiant)) {
          if (resultat.ok) {
            void actualiser();
            await ouvrirFiches(resultat.donnees.id, 'Fiche enregistrée.');
          } else statut.textContent = 'La fiche n’a pas été enregistrée. Vérifiez les champs ou la place dans le catalogue local.';
        }
      } catch {
        if (courant(identifiant)) statut.textContent = 'Photo illisible. Choisissez une image PNG, JPEG ou WebP de 8 Mo maximum.';
      } finally {
        ecriture = enregistrer.disabled = false;
      }
    });
    choix.hidden = true;
    contenu.replaceChildren(form);
    nom.entree.focus();
  }

  function afficher(fiche) {
    const conseil = fiche.conseil ?? (fiche.temperature == null ? null : fiche.temperature + ' °C pendant ' + fiche.heures + ' h');
    const commandes = el('div', { classe: 'atelier3d-actions' });
    if (fiche.locale) {
      const supprimer = el('button', { type: 'button', texte: 'Supprimer la fiche', onclick: () => {
        const annuler = el('button', { type: 'button', texte: 'Garder la fiche', onclick: () => afficher(fiche) });
        const confirmer = el('button', { type: 'button', texte: 'Confirmer la suppression', onclick: async () => {
          if (ecriture || !autorise()) return;
          const identifiant = generation;
          ecriture = confirmer.disabled = true;
          try {
            const resultat = await api(CHEMIN + '/modifier', { method: 'POST', corps: { action: 'supprimer', id: fiche.id } });
            if (!courant(identifiant)) return;
            if (resultat.ok) {
              void actualiser();
              await ouvrirFiches(null, 'Fiche supprimée.');
            } else statut.textContent = 'La fiche n’a pas été supprimée.';
          } finally {
            ecriture = confirmer.disabled = false;
          }
        } });
        commandes.replaceChildren(annuler, confirmer);
        statut.textContent = 'Supprimer cette fiche locale et sa photo ?';
        annuler.focus();
      } });
      commandes.append(el('button', { type: 'button', texte: 'Modifier la fiche', onclick: () => formulaire(fiche) }), supprimer);
    }
    contenu.replaceChildren(el('h3', { texte: fiche.nom }),
      fiche.photo ? el('img', { classe: 'atelier3d-photo-filament', src: 'data:image/png;base64,' + fiche.photo,
        alt: 'Photo de ' + fiche.nom }) : null,
      fiche.matiere ? el('p', { texte: fiche.matiere }) : null,
      el('p', { texte: conseil ? 'Conseil de séchage · ' + conseil : 'Conseil de séchage indisponible.' }),
      fiche.source && el('p', {}, el('a', { href: fiche.source, texte: 'Fiche fabricant', target: '_blank', rel: 'noopener noreferrer' })),
      commandes);
  }

  async function charger(id, message = '') {
    const identifiant = ++generation;
    choix.hidden = false;
    contenu.replaceChildren();
    statut.textContent = 'Lecture de la fiche…';
    try {
      const fiche = await jsonGet(RACINE + '?' + new URLSearchParams({ ref: id }));
      if (!courant(identifiant)) return;
      statut.textContent = message;
      afficher(fiche);
    } catch {
      if (courant(identifiant)) statut.textContent = 'Fiche indisponible. Choisissez une autre fiche.';
    }
  }

  async function ouvrirFiches(id, message) {
    const identifiant = ++generation;
    choix.hidden = true;
    statut.textContent = 'Lecture du catalogue…';
    contenu.replaceChildren();
    try {
      const { fiches } = await jsonGet(RACINE);
      if (!courant(identifiant)) return;
      liste.replaceChildren(...fiches.map(fiche => el('option', { value: fiche.id,
        texte: fiche.nom + (fiche.locale ? ' (locale)' : '') })));
      if (fiches.some(fiche => fiche.id === id)) liste.value = id;
      choix.hidden = false;
      await charger(liste.value, message);
      if (message && dialogue.open) liste.focus();
    } catch {
      if (courant(identifiant)) statut.textContent = 'Catalogue indisponible. Fermez la feuille puis réessayez.';
    }
  }

  function ouvrir(id, origine = bouton) {
    if (!autorise() || dialogue.open) return;
    declencheur = origine;
    origine.focus({ preventScroll: true });
    dialogue.showModal();
    void ouvrirFiches(id);
  }

  bouton.addEventListener('click', () => ouvrir());
  fermerBouton.addEventListener('click', fermer);
  dialogue.addEventListener('close', () => {
    if (dialogue.open) return;
    effacer();
    if (autorise()) (declencheur?.isConnected ? declencheur : bouton).focus({ preventScroll: true });
    declencheur = null;
  });
  liste.addEventListener('change', () => void charger(liste.value));
  ajouter.addEventListener('click', () => formulaire());
  return { bouton, dialogue, ouvrir, fermer };
}
