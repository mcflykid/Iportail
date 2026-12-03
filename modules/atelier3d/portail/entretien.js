import { api } from '/app/connexion.js';
import { el, jsonGet } from '/app/dom.js';

const CHEMIN = 'prive/atelier3d/entretien';
const UNITES = { heures: 'h', jours: 'j', kg: 'kg' };
const ETATS = { a_jour: 'À jour', bientot: 'Bientôt', a_faire: 'À faire', inconnu: 'Échéance inconnue', desactive: 'Désactivé' };
const MATERIAUX = { laiton: 'Laiton', acier_trempe: 'Acier trempé', autre: 'Autre matériau' };
const SURFACES = { pei_texture: 'PEI texturée', pei_lisse: 'PEI lisse', autre: 'Autre surface' };
const DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' });
const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const HEURES_MAX = 100_000;
const SOURCE = 'https://wiki.anycubic.com/en/fdm-3d-printer/kobra-s1-combo/maintenance-recommendations';
let prochainChamp = 0;
const GUIDE = {
  'vis-z': ['Vis de l’axe Z', 'Contrôlez la vis environ tous les trois mois et si son déplacement devient bruyant. Le constructeur préconise une graisse plutôt qu’une huile.'],
  'tiges-y': ['Tiges de l’axe Y', 'Inspectez les tiges chaque mois. Cherchez des dépôts ou un déplacement irrégulier. Le guide indique comment nettoyer et lubrifier les tiges.'],
  'tiges-x': ['Tiges de l’axe X', 'Essuyez les dépôts avec un chiffon non pelucheux légèrement imbibé d’alcool. Les bagues en graphène de cet axe sont autolubrifiantes. Gardez cet axe sans graisse.'],
  camera: ['Objectif de la caméra', 'Si l’image devient floue ou si l’objectif paraît sale, nettoyez-le délicatement avec un chiffon non pelucheux.'],
  'coupe-filament': ['Coupe-filament', 'Anycubic indique un contrôle après trois à cinq bobines. Consultez la procédure du fabricant pour accéder à la lame et vérifier son usure.'],
  'buse-nettoyage': ['Buse et chaussette silicone', 'Inspectez la buse en cas d’accumulation de filament ou d’extrusion irrégulière. Vérifiez l’état du silicone à froid. Suivez la procédure Anycubic pour toute intervention sur la tête chauffante.'],
  'buse-remplacement': ['Remplacement de la buse', 'Consultez les procédures Kobra S1 avant de remplacer la pièce. Notez le changement dans le carnet pour démarrer le suivi de la nouvelle buse.'],
  ventilateurs: ['Ventilateurs', 'Contrôlez les dépôts de poussière sur les ventilateurs de la tête, du capot et le ventilateur auxiliaire. Suivez la procédure Anycubic pour retirer un ventilateur encrassé.'],
  'plaque-nettoyage': ['Plaque d’impression', 'Retirez les salissures conformément au guide du fabricant. Évitez de toucher la zone d’impression avec les doigts après nettoyage.'],
  'plaque-controle': ['État du plateau', 'Recherchez des marques ou un défaut d’adhérence persistant après nettoyage. Vérifiez l’état de la surface avant de déclarer une nouvelle plaque dans le carnet.'],
};

function quantite(valeur, unite) {
  return Number.isFinite(valeur) ? NOMBRE.format(valeur) + ' ' + unite : 'Inconnu';
}

function champ(libelle, attributs, valeur, choix) {
  const id = 'atelier3d-entretien-champ-' + ++prochainChamp;
  const entree = choix ? el('select', { ...attributs, id }, Object.entries(choix).map(([code, texte]) =>
    el('option', { value: code, texte }))) : el('input', { ...attributs, id });
  if (valeur != null) entree.value = valeur;
  return { entree, label: el('div', { classe: 'atelier3d-entretien-champ' }, el('label', { for: id, texte: libelle }), entree) };
}

