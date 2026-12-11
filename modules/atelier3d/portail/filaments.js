import { el, jsonGet, api } from '/app/socle.js';
import { PRESETS_SECHAGE_ACE } from './profils-ace.js';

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

export function creerCatalogueFilaments(autorise, actualiser, imprimanteCourante = () => null) {
  const bouton = el('button', { type: 'button', texte: 'Catalogue de filaments', 'aria-haspopup': 'dialog' });
  const fermerBouton = el('button', { type: 'button', autofocus: true, texte: 'Fermer' });
  const titre = el('h2', { id: 'atelier3d-titre-filaments', texte: 'Catalogue de filaments' });
  const liste = el('select', {});
  const ajouter = el('button', { type: 'button', texte: 'Ajouter une fiche locale' });
  const inventaire = el('button', { type: 'button', texte: 'Bobines et séchage ACE' });
  const statut = el('p', { role: 'status' });
  const contenu = el('div', {});
  const choix = el('div', { classe: 'atelier3d-choix-filament', hidden: true },
    el('label', {}, 'Fiche', liste), ajouter, inventaire);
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
  const courant = (identifiant, imprimante) => generation === identifiant && dialogue.open && autorise() &&
    (imprimante === undefined || imprimanteCourante() === imprimante);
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

  async function ouvrirInventaire() {
    const imprimante = imprimanteCourante();
    if (typeof imprimante !== 'string' || !/^[a-f0-9]{32}$/.test(imprimante)) {
      statut.textContent = 'Sélectionnez une imprimante avant de gérer ses bobines et réglages ACE.';
      return;
    }
    const identifiant = ++generation;
    choix.hidden = true;
    contenu.replaceChildren();
    statut.textContent = 'Lecture des bobines et des réglages ACE…';
    try {
      const cible = new URLSearchParams({ imprimante });
      const [catalogue, reglages] = await Promise.all([
        jsonGet(RACINE + '?' + cible), jsonGet('/admin/api/prive/atelier3d/ace/reglages?' + cible),
      ]);
      if (!courant(identifiant, imprimante) || catalogue.imprimante !== imprimante || reglages.imprimante !== imprimante) return;
      const nom = champ('Nom de la bobine', { required: true, maxlength: 64 });
      const matiere = champ('Matière', { required: true, maxlength: 32 });
      const stock = champ('Stock déclaré (g, facultatif)', { type: 'number', min: 0, max: 10000, step: 1 });
      const ajouterBobine = el('button', { type: 'submit', texte: 'Ajouter à l’inventaire' });
      const formulaireBobine = el('form', {}, el('h3', { texte: 'Nouvelle bobine' }), nom.etiquette,
        matiere.etiquette, stock.etiquette, ajouterBobine);
      formulaireBobine.addEventListener('submit', async evenement => {
        evenement.preventDefault();
        if (ecriture || !courant(identifiant, imprimante)) return;
        const valeurs = { action: 'creer-bobine', nom: nom.entree.value, matiere: matiere.entree.value,
          stock_g: stock.entree.value === '' ? null : stock.entree.valueAsNumber, imprimante };
        ecriture = ajouterBobine.disabled = true;
        try {
          const resultat = await api(CHEMIN + '/modifier', { method: 'POST', corps: valeurs });
          if (!courant(identifiant, imprimante)) return;
          if (resultat.ok && resultat.donnees?.imprimante === imprimante) await ouvrirInventaire();
          else statut.textContent = 'La bobine n’a pas été ajoutée. Vérifiez le nom, la matière et le stock.';
        } catch { if (courant(identifiant, imprimante)) statut.textContent = 'Inventaire indisponible.'; }
        finally { ecriture = ajouterBobine.disabled = false; }
      });

      const duree = champ('Durée de séchage (min)', { type: 'number', min: 1, max: 720, required: true },
        reglages.sechage.duree);
      const attention = champ('Seuil d’attention humidité (%)', { type: 'number', min: 1, max: 99, required: true },
        reglages.seuils_humidite.attention);
      const critique = champ('Seuil critique humidité (%)', { type: 'number', min: 2, max: 100, required: true },
        reglages.seuils_humidite.critique);
      const preset = el('select', {}, ...Object.entries(PRESETS_SECHAGE_ACE).map(([value, profil]) =>
        el('option', { value, texte: profil.nom })));
      const appliquerPreset = el('button', { type: 'button', texte: 'Appliquer le préréglage' });
      appliquerPreset.addEventListener('click', () => {
        const profil = PRESETS_SECHAGE_ACE[preset.value];
        if (profil) duree.entree.value = profil.duree;
      });
      const enregistrerReglages = el('button', { type: 'submit', texte: 'Enregistrer les réglages ACE' });
      const formulaireReglages = el('form', {}, el('h3', { texte: 'Séchage et humidité' }),
        el('p', { texte: 'Température fixe : 45 °C' }), el('label', {}, 'Préréglage', preset),
        appliquerPreset, duree.etiquette,
        attention.etiquette, critique.etiquette, enregistrerReglages);
      formulaireReglages.addEventListener('submit', async evenement => {
        evenement.preventDefault();
        if (ecriture || !courant(identifiant, imprimante)) return;
        const valeurs = { sechage: { temperature: 45, duree: duree.entree.valueAsNumber },
          seuils_humidite: { attention: attention.entree.valueAsNumber, critique: critique.entree.valueAsNumber }, imprimante };
        ecriture = enregistrerReglages.disabled = true;
        try {
          const resultat = await api('prive/atelier3d/ace/reglages/modifier', { method: 'POST', corps: valeurs });
          if (!courant(identifiant, imprimante)) return;
          if (!resultat.ok) statut.textContent = 'Réglages refusés. Vérifiez les limites et l’ordre des seuils.';
          else if (resultat.donnees?.imprimante === imprimante) {
            statut.textContent = 'Réglages ACE enregistrés.';
            void actualiser();
          }
        } catch { if (courant(identifiant, imprimante)) statut.textContent = 'Réglages ACE indisponibles.'; }
        finally { ecriture = enregistrerReglages.disabled = false; }
      });

      const lignes = catalogue.bobines.map(bobine => {
        const poids = champ('Stock déclaré (g)', { type: 'number', min: 0, max: 10000, step: 1 }, bobine.stock_g);
        const boiteEntree = el('select', {}, ...[0, 1, 2, 3].map(valeur => el('option', {
          value: valeur, texte: 'ACE ' + (valeur + 1), selected: valeur === (bobine.boitier ?? 0) })));
        const boite = { entree: boiteEntree, etiquette: el('label', {}, 'Boîtier ACE', boiteEntree) };
        const caseEntree = el('select', {}, ...[1, 2, 3, 4].map(valeur => el('option', {
          value: valeur, texte: 'Case ' + valeur, selected: valeur === (bobine.case ?? 1) })));
        const caseAce = { entree: caseEntree, etiquette: el('label', {}, 'Case', caseEntree) };
        const stockBouton = el('button', { type: 'button', texte: 'Enregistrer le stock' });
        const placeBouton = el('button', { type: 'button', texte: 'Affecter à cette case' });
        stockBouton.addEventListener('click', async () => {
          const valeur = { action: 'modifier-stock-bobine', id: bobine.id, imprimante,
            stock_g: poids.entree.value === '' ? null : poids.entree.valueAsNumber };
          await ecrireBobine(valeur, 'Stock enregistré.');
        });
        placeBouton.addEventListener('click', async () => {
          await ecrireBobine({ action: 'deplacer-bobine', id: bobine.id, imprimante,
            boitier: Number(boite.entree.value), case: Number(caseAce.entree.value) }, 'Affectation enregistrée.');
        });
        return el('li', {}, el('h4', { texte: bobine.nom + ' · ' + bobine.matiere }),
          poids.etiquette, stockBouton, boite.etiquette, caseAce.etiquette, placeBouton,
          bobine.affectee_le ? el('p', { texte: 'Affectée le ' + new Date(bobine.affectee_le).toLocaleString() })
            : el('p', { texte: 'Aucune affectation.' }));
      });
      const listeBobines = lignes.length ? el('ul', {}, ...lignes)
        : el('p', { texte: 'Aucune bobine enregistrée.' });
      contenu.replaceChildren(formulaireBobine, el('section', {}, el('h3', { texte: 'Inventaire des bobines' }),
        listeBobines), formulaireReglages);
      statut.textContent = '';
      async function ecrireBobine(valeurs, message) {
        if (ecriture || !courant(identifiant, imprimante)) return;
        ecriture = true;
        try {
          const resultat = await api(CHEMIN + '/modifier', { method: 'POST', corps: valeurs });
          if (!courant(identifiant, imprimante)) return;
          if (!resultat.ok) statut.textContent = 'Modification refusée. Vérifiez le stock ou la case choisie.';
          else if (resultat.donnees?.imprimante === imprimante) {
            statut.textContent = message;
            await ouvrirInventaire();
          }
        } catch { if (courant(identifiant, imprimante)) statut.textContent = 'Inventaire indisponible.'; }
        finally { ecriture = false; }
      }
    } catch { if (courant(identifiant)) statut.textContent = 'Réglages ou inventaire indisponibles.'; }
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
  inventaire.addEventListener('click', () => void ouvrirInventaire());
  return { bouton, dialogue, ouvrir, fermer };
}
