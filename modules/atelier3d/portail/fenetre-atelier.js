import { equiperFenetre } from '/app/socle.js';

export function ouvrirFenetreAtelier({ sessionAtelier, source, autorise, dialogue, boutonsActualiser,
  retourSuivi, barre, statut, zoneAce, apercuFile, alerteMachine, alertesThermiques, retour, email, password,
  enregistrer, reconnecter, dissocier, saisieDissociation, confirmerDissociation, confirmationCompte,
  formulaire, camera, consignes, confirmation, boiteNotifications, vueNotifications, historique,
  dialogueFiche, apercuFichier, gestionFichiers, fichiersImprimante, sourceFichiers, envoiFichier, fichiers,
  choisir, retourSelection, entretien, diagnostic, micrologiciel, renommage, tendances, catalogueFilaments,
  chargerFichiers, fermerConsignes, fermerDetail, chargerHistorique, charger, modifier }) {
  formulaire.addEventListener('submit', event => {
    event.preventDefault();
    if (enregistrer.disabled) return;
    const identifiants = { email: email.value, password: password.value };
    password.value = '';
    void modifier('compte', identifiants, retour, 'Association en cours…',
      'Compte associé.', 'Association refusée ou indisponible.');
  });
  reconnecter.addEventListener('click', () => {
    void modifier('reconnexion', {}, retour, 'Reconnexion en cours…',
      'Compte reconnecté.', 'Reconnexion refusée ou indisponible.');
  });
  dissocier.addEventListener('click', () => {
    if (dissocier.disabled || !sessionAtelier.visible || !autorise()) return;
    saisieDissociation.value = '';
    confirmerDissociation.disabled = true;
    dissocier.focus({ preventScroll: true });
    confirmationCompte.showModal();
  });
  saisieDissociation.addEventListener('input', () => {
    confirmerDissociation.disabled = saisieDissociation.value !== 'DISSOCIER';
  });
  confirmationCompte.addEventListener('close', () => {
    const choix = confirmationCompte.returnValue;
    const saisie = saisieDissociation.value;
    confirmationCompte.returnValue = saisieDissociation.value = '';
    if (choix !== 'dissocier' || saisie !== 'DISSOCIER' || !sessionAtelier.visible || !autorise()) return;
    void modifier('dissociation', { saisie }, retour, 'Dissociation en cours…',
      'Compte dissocié.', 'La dissociation n’a pas abouti. Réessayez.');
  });
  choisir.addEventListener('change', () => {
    if (choisir.value === sessionAtelier.dernier?.imprimante) return;
    void modifier('imprimante', { id: choisir.value }, retourSelection, 'Sélection en cours…',
      'Imprimante sélectionnée.', 'Sélection indisponible. Actualisez le catalogue.');
  });
  for (const bouton of boutonsActualiser) bouton.addEventListener('click', () => void charger());

  const fenetre = equiperFenetre(dialogue, barre, {
    id: 'atelier3d', titre: 'Atelier 3D', systeme: 'atelier3d', source, autorise, privee: true, ouvrir: false,
    focusInitial: retourSuivi,
    surVisibilite(affichee) {
      sessionAtelier.visible = affichee;
      if (!sessionAtelier.visible) {
        camera.fermer();
        envoiFichier.annulerPreparation();
        if (confirmation.open) confirmation.close('annuler');
        if (confirmationCompte.open) confirmationCompte.close('annuler');
        catalogueFilaments.fermer();
        entretien.fermer();
        diagnostic.fermer();
        micrologiciel.fermer();
        renommage.fermer();
        fermerConsignes();
        apercuFichier.fermer();
        gestionFichiers.fermer();
        tendances.fermer();
        fermerDetail();
        sessionAtelier.requete?.abort();
        sessionAtelier.requeteHistorique?.abort();
        sessionAtelier.requeteFichiers?.abort();
        fichiersImprimante.fermer();
        password.value = '';
      } else {
        void charger();
        if (!historique.hidden && !vueNotifications.hidden) void boiteNotifications.lire();
        else if (!historique.hidden) void chargerHistorique(sessionAtelier.pageHistorique);
        if (!fichiers.hidden && sourceFichiers.value === 'cloud') void chargerFichiers(sessionAtelier.dossierActif, sessionAtelier.pageFichiers);
        else if (!fichiers.hidden) fichiersImprimante.actualiser();
      }
    },
  });
  const minuterie = setInterval(() => { if (!document.hidden) void charger(); }, 20_000);
  const ajusterFile = () => apercuFile.ajuster();
  addEventListener('resize', ajusterFile);
  // Une alerte qui apparaît ou une police plus haute réduit la place sans redimensionner la fenêtre.
  const observateurFile = new ResizeObserver(ajusterFile);
  for (const n of [statut, alerteMachine, alertesThermiques.element, zoneAce]) observateurFile.observe(n);
  dialogue.addEventListener('close', () => {
    sessionAtelier.ferme = true;
    apercuFile.oublier();
    removeEventListener('resize', ajusterFile);
    observateurFile.disconnect();
    camera.detruire();
    confirmation.remove();
    confirmationCompte.remove();
    fermerDetail();
    dialogueFiche.remove();
    tendances.fermer();
    tendances.dialogue.remove();
    catalogueFilaments.fermer();
    catalogueFilaments.dialogue.remove();
    entretien.fermer();
    diagnostic.fermer();
    micrologiciel.fermer();
    diagnostic.dialogue.remove();
    micrologiciel.dialogue.remove();
    renommage.fermer();
    renommage.dialogue.remove();
    for (const { feuille } of Object.values(consignes)) feuille.remove();
    apercuFichier.fermer();
    apercuFichier.dialogue.remove();
    gestionFichiers.fermer();
    gestionFichiers.dialogue.remove();
    sessionAtelier.requeteHistorique?.abort();
    sessionAtelier.requeteFichiers?.abort();
    fichiersImprimante.fermer();
    clearInterval(minuterie);
    dialogue.remove();
  }, { once: true });
  fenetre.montrer();
  return dialogue;
}
