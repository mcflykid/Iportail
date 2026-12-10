import { el, jsonGet, api } from '/app/socle.js';
import { lienTelecharger } from './consultation-fichiers.js';
import { RACINE, SOURCES_LANCEMENT } from './libelles-atelier.js';
import { horodatage, tailleFichier, nombre, pictogrammer } from './cartes-suivi.js';

export function creerNavigationFichiers({ sessionAtelier, autorise, resumeLancement, confirmation,
  ouvrirConfirmation, historique, etatFiche, dialogueFiche, apercuFichier, titreFichiers, etatFichiers,
  retourLancement, retourGestion, resultatsGestion, gestionFichiers, fichiersImprimante, sourceFichiers,
  quotaFichiers, dossierCloud, filtreDossier, fichiersPrecedents, fichiersSuivants, relireFichiers,
  listeFichiers, choisirFichiers, gererSelection, nombreSelection, envoiFichier, fileAttente, panneauCloud,
  fichiers, nomImprimante, indiquerOperation }) {
  let suiteFichiers = false;
  function paginationFichiers(bloquee) {
    fichiersPrecedents.setAttribute('aria-disabled', String(bloquee || sessionAtelier.pageFichiers <= 1));
    fichiersSuivants.setAttribute('aria-disabled', String(bloquee || !suiteFichiers));
  }

  let modeSelectionFichiers = false;
  let casesFichiers = [], destinationsFichiers = [];
  const limiteSelectionFichiers = 4;

  function actualiserSelectionFichiers() {
    const autorisee = sessionAtelier.dernier?.commandes_actives === true && casesFichiers.length >= 2;
    choisirFichiers.hidden = !autorisee;
    const active = autorisee && modeSelectionFichiers;
    const nombre = casesFichiers.filter(({ caseFichier }) => caseFichier.checked).length;
    choisirFichiers.textContent = active ? 'Quitter la sélection' : 'Sélectionner';
    gererSelection.hidden = nombreSelection.hidden = !active;
    gererSelection.disabled = nombre < 2;
    nombreSelection.textContent = nombre + ' sur ' + limiteSelectionFichiers + ' sélectionnés';
    for (const { caseFichier, actions } of casesFichiers) {
      caseFichier.hidden = !active;
      caseFichier.disabled = !active || (nombre >= limiteSelectionFichiers && !caseFichier.checked);
      if (actions) actions.hidden = active;
    }
  }

  function quitterSelectionFichiers() {
    modeSelectionFichiers = false;
    for (const { caseFichier } of casesFichiers) caseFichier.checked = false;
    actualiserSelectionFichiers();
  }

  choisirFichiers.addEventListener('click', () => {
    if (modeSelectionFichiers) quitterSelectionFichiers();
    else {
      modeSelectionFichiers = true;
      retourGestion.textContent = '';
      resultatsGestion.hidden = true;
      actualiserSelectionFichiers();
    }
  });
  gererSelection.addEventListener('click', () => {
    const selection = casesFichiers.filter(({ caseFichier }) => caseFichier.checked).map(({ fichier }) => fichier);
    gestionFichiers.ouvrir(selection, gererSelection, destinationsFichiers);
  });

  async function chargerFichiers(reference, page) {
    if (sourceFichiers.value !== 'cloud' || fichiers.hidden || !sessionAtelier.visible || !autorise()) return;
    apercuFichier.fermer();
    gestionFichiers.fermer();
    casesFichiers = [];
    quitterSelectionFichiers();
    sessionAtelier.requeteFichiers?.abort();
    const controle = new AbortController();
    sessionAtelier.requeteFichiers = controle;
    paginationFichiers(true);
    listeFichiers.setAttribute('aria-busy', 'true');
    listeFichiers.replaceChildren();
    quotaFichiers.textContent = '';
    etatFichiers.textContent = 'Lecture des fichiers Cloud…';
    try {
      const parametres = new URLSearchParams({ page, dossier: reference });
      const r = await jsonGet(RACINE + 'fichiers-cloud?' + parametres, { signal: controle.signal });
      if (controle.signal.aborted || !sessionAtelier.visible || fichiers.hidden || !autorise()) return;
      if (r.etat === 'dossier_indisponible' && reference !== 'racine') return void chargerFichiers('racine', 1);
      if (r.etat !== 'disponible') throw new Error();
      const chemins = new Map([['racine', '']]);
      const options = [el('option', { value: 'racine', texte: 'Racine' })];
      for (const dossier of r.dossiers) {
        const parent = chemins.get(dossier.parent);
        if (parent === undefined) continue;
        const chemin = parent ? parent + ' › ' + dossier.nom : dossier.nom;
        chemins.set(dossier.reference, chemin);
        options.push(el('option', { value: dossier.reference, texte: chemin }));
      }
      dossierCloud.replaceChildren(...options);
      dossierCloud.value = reference;
      filtreDossier.hidden = options.length <= 1;
      sessionAtelier.dossierActif = reference;
      sessionAtelier.pageFichiers = page;
      suiteFichiers = r.suite && page < 1000;
      etatFichiers.textContent = r.fichiers.length ? 'Page ' + page : 'Ce dossier ne contient aucun fichier sur cette page.';
      quotaFichiers.textContent = r.quota
        ? tailleFichier(r.quota.utilise) + ' utilisés sur ' + tailleFichier(r.quota.total)
        : 'Quota indisponible.';
      destinationsFichiers = [...chemins].filter(([ref]) => ref !== 'racine' && ref !== reference);
      listeFichiers.replaceChildren(...r.fichiers.map(fichier => {
        const actions = [
          fichier.apercu && pictogrammer(el('button', { type: 'button', texte: 'Afficher l’aperçu',
            'aria-label': 'Aperçu de ' + fichier.nom, 'aria-haspopup': 'dialog',
            onclick: event => apercuFichier.ouvrir(fichier, event.currentTarget) }), 'apercu'),
          fichier.telechargeable && pictogrammer(lienTelecharger(fichier), 'telecharger'),
          sessionAtelier.dernier?.commandes_actives === true && pictogrammer(el('button', { type: 'button', texte: 'Gérer',
            'aria-label': 'Gérer ' + fichier.nom, 'aria-haspopup': 'dialog',
            onclick: event => gestionFichiers.ouvrir(fichier, event.currentTarget, destinationsFichiers) }), 'gerer'),
          sessionAtelier.dernier?.commandes_actives && fichier.gcode_associe && /\.gcode$/i.test(fichier.nom)
            && pictogrammer(el('button', { type: 'button', texte: 'Préparer l’impression',
              'aria-label': 'Préparer l’impression de ' + fichier.nom,
              'aria-haspopup': 'dialog', onclick: event => void preparerLancement(fichier, event.currentTarget) }), 'imprimer'),
          sessionAtelier.dernier?.commandes_actives && sessionAtelier.dernier.imprimante && fichier.gcode_associe && /\.gcode$/i.test(fichier.nom)
            && pictogrammer(el('button', { type: 'button', texte: 'Ajouter à la file d’attente',
              'aria-label': 'Ajouter ' + fichier.nom + ' à la file d’attente',
              'data-ajout-file': '', 'aria-disabled': String(fileAttente.occupee()),
              onclick: event => void fileAttente.ajouter(fichier, event.currentTarget) }), 'file'),
        ].filter(Boolean);
        const caseFichier = el('input', { type: 'checkbox', hidden: true, disabled: true, onchange: actualiserSelectionFichiers });
        const groupeActions = actions.length ? el('div', { classe: 'atelier3d-actions atelier3d-actions-fichier' }, actions) : null;
        casesFichiers.push({ caseFichier, fichier, actions: groupeActions });
        return el('li', {},
          el('label', { classe: 'atelier3d-selection-fichier' }, caseFichier, el('strong', { texte: fichier.nom, title: fichier.nom })),
          el('span', { texte: [tailleFichier(fichier.octets), fichier.gcode_associe && 'G-code associé'].filter(Boolean).join(' · ') }),
          fichier.ajoute_le ? horodatage(fichier.ajoute_le) : null,
          groupeActions);
      }));
      actualiserSelectionFichiers();
      return r.fichiers;
    } catch {
      if (!controle.signal.aborted && sessionAtelier.visible && !fichiers.hidden && autorise()) {
        etatFichiers.textContent = 'Les fichiers Cloud sont indisponibles.';
        quotaFichiers.textContent = '';
        listeFichiers.replaceChildren();
        suiteFichiers = false;
      }
    } finally {
      if (sessionAtelier.requeteFichiers === controle) {
        sessionAtelier.requeteFichiers = null;
        paginationFichiers(false);
        listeFichiers.removeAttribute('aria-busy');
      }
    }
  }
  filtreDossier.addEventListener('submit', event => {
    event.preventDefault();
    void chargerFichiers(dossierCloud.value, 1);
  });
  fichiersPrecedents.addEventListener('click', () => {
    if (!sessionAtelier.requeteFichiers && sessionAtelier.pageFichiers > 1) void chargerFichiers(sessionAtelier.dossierActif, sessionAtelier.pageFichiers - 1);
  });
  fichiersSuivants.addEventListener('click', () => {
    if (!sessionAtelier.requeteFichiers && suiteFichiers) void chargerFichiers(sessionAtelier.dossierActif, sessionAtelier.pageFichiers + 1);
  });
  relireFichiers.addEventListener('click', () => {
    void chargerFichiers(sessionAtelier.dossierActif, sessionAtelier.pageFichiers);
    void fileAttente.charger();
  });
  sourceFichiers.addEventListener('change', afficherSourceFichiers);

  function afficherSourceFichiers() {
    const source = sourceFichiers.value;
    const cloud = source === 'cloud';
    panneauCloud.hidden = !cloud;
    fichiersImprimante.element.hidden = cloud;
    apercuFichier.fermer();
    gestionFichiers.fermer();
    retourLancement.textContent = '';
    titreFichiers.textContent = cloud ? 'Fichiers Cloud' : source === 'usb' ? 'Fichiers sur clé USB' : 'Fichiers internes';
    if (cloud) {
      fichiersImprimante.fermer();
      void chargerFichiers('racine', 1);
    } else {
      envoiFichier.annulerPreparation();
      sessionAtelier.requeteFichiers?.abort();
      void fichiersImprimante.charger(source);
    }
    fileAttente.synchroniser();
  }

  function lancementPossible(resultat) {
    return resultat?.commandes_actives && resultat.etat === 'disponible' && resultat.imprimante &&
      (!resultat.filament_ace || ['termine', 'repos_retabli'].includes(resultat.filament_ace.phase)) && resultat.machine?.statut?.valeur === 'au_repos' && resultat.machine.statut.fraicheur === 'fraiche';
  }

  async function preparerLancement(fichier, bouton, encoreActif, action = 'lancer') {
    const reimpression = action === 'reimprimer';
    const contexteActif = () => reimpression ? dialogueFiche.open && !historique.hidden
      : !fichiers.hidden && (action !== 'lancer-file-attente' || encoreActif?.() === true);
    if (sessionAtelier.operationEnCours || confirmation.open || !sessionAtelier.visible || !autorise() || !contexteActif() || encoreActif?.() === false) return;
    const retour = reimpression ? etatFiche : retourLancement;
    if (!lancementPossible(sessionAtelier.dernier)) {
      retour.textContent = 'Sélectionnez une imprimante en ligne et au repos.';
      return;
    }
    const imprimante = sessionAtelier.dernier.imprimante;
    indiquerOperation(true);
    retour.textContent = 'Vérification du fichier, de l’imprimante et des bobines…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer',
      { method: 'POST', corps: { reference: fichier.reference } });
    indiquerOperation(false);
    if (encoreActif?.() === false) {
      retour.textContent = '';
      return;
    }
    if (!sessionAtelier.visible || !autorise() || !contexteActif() || !bouton.isConnected) return;
    const plan = r.donnees;
    if (!r.ok || !lancementPossible(sessionAtelier.dernier) || plan?.imprimante !== imprimante || sessionAtelier.dernier.imprimante !== imprimante ||
        typeof plan.fichier !== 'string' || !plan.fichier || (!reimpression && plan.fichier !== fichier.nom) ||
        !Array.isArray(plan.bobines) || !plan.bobines.length ||
        !/^[a-f0-9]{32}$/.test(plan.jeton ?? '')) {
      retour.textContent = 'Lancement indisponible. Vérifiez le fichier, l’état de l’imprimante et la correspondance des bobines.';
      return;
    }
    retour.textContent = '';
    const saisieRequise = action !== 'lancer' || Boolean(encoreActif);
    resumeLancement.replaceChildren(el('li', { texte: plan.fichier }), el('li', { texte: SOURCES_LANCEMENT[action] }),
      ...plan.bobines.map(bobine => el('li', { texte: bobine })),
      ...(Array.isArray(plan.alertes) ? plan.alertes : []).map(alerte => el('li', { classe: 'atelier3d-alerte-prevol',
        texte: 'Reste estimé insuffisant : ACE ' + alerte.ace + ', emplacement ' + alerte.emplacement + ', environ ' +
          nombre(alerte.restant_g, ' g') + ' pour ' + nombre(alerte.besoin_g, ' g') + ' demandés' +
          (alerte.relais.length ? ' (relais compris)' : '') + '. Estimation sur une bobine de 1 kg ; le lancement reste possible.' })));
    ouvrirConfirmation({ jeton: plan.jeton, imprimante, action, saisieRequise, contexteActif }, {
      question: reimpression ? 'Réimprimer ?' : 'Lancer l’impression ?', cible: nomImprimante(imprimante),
      bouton: reimpression ? 'Réimprimer' : 'Lancer l’impression', lancement: true, saisie: saisieRequise }, bouton);
  }

  function reinitialiserFichiers() {
    sessionAtelier.dossierActif = 'racine';
    sessionAtelier.pageFichiers = 1;
    casesFichiers = [];
    destinationsFichiers = [];
    quitterSelectionFichiers();
  }

  return { reinitialiserFichiers, actualiserSelectionFichiers, quitterSelectionFichiers, chargerFichiers, afficherSourceFichiers,
    lancementPossible, preparerLancement };
}