export function creerEntretien(lireCible, autorise) {
  const bouton = el('button', { type: 'button', texte: 'Ouvrir le carnet', 'aria-haspopup': 'dialog' });
  const titre = el('h2', { id: 'atelier3d-entretien-titre', texte: 'Entretien' });
  const terminer = el('button', { type: 'button', autofocus: true, texte: 'Terminé' });
  const barreVues = el('div', { classe: 'atelier3d-entretien-vues', role: 'group', 'aria-label': 'Vue du carnet' });
  const statut = el('p', { role: 'status' });
  const relire = el('button', { type: 'button', texte: 'Relire le carnet', hidden: true });
  const panneau = el('div', { id: 'atelier3d-entretien-vue' });
  const editeur = el('div', { hidden: true });
  const dialogue = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-entretien',
    'aria-labelledby': titre.id }, el('header', {}, titre, terminer), barreVues, statut, relire, panneau, editeur);
  const vues = new Map(Object.entries({ rappels: 'Rappels', pieces: 'Pièces', guide: 'Guide' }).map(([id, texte]) => {
    const choix = el('button', { type: 'button', texte, 'aria-pressed': 'false', 'aria-controls': panneau.id });
    choix.addEventListener('click', () => choisir(id));
    barreVues.append(choix);
    return [id, choix];
  }));
  let courant = 'rappels', cible = null, vue = null, generation = 0, lecture = null, ecriture = false;

  function active(identifiant) {
    return generation === identifiant && dialogue.open && autorise() && lireCible() === cible;
  }

  function choisir(id, guide) {
    courant = id;
    for (const [vueId, entree] of vues) {
      entree.disabled = !cible && vueId !== 'guide';
      entree.setAttribute('aria-pressed', String(vueId === courant));
    }
    afficher(guide);
  }

  function fermerEditeur() {
    editeur.hidden = true;
    editeur.replaceChildren();
    panneau.hidden = barreVues.hidden = false;
  }

  function reinitialiser() {
    generation++;
    lecture?.abort();
    lecture = cible = vue = null;
    statut.textContent = '';
    relire.hidden = true;
    panneau.replaceChildren();
    fermerEditeur();
  }

  function fermer() {
    reinitialiser();
    if (dialogue.open) dialogue.close();
  }

  async function charger() {
    if (!cible || !dialogue.open || lecture || ecriture) return;
    const identifiant = generation;
    const controle = lecture = new AbortController();
    statut.textContent = 'Lecture du carnet…';
    relire.hidden = true;
    try {
      const rep = await jsonGet('/admin/api/' + CHEMIN + '?' + new URLSearchParams({ imprimante: cible }),
        { signal: controle.signal });
      if (!active(identifiant)) return;
      vue = rep;
      fermerEditeur();
      choisir(courant);
      statut.textContent = '';
    } catch {
      if (!active(identifiant) || controle.signal.aborted) return;
      statut.textContent = 'Carnet indisponible. Vérifiez l’imprimante suivie puis réessayez.';
      relire.hidden = false;
    } finally {
      if (lecture === controle) lecture = null;
    }
  }

  async function enregistrer(donnees, message, valider) {
    if (ecriture || lecture || !vue || !dialogue.open || !autorise() || lireCible() !== cible) return;
    const identifiant = generation;
    ecriture = valider.disabled = true;
    statut.textContent = 'Enregistrement en cours…';
    relire.hidden = true;
    try {
      const resultat = await api(CHEMIN + '/modifier?' + new URLSearchParams({ imprimante: cible }),
        { method: 'POST', corps: { ...donnees, revision: vue.revision } });
      if (!active(identifiant)) return;
      if (!resultat.ok) {
        statut.textContent = resultat.statut === 409
          ? 'Le carnet a changé. Relisez-le avant de réessayer.'
          : 'Enregistrement indisponible. Vérifiez les champs ou relisez le carnet.';
        relire.hidden = false;
        return;
      }
      vue = resultat.donnees;
      fermerEditeur();
      choisir(courant);
      vues.get(courant).focus();
      statut.textContent = message;
    } finally {
      ecriture = valider.disabled = false;
      if (dialogue.open && !vue && cible && autorise()) void charger();
    }
  }

  function formulaire(nom, champs, retour, construire, message, destructif = false) {
    if (!vue || lecture || ecriture) return;
    const annuler = el('button', { type: 'button', texte: 'Annuler', onclick: () => {
      if (ecriture) return;
      fermerEditeur();
      retour.focus();
    } });
    const valider = el('button', { type: 'submit', texte: destructif ? 'Retirer le rappel' : 'Enregistrer',
      classe: destructif ? 'atelier3d-entretien-retirer' : '' });
    const form = el('form', { classe: 'atelier3d-entretien-form' }, el('h3', { texte: nom }), champs,
      el('div', { classe: 'atelier3d-actions' }, annuler, valider));
    form.addEventListener('submit', event => {
      event.preventDefault();
      void enregistrer(construire(), message, valider);
    });
    barreVues.hidden = panneau.hidden = true;
    editeur.hidden = false;
    editeur.replaceChildren(form);
    statut.textContent = '';
    (destructif ? annuler : form.querySelector('input:not(:disabled), select, textarea') ?? annuler).focus();
  }

  function editerRappel(rappel, retour) {
    const nom = champ('Nom du rappel', { maxlength: 100, required: true }, rappel?.nom);
    const intervalle = champ('Intervalle', { type: 'number', min: 1, max: 10000, required: true }, rappel?.intervalle);
    const unite = champ('Unité', {}, rappel?.unite ?? 'jours', { jours: 'Jours', heures: 'Heures d’impression', kg: 'Kilos de filament' });
    const actif = el('input', { type: 'checkbox', checked: rappel?.actif ?? true });
    formulaire(rappel ? 'Modifier le rappel' : 'Nouveau rappel',
      [nom.label, intervalle.label, unite.label, el('label', { classe: 'atelier3d-entretien-case' }, actif, 'Rappel actif')],
      retour, () => ({ action: 'rappel', id: rappel?.id ?? null, nom: nom.entree.value, intervalle: intervalle.entree.valueAsNumber,
        unite: unite.entree.value, actif: actif.checked }), 'Rappel enregistré.');
  }

  function noter(rappel, retour) {
    const courant = vue.cumuls.heures;
    const proposition = Number.isFinite(courant) ? Math.floor(courant * 100) / 100 : null;
    const compteur = rappel.unite === 'heures' ? champ('Compteur à l’intervention, en heures (facultatif)',
      { type: 'number', min: 0, max: courant ?? HEURES_MAX, step: 'any' }, proposition) : null;
    const note = el('textarea', { maxlength: 500, rows: 3 });
    const buse = rappel.id === 'buse-remplacement' && vue.buse ? el('input', { type: 'checkbox' }) : null;
    formulaire('Noter « ' + rappel.nom + ' »',
      [compteur?.label, el('label', {}, 'Note (facultative)', note),
        buse && el('label', { classe: 'atelier3d-entretien-case' }, buse, 'La buse a été remplacée')],
      retour, () => ({ action: 'intervention', id: rappel.id, note: note.value,
        heures: compteur && compteur.entree.value !== '' && compteur.entree.valueAsNumber !== proposition
          ? compteur.entree.valueAsNumber : null, buse_remplacee: buse?.checked ?? false }), 'Intervention enregistrée.');
  }

  function editerPiece(type, retour) {
    const piece = vue[type];
    const buse = type === 'buse';
    const modele = buse ? champ('Matériau', {}, piece?.materiau, MATERIAUX) : champ('Surface', {}, piece?.type, SURFACES);
    const diametre = buse ? champ('Diamètre en mm', { type: 'number', min: 0.1, max: 2, step: .01, required: true },
      piece?.diametre ?? .4) : null;
    const origine = el('input', { type: 'checkbox', checked: piece?.pose === 'origine' });
    const date = champ('Date de pose', { type: 'date', min: '2000-01-01', max: vue.aujourdhui, required: true },
      piece?.pose !== 'origine' ? piece?.pose : null);
    function afficherDate() {
      date.label.hidden = date.entree.disabled = origine.checked;
    }
    origine.addEventListener('change', afficherDate);
    afficherDate();
    formulaire(buse ? 'Buse montée' : 'Plateau monté',
      [modele.label, diametre?.label, el('label', { classe: 'atelier3d-entretien-case' }, origine, 'Pièce d’origine'), date.label], retour,
      () => ({ action: type, pose: origine.checked ? 'origine' : date.entree.value,
        ...(buse ? { materiau: modele.entree.value, diametre: diametre.entree.valueAsNumber } : { type: modele.entree.value }) }),
      buse ? 'Buse enregistrée.' : 'Plateau enregistré.');
  }

  function ligneRappel(rappel) {
    const libelle = ETATS[rappel.etat] ?? ETATS.inconnu;
    const seuil = rappel.intervalle_applique ?? rappel.intervalle;
    const intervalle = quantite(seuil, UNITES[rappel.unite]);
    const compteurRequis = rappel.unite !== 'jours' && !Number.isFinite(vue.cumuls[rappel.unite]);
    const fait = el('button', { type: 'button', texte: 'Noter une intervention',
      onclick: event => noter(rappel, event.currentTarget) });
    const modifier = el('button', { type: 'button', texte: 'Modifier', onclick: event => editerRappel(rappel, event.currentTarget) });
    const retirer = el('button', { type: 'button', texte: 'Retirer', onclick: event => formulaire('Retirer « ' + rappel.nom + ' » ?',
      [el('p', { texte: 'L’historique de ce rappel sera supprimé.' })], event.currentTarget,
      () => ({ action: 'retirer', id: rappel.id }), 'Rappel retiré.', true) });
    const guide = GUIDE[rappel.id] && el('button', { type: 'button', texte: 'Voir le guide', onclick: () => choisir('guide', rappel.id) });
    const historique = rappel.historique;
    return el('li', {}, el('details', {},
      el('summary', {}, el('strong', { texte: rappel.nom }),
        el('span', { 'data-etat': rappel.etat, texte: libelle }), el('small', { texte: 'Tous les ' + intervalle })),
      compteurRequis && el('p', { texte: 'Compteur indisponible.' }),
      seuil < rappel.intervalle && el('p', { texte: 'Intervalle réduit pour le filament renforcé actuellement chargé.' }),
      Number.isFinite(rappel.ecoule) && el('p', { texte: quantite(rappel.ecoule, UNITES[rappel.unite]) + ' depuis la dernière intervention.' }),
      el('div', { classe: 'atelier3d-actions' }, fait, modifier, retirer, guide),
      historique.length > 0 && el('details', { classe: 'atelier3d-entretien-historique' },
        el('summary', { texte: 'Historique des interventions' }),
        el('ol', {}, [...historique].reverse().map(evenement => el('li', {},
          el('time', { datetime: evenement.jour, texte: DATE.format(new Date(evenement.jour + 'T00:00:00Z')) }),
          Number.isFinite(evenement.heures) && el('span', { texte: quantite(evenement.heures, 'h') }),
          Number.isFinite(evenement.kg) && el('span', { texte: quantite(evenement.kg, 'kg') }),
          evenement.note && el('p', { texte: evenement.note })))))));
  }

  function afficher(guide) {
    panneau.replaceChildren();
    if (courant === 'guide') {
      const fiches = Object.entries(GUIDE).map(([id, [nom, texte]]) =>
        el('li', {}, el('details', { open: guide === id }, el('summary', { texte: nom }), el('p', { texte }))));
      panneau.append(el('ul', { classe: 'atelier3d-entretien-liste' }, fiches),
        el('a', { classe: 'atelier3d-telecharger', texte: 'Documentation Anycubic Kobra S1', href: SOURCE, target: '_blank',
          rel: 'noopener noreferrer' }));
      if (guide) panneau.querySelector('details[open] > summary')?.focus();
    } else if (vue && courant === 'rappels') {
      panneau.append(el('dl', { classe: 'atelier3d-entretien-cumuls' },
        el('div', {}, el('dt', { texte: 'Durée cumulée' }), el('dd', { texte: quantite(vue.cumuls.heures, 'h') })),
        el('div', {}, el('dt', { texte: 'Filament consommé' }), el('dd', { texte: quantite(vue.cumuls.kg, 'kg') }))));
      if (vue.a_faire > 0) panneau.append(el('p', { texte: vue.a_faire === 1
        ? '1 intervention à faire' : vue.a_faire + ' interventions à faire' }));
      panneau.append(el('button', { type: 'button', texte: 'Ajouter un rappel', onclick: event => editerRappel(null, event.currentTarget) }),
        vue.rappels.length ? el('ul', { classe: 'atelier3d-entretien-liste' }, vue.rappels.map(ligneRappel))
          : el('p', { texte: 'Aucun rappel enregistré.' }));
    } else if (vue) {
      for (const [type, nom] of [['buse', 'Buse'], ['plateau', 'Plateau']]) {
        const piece = vue[type];
        const description = piece && (type === 'buse' ? MATERIAUX[piece.materiau] + ' · ' + quantite(piece.diametre, 'mm') : SURFACES[piece.type]);
        panneau.append(el('section', { classe: 'atelier3d-entretien-piece' }, el('h3', { texte: nom }),
          el('p', { texte: description || 'Pièce à renseigner.' }),
          piece && el('p', { texte: piece.pose === 'origine' ? 'Pièce d’origine' : 'Pose le ' + DATE.format(new Date(piece.pose + 'T00:00:00Z')) }),
          Number.isFinite(piece?.heures_usage) && el('p', { texte: quantite(piece.heures_usage, 'h') + ' d’impression depuis la pose' }),
          el('button', { type: 'button', texte: piece ? 'Modifier ' + (type === 'buse' ? 'la buse' : 'le plateau')
            : 'Renseigner ' + (type === 'buse' ? 'la buse' : 'le plateau'), onclick: event => editerPiece(type, event.currentTarget) })));
      }
    }
  }

  bouton.addEventListener('click', () => {
    if (!autorise() || dialogue.open) return;
    reinitialiser();
    cible = lireCible();
    choisir(cible ? 'rappels' : 'guide');
    bouton.focus();
    dialogue.showModal();
    if (!cible) statut.textContent = 'Sélectionnez une imprimante pour ouvrir son carnet.';
    else if (ecriture) statut.textContent = 'Enregistrement précédent en cours…';
    else void charger();
  });
  terminer.addEventListener('click', fermer);
  relire.addEventListener('click', () => void charger());
  dialogue.addEventListener('close', () => { if (!dialogue.open) reinitialiser(); });
  return { bouton, dialogue, fermer };
}
