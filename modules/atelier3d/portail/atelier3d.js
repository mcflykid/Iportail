import { restaurerFenetre, actionBarre, equiperBarreApp, el } from '/app/socle.js';
import { creerAlertesThermiques } from './alertes-thermiques.js';
import { creerTendances } from './tendances.js';
import { creerParc } from './parc.js';
import { creerApercuFichier } from './consultation-fichiers.js';
import { creerEnvoiFichier } from './envoi-fichier.js';
import { creerEntretien } from './entretien.js';
import { creerRenommage } from './renommage.js';
import { creerDiagnostic } from './diagnostic.js';
import { creerMicrologiciel } from './micrologiciel.js';
import { creerCommandes, creerMedia } from './maintenant.js';
import { creerOriginaux } from './originaux.js';
import { creerGestionFichiers } from './gestion-fichiers.js';
import { creerFichiersImprimante } from './fichiers-imprimante.js';
import { creerAppareil } from './appareil.js';
import { creerTimelapses } from './videos-camera.js';
import { creerVisionneuseCamera } from './visionneuse-camera.js';
import { creerCatalogueFilaments } from './filaments.js';
import { FAMILLES_CONSIGNE, valeurChauffe, valeurOption } from './consignes.js';
import { PROFILS_ACE } from './profils-ace.js';
import { PLAGE_PAR_DEFAUT, PLAGES_HISTORIQUE } from './historique.js';
import { complementNonLus, creerNotificationsAnycubic } from './notifications-anycubic.js';
import { RACINE, RECUPERER_CERTIFICATS, ACTIONS_IMPRESSION, ACTIONS_FILAMENT, MODIFIER_BOBINE, ACTIONS_ACE,
  SAISIE_PLATEAU, IMPRESSIONS } from './libelles-atelier.js';
import { horodatage, tailleFichier, nombre, duree } from './cartes-suivi.js';
import { creerRenduSuivi } from './rendu-suivi.js';
import { creerNavigationFichiers } from './navigation-fichiers.js';
import { creerPilotageMachine } from './pilotage-machine.js';
import { creerNavigationHistorique } from './navigation-historique.js';
import { creerActualisationAtelier } from './actualisation-atelier.js';
import { ouvrirFenetreAtelier } from './fenetre-atelier.js';

// Action intermodule explicitement déclarée dans le manifeste : seul le lecteur Atelier connaît ses routes vidéo.
export const actions = Object.freeze({
  cameraMaison({ autorise, surFermeture }) {
    if (typeof autorise !== 'function' || (surFermeture !== undefined && typeof surFermeture !== 'function')) return null;
    return creerVisionneuseCamera({ fenetre: true, surFermeture,
      autorise: id => /^[a-f0-9]{32}$/.test(id ?? '') && autorise() });
  },
});

export function ouvrirApp({ source, autorise }) {
  if (!autorise()) return null;
  if (restaurerFenetre('atelier3d')) return document.querySelector('.atelier3d-fenetre');
  // Déjà ouverte : une seconde instance doublerait l’aperçu de la file et ses lectures (#574).
  const ouverte = document.querySelector('dialog.atelier3d-fenetre[open]');
  if (ouverte) return ouverte;
  const sessionAtelier = { requete: undefined, visible: false, ferme: false, dernier: undefined,
    ticketCommande: undefined, operationEnCours: false, requeteHistorique: undefined, pageHistorique: 1,
    requeteFichiers: undefined, pageFichiers: 1, dossierActif: 'racine' };
  const dialogue = el('dialog', { classe: 'atelier3d-fenetre', 'aria-labelledby': 'atelier3d-titre' });
  const actualiser = el('button', { type: 'button', texte: 'Actualiser' });
  const actualiserSuivi = actionBarre('Actualiser', 'actualiser');
  const parc = creerParc(horodatage, ouvrirDepuisParc);
  const boutonsActualiser = [actualiser, actualiserSuivi, parc.actualiser];
  const boutonParc = el('button', { type: 'button', texte: 'Parc', 'aria-controls': parc.element.id });
  const boutonReglages = el('button', { type: 'button', texte: 'Réglages', 'aria-controls': 'atelier3d-reglages' });
  const boutonHistorique = el('button', { type: 'button', texte: 'Historique', 'aria-controls': 'atelier3d-historique' });
  const boutonFichiers = el('button', { type: 'button', texte: 'Fichiers', 'aria-controls': 'atelier3d-fichiers' });
  const boutonEntretien = el('button', { type: 'button', texte: 'Entretien', 'aria-controls': 'atelier3d-entretien' });
  const retourSuivi = el('button', { type: 'button', texte: 'Maintenant', 'aria-controls': 'atelier3d-suivi', 'aria-pressed': 'true' });
  // Barre d’app commune (#431), variante à contrôle segmenté comme le Calendrier : les rubriques au centre, toujours
  // sur une ligne ; « Atelier 3D » reste le nom de la fenêtre pour les lecteurs d’écran.
  const titre = el('h1', { id: 'atelier3d-titre', classe: 'sr-only', texte: 'Atelier 3D' });
  const segments = el('div', { classe: 'atelier3d-segments verre-reflet', role: 'group', 'aria-label': 'Rubriques de l’Atelier 3D' },
    retourSuivi, boutonFichiers, boutonHistorique, boutonEntretien, boutonParc, boutonReglages);
  // Une réponse marquée « demonstration » vient d’un jeu de données fictives : la barre le dit en permanence.
  const pastilleDemo = el('span', { classe: 'atelier3d-demonstration', role: 'note', hidden: true, texte: 'Démonstration',
    title: 'Données fictives : aucune imprimante réelle' });
  const barre = equiperBarreApp(el('header', { classe: 'atelier3d-entete' }, titre), { centre: segments, fin: [pastilleDemo, actualiserSuivi] });
  const statut = el('p', { role: 'status', tabindex: '-1', classe: 'atelier3d-statut', texte: 'Lecture du Cloud Anycubic…' });
  // Résumé : trois zones persistantes ; seules les cartes de mesures sont reconstruites à chaque lecture,
  // pour ne pas déplacer le focus posé sur une commande, la caméra ou le journal.
  const infosBandeau = el('div', { classe: 'atelier3d-infos-impression' });
  const zoneChronologie = el('div', { classe: 'atelier3d-zone-chronologie' });
  const colonneMachine = el('div', { classe: 'atelier3d-colonne atelier3d-colonne-machine' });
  const zoneAce = el('div', { classe: 'atelier3d-zone-ace' });
  const zoneStatistiques = el('div', { classe: 'atelier3d-zone-statistiques' });
  const colonneAce = el('div', { classe: 'atelier3d-colonne atelier3d-colonne-ace' }, zoneAce);
  const alerteMachine = el('section', { classe: 'atelier3d-carte atelier3d-alerte-machine',
    'aria-labelledby': 'atelier3d-alerte-titre', hidden: true });
  const provenanceAlerte = el('p');
  const alertesThermiques = creerAlertesThermiques(actualiserSuivi, nombre, duree, horodatage);
  const retour = el('p', { role: 'status' });
  const statutCompte = el('p', { texte: 'Vérification du compte…' });
  const email = el('input', { type: 'email', required: true, autocomplete: 'username', maxlength: 320 });
  const password = el('input', { type: 'password', required: true, autocomplete: 'current-password', maxlength: 512 });
  const enregistrer = el('button', { type: 'submit', texte: 'Associer le compte', disabled: true });
  const reconnecter = el('button', { type: 'button', texte: 'Reconnecter le compte', hidden: true, disabled: true });
  const dissocier = el('button', { type: 'button', texte: 'Dissocier le compte', 'aria-haspopup': 'dialog', hidden: true });
  const titreDissociation = el('h1', { id: 'atelier3d-titre-dissociation', texte: 'Dissocier le compte Anycubic' });
  const effetsDissociation = el('p', { id: 'atelier3d-effets-dissociation',
    texte: 'Iportail arrêtera les flux Anycubic et supprimera les accès enregistrés. Les données locales et les certificats MQTT seront conservés.' });
  const saisieDissociation = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'characters',
    spellcheck: 'false', maxlength: 9 });
  const confirmerDissociation = el('button', { type: 'submit', value: 'dissocier', texte: 'Dissocier', disabled: true });
  const confirmationCompte = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte',
    'aria-labelledby': titreDissociation.id, 'aria-describedby': effetsDissociation.id },
  titreDissociation, effetsDissociation, el('form', { method: 'dialog' },
    el('div', { classe: 'atelier3d-saisie-arret' }, el('label', {}, 'Saisissez DISSOCIER', saisieDissociation)),
    el('div', { classe: 'atelier3d-actions' },
      el('button', { type: 'submit', value: 'annuler', autofocus: true, texte: 'Annuler' }), confirmerDissociation)));
  const formulaire = el('form', { method: 'post' }, el('label', {}, 'Adresse e-mail', email),
    el('label', {}, 'Mot de passe Anycubic', password), enregistrer);
  const compte = el('details', { classe: 'atelier3d-carte' }, el('summary', { texte: 'Compte Anycubic' }),
    statutCompte, reconnecter, dissocier,
    el('p', { texte: 'Iportail conserve les identifiants Anycubic dans son volume privé pour renouveler la session.' }),
    formulaire, retour);
  const boutonCertificatsSuivi = el('button', { type: 'button', classe: 'atelier3d-certificats-action',
    texte: RECUPERER_CERTIFICATS, hidden: true });
  const retourCertificatsSuivi = el('span', { role: 'status' });
  const suiviCertificats = el('div', { classe: 'atelier3d-certificats-suivi' }, retourCertificatsSuivi, boutonCertificatsSuivi);
  const boutonsCommande = Object.fromEntries(Object.entries(ACTIONS_IMPRESSION).map(([action, spec]) =>
    [action, el('button', { type: 'button', texte: spec.bouton, 'aria-haspopup': 'dialog', 'data-action': action })]));
  const retourCommande = el('span', { role: 'status' });
  const listeCommandes = el('ul', { classe: 'atelier3d-impressions' });
  const etatJournal = el('p', { role: 'status' });
  const journal = el('details', {}, el('summary', { texte: 'Journal des commandes' }), etatJournal, listeCommandes);
  const commandes = el('section', { classe: 'atelier3d-commandes', 'aria-label': 'Commandes', hidden: true },
    el('div', { classe: 'atelier3d-actions atelier3d-pilotage' }, ...Object.values(boutonsCommande), retourCommande));
  const videos = creerTimelapses(() => sessionAtelier.visible && autorise() && sessionAtelier.dernier?.imprimante);
  const boutonCamera = el('button', { type: 'button', texte: 'Afficher la caméra',
    hidden: true, 'aria-haspopup': 'dialog' });
  const camera = creerVisionneuseCamera({ integree: true,
    autorise: imprimante => sessionAtelier.visible && !suivi.hidden && autorise() && sessionAtelier.dernier?.imprimante === imprimante &&
      sessionAtelier.dernier.camera_disponible === true,
    surCommande: () => void pilotage.chargerJournal(),
  });
  boutonCamera.addEventListener('click', () => camera.ouvrir(sessionAtelier.dernier?.imprimante, boutonCamera));
  const consigneCamera = el('p', { texte: 'Caméra indisponible pour cette imprimante.' });
  const tuileCamera = el('section', { classe: 'atelier3d-tuile-camera', 'aria-label': 'Caméra' },
    consigneCamera, camera.zone);
  // Grande carte : l’image (aperçu ou caméra), la progression, puis Pause et Arrêter.
  const media = creerMedia({ tuileCamera, boutonCamera, camera, videos });
  const bandeau = el('section', { classe: 'atelier3d-bandeau', 'aria-labelledby': 'atelier3d-impression-active' },
    media.element, infosBandeau, commandes);
  const boutonSechage = el('button', { type: 'button', hidden: true });
  const boutonRelais = el('button', { type: 'button', hidden: true });
  const retourSechage = el('p', { role: 'status', hidden: true });
  const choixBobine = el('select', { id: 'atelier3d-choix-bobine' });
  const boutonCharger = el('button', { type: 'button', 'aria-haspopup': 'dialog', disabled: true,
    texte: ACTIONS_FILAMENT.charger.bouton });
  const boutonDecharger = el('button', { type: 'button', 'aria-haspopup': 'dialog', hidden: true,
    texte: ACTIONS_FILAMENT.decharger.bouton });
  const choixChargement = el('div', { classe: 'atelier3d-choix-bobine', hidden: true },
    el('label', { for: choixBobine.id, texte: 'Bobine à charger' }), choixBobine, boutonCharger);
  const emplacementConfiguration = el('select', { id: 'atelier3d-configuration-emplacement' });
  const profilConfiguration = el('select', { id: 'atelier3d-configuration-profil' },
    el('option', { value: '', texte: 'Choisir un profil', disabled: true, selected: true }),
    ...Object.entries(PROFILS_ACE).map(([value, profil]) => el('option', { value, texte: profil.nom })));
  const boutonConfiguration = el('button', { type: 'button', texte: ACTIONS_ACE[MODIFIER_BOBINE].bouton, disabled: true });
  const configurationAce = el('details', { hidden: true },
    el('summary', { texte: 'Configurer un emplacement' }),
    el('div', { classe: 'atelier3d-choix-bobine' },
      el('label', { for: emplacementConfiguration.id, texte: 'Emplacement sans RFID' }), emplacementConfiguration,
      el('label', { for: profilConfiguration.id, texte: 'Profil de la bobine' }), profilConfiguration, boutonConfiguration));
  const etatFilament = el('p', { role: 'status' });
  // Réglages machine de la carte Kobra : un bouton par famille, chacun ouvre sa feuille (une ligne au plus).
  const consignes = Object.fromEntries(Object.entries(FAMILLES_CONSIGNE).map(([action, famille]) => {
    const prefixe = 'atelier3d-' + action;
    // Chaque cible porte ses boutons et la façon de lire leur valeur : champ saisi, ou valeur fixe d’interrupteur.
    const cibles = Object.fromEntries(Object.entries(famille.cibles).map(([cible, spec]) => {
      if (famille.interrupteur) {
        const etat = el('p', { id: prefixe + '-' + cible + '-etat' });
        const boutons = famille.interrupteur.map(option => ({ option, valeur: (resultat = sessionAtelier.dernier) => valeurOption(resultat, option),
          bouton: el('button', { type: 'button', texte: option.bouton, 'aria-describedby': etat.id, disabled: true }) }));
        const ligne = el('div', {}, etat, el('div', { classe: 'atelier3d-actions' }, ...boutons.map(({ bouton }) => bouton)));
        return [cible, { champ: null, etat, boutons, ligne }];
      }
      const champ = el('input', { type: 'number', inputmode: 'numeric', step: '1', min: '0', id: prefixe + '-' + cible, disabled: true });
      const bouton = el('button', { type: 'button', texte: spec.bouton, 'aria-haspopup': famille.question && 'dialog', disabled: true });
      const ligne = el('div', { classe: 'atelier3d-choix-bobine' },
        el('label', { for: champ.id, texte: spec.libelle + ' (' + famille.unite + ')' }), champ, bouton);
      return [cible, { champ, etat: null, boutons: [{ bouton, valeur: () => valeurChauffe(champ.value) }], ligne }];
    }));
    const retour = el('p', { role: 'status' });
    const aide = el('p', { id: prefixe + '-aide' });
    // Le nom accessible complet commence par le libellé visible ; l’infobulle le reprend.
    const ouvrir = el('button', { type: 'button', texte: famille.titre, 'aria-haspopup': 'dialog', hidden: true,
      'aria-label': famille.nom, title: famille.nom });
    const terminer = el('button', { type: 'button', texte: 'Terminé' });
    const feuille = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-consigne',
      'aria-labelledby': prefixe + '-titre', 'aria-describedby': aide.id },
    el('header', {}, el('h2', { id: prefixe + '-titre', texte: famille.titre }), terminer), aide,
    ...Object.values(cibles).map(({ ligne }) => ligne), retour);
    terminer.addEventListener('click', () => feuille.close());
    return [action, { action, famille, cibles, retour, aide, ouvrir, feuille }];
  }));
  const ouverturesConsigne = Object.values(consignes).map(({ ouvrir }) => ouvrir);
  const reglagesMachine = Object.values(consignes).filter(({ famille }) => !famille.carte).map(({ ouvrir }) => ouvrir);
  const reglageVitesse = Object.values(consignes).find(({ famille }) => famille.carte === 'ventilation')?.ouvrir ?? null;
  const pilotageAce = el('div', {}, el('div', { classe: 'atelier3d-actions' }, boutonSechage, boutonDecharger, boutonRelais),
    choixChargement, configurationAce, retourSechage, etatFilament);
  // La provenance de chaque mesure reste lue par les lecteurs d’écran ; ce bouton de Réglages › Avancé l’affiche
  // pour tous, au toucher comme au clavier, dans Maintenant et dans les mesures de l’Historique.
  const boutonProvenance = el('button', { type: 'button', classe: 'atelier3d-bouton-provenance',
    texte: 'Afficher la provenance des mesures', 'aria-pressed': 'false' });
  const zoneThermique = el('div', { classe: 'atelier3d-zone-thermique' });
  // Maintenant : la grande carte à gauche ; la Kobra, le filament et la file à droite. Le message d’état
  // n’apparaît qu’en cas de lecture ou de problème ; courbes, chronologie et statistiques vont dans l’Historique.
  const commandesKobra = creerCommandes();
  const appareil = creerAppareil({ sessionAtelier, autorise, charger, nomImprimante, consignes, boutonsCommande,
    indiquerOperation, ouvrirConfirmation, preparerImpression: (...args) => pilotage.preparerImpression(...args),
    ouvrirConsigne: (...args) => pilotage.ouvrirConsigne(...args) });
  const fermerAppareil = () => {
    if (appareil.dialogue.open) appareil.dialogue.close();
    if (videos.dialogue.open) videos.dialogue.close();
  };
  const grille = el('div', { classe: 'atelier3d-grille', 'aria-busy': 'true' }, bandeau,
    el('div', { classe: 'atelier3d-colonne atelier3d-colonne-droite' }, colonneMachine, colonneAce));
  // Les alertes s’affichent en tête de la grande carte : l’image y rétrécit pour leur faire place, sans faire défiler l’écran.
  bandeau.prepend(alerteMachine, alertesThermiques.element);
  const suivi = el('div', { id: 'atelier3d-suivi' }, statut, suiviCertificats, grille);
  boutonProvenance.addEventListener('click', () => {
    const affichee = boutonProvenance.getAttribute('aria-pressed') !== 'true';
    boutonProvenance.setAttribute('aria-pressed', String(affichee));
    for (const zone of [corps, commandesKobra.feuille]) zone.classList.toggle('atelier3d-provenance-visible', affichee);
  });
  const titreConfirmation = el('h1', { id: 'atelier3d-titre-commande' });
  const nomCommande = el('p', { id: 'atelier3d-cible-commande' });
  const avertissementCommande = el('p', { id: 'atelier3d-avertissement-commande', hidden: true });
  const confirmer = el('button', { type: 'submit', value: 'confirmer' });
  // Seuls certains lancements gardent la saisie du contrôle du plateau ; les autres commandes n’en ont plus (#895).
  const saisieArret = el('input', { id: 'atelier3d-saisie-arret', type: 'text',
    autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: 32 });
  const etapeArret = el('div', { classe: 'atelier3d-saisie-arret', hidden: true },
    el('label', { for: saisieArret.id, texte: 'Saisissez ' + SAISIE_PLATEAU + ' pour confirmer.' }), saisieArret);
  const plateauDegage = el('input', { type: 'checkbox' });
  const resumeLancement = el('ul', { classe: 'atelier3d-impressions' });
  const etapeLancement = el('div', { hidden: true }, resumeLancement,
    el('label', { classe: 'atelier3d-confirmation-plateau' }, plateauDegage, 'Le plateau est dégagé et les bobines indiquées sont prêtes.'));
  const formulaireCommande = el('form', { method: 'dialog' }, etapeLancement, etapeArret,
    el('div', { classe: 'atelier3d-actions' },
      el('button', { type: 'submit', value: 'annuler', autofocus: true, texte: 'Annuler' }), confirmer));
  const confirmation = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte',
    'aria-labelledby': titreConfirmation.id, 'aria-describedby': nomCommande.id + ' ' + avertissementCommande.id },
    titreConfirmation, nomCommande, avertissementCommande, formulaireCommande);
  function actualiserConfirmation() {
    confirmer.disabled = (!etapeArret.hidden && saisieArret.value !== SAISIE_PLATEAU) ||
      (!etapeLancement.hidden && !plateauDegage.checked);
  }
  saisieArret.addEventListener('input', actualiserConfirmation);
  plateauDegage.addEventListener('change', actualiserConfirmation);
  saisieArret.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!confirmer.disabled) formulaireCommande.requestSubmit(confirmer);
  });
  formulaireCommande.addEventListener('submit', event => {
    if (!etapeArret.hidden && event.submitter !== confirmer) {
      if (event.submitter?.value !== 'annuler') event.preventDefault();
    } else if (event.submitter === confirmer && confirmer.disabled) event.preventDefault();
  });
  // Confirmation d’un seul bouton (#895) : rouge pour l’arrêt, sans mot à taper. Le lancement ajoute
  // le contrôle du plateau et, selon la source, la saisie PLATEAU DÉGAGÉ.
  function ouvrirConfirmation(ticket, { question, cible, avertissement = '', bouton, destructif = false, lancement = false,
    saisie = false }, retourFocus) {
    sessionAtelier.ticketCommande = ticket;
    titreConfirmation.textContent = question;
    nomCommande.textContent = cible;
    avertissementCommande.textContent = avertissement;
    avertissementCommande.hidden = !avertissement;
    etapeLancement.hidden = !lancement;
    plateauDegage.checked = false;
    etapeArret.hidden = !saisie;
    saisieArret.value = '';
    confirmer.textContent = bouton;
    confirmer.classList.toggle('atelier3d-destructif', destructif);
    actualiserConfirmation();
    retourFocus.focus({ preventScroll: true });
    confirmation.showModal();
  }
  const titreHistorique = el('h2', { id: 'atelier3d-titre-historique', tabindex: '-1', texte: 'Historique des impressions' });
  const statutHistorique = el('p', { role: 'status' });
  const liste = el('ul', { classe: 'atelier3d-impressions' });
  const recherche = el('input', { type: 'search', placeholder: 'Ex. cube', maxlength: 120 });
  const filtre = el('select', { id: 'atelier3d-filtre-etat' },
    el('option', { value: '', texte: 'Tous les états' }),
    ...Object.entries(IMPRESSIONS).map(([value, texte]) => el('option', { value, texte })),
    el('option', { value: 'inconnu', texte: 'État non renseigné' }));
  const plage = el('select', { id: 'atelier3d-plage-historique' },
    ...PLAGES_HISTORIQUE.map(value => el('option', { value, texte: value + ' dernières fiches' })));
  plage.value = String(PLAGE_PAR_DEFAUT);
  const dateDebut = el('input', { id: 'atelier3d-date-debut-historique', type: 'date' });
  const dateFin = el('input', { id: 'atelier3d-date-fin-historique', type: 'date' });
  const plage7 = el('button', { type: 'button', texte: '7 jours' });
  const plage30 = el('button', { type: 'button', texte: '30 jours' });
  const raccourcisDates = el('div', { classe: 'atelier3d-actions', 'aria-label': 'Raccourcis de dates' }, plage7, plage30);
  const lancerRecherche = el('button', { type: 'submit', texte: 'Rechercher' });
  const effacerRecherche = el('button', { type: 'button', texte: 'Effacer les filtres', hidden: true });
  const filtres = el('form', { classe: 'atelier3d-filtres', 'aria-label': 'Recherche dans l’historique' },
    el('label', {}, 'Nom du fichier', recherche),
    el('div', {}, el('label', { for: filtre.id, texte: 'État' }), filtre),
    el('div', {}, el('label', { for: plage.id, texte: 'Plage de recherche' }), plage),
    el('div', {}, el('label', { for: dateDebut.id, texte: 'Du' }), dateDebut),
    el('div', {}, el('label', { for: dateFin.id, texte: 'Au' }), dateFin), raccourcisDates,
    el('div', { classe: 'atelier3d-actions atelier3d-actions-recherche' }, lancerRecherche, effacerRecherche));
  const zoneRecherche = el('search', { hidden: true }, filtres);
  const precedent = el('button', { type: 'button', texte: 'Précédente' });
  const suivant = el('button', { type: 'button', texte: 'Suivante' });
  const relireHistorique = el('button', { type: 'button', texte: 'Actualiser' });
  // Boîte de notifications du compte (#227) : seconde vue de l’Historique, sans rubrique supplémentaire.
  const pastilleNotifications = el('span', { classe: 'atelier3d-pastille', 'aria-hidden': 'true', hidden: true });
  const voirImpressions = el('button', { type: 'button', texte: 'Impressions', 'aria-pressed': 'true',
    'aria-controls': 'atelier3d-historique-impressions' });
  const voirNotifications = el('button', { type: 'button', 'aria-pressed': 'false', 'aria-controls': 'atelier3d-historique-notifications' },
    'Notifications', pastilleNotifications);
  const boiteNotifications = creerNotificationsAnycubic(() => sessionAtelier.visible && autorise() && sessionAtelier.dernier?.commandes_actives === true,
    nonLus => {
      pastilleNotifications.textContent = Number.isSafeInteger(nonLus) && nonLus > 0 ? String(Math.min(nonLus, 99)) + (nonLus > 99 ? '+' : '') : '';
      pastilleNotifications.hidden = !pastilleNotifications.textContent;
      // Nom accessible complet : le texte visible en tête, la pastille visuelle restant masquée.
      if (pastilleNotifications.hidden) voirNotifications.removeAttribute('aria-label');
      else voirNotifications.setAttribute('aria-label', 'Notifications' + complementNonLus(nonLus));
    }, () => (sessionAtelier.visible && autorise() && sessionAtelier.dernier?.imprimante) || null);
  const vueImpressions = el('div', { id: 'atelier3d-historique-impressions' }, statutHistorique,
    zoneRecherche, el('div', { classe: 'atelier3d-actions atelier3d-pagination' }, precedent, suivant, relireHistorique), liste);
  const vueNotifications = el('div', { id: 'atelier3d-historique-notifications', hidden: true }, boiteNotifications.element);
  const voirMesures = el('button', { type: 'button', texte: 'Mesures', 'aria-pressed': 'false', 'aria-controls': 'atelier3d-historique-mesures' });
  const vueMesures = el('div', { id: 'atelier3d-historique-mesures', hidden: true }, zoneChronologie, zoneThermique, zoneStatistiques);
  const historique = el('section', { id: 'atelier3d-historique', 'aria-labelledby': titreHistorique.id, hidden: true },
    titreHistorique, el('div', { classe: 'atelier3d-bascule-historique', role: 'group', 'aria-label': 'Contenu de l’historique' },
      voirImpressions, voirNotifications, voirMesures), vueImpressions, vueNotifications, vueMesures);
  const titreFiche = el('h2', { id: 'atelier3d-titre-fiche' });
  const etatFiche = el('p', { role: 'status' });
  const contenuFiche = el('div', {});
  const originaux = creerOriginaux(() => autorise() && sessionAtelier.dernier?.commandes_actives === true);
  const fermerFiche = el('button', { type: 'button', autofocus: true, texte: 'Fermer' });
  const dialogueFiche = el('dialog', { classe: 'atelier3d-confirmation atelier3d-carte atelier3d-fiche-historique',
    'aria-labelledby': titreFiche.id }, titreFiche, etatFiche, contenuFiche, originaux.element,
    el('div', { classe: 'atelier3d-actions' }, fermerFiche));
  const apercuFichier = creerApercuFichier();
  const titreFichiers = el('h2', { id: 'atelier3d-titre-fichiers', tabindex: '-1', texte: 'Fichiers Cloud' });
  const etatFichiers = el('p', { role: 'status' });
  const retourLancement = el('p', { role: 'status' });
  const retourGestion = el('p', { role: 'status' });
  const resultatsGestion = el('ul', { classe: 'atelier3d-noms-selection', hidden: true });
  const gestionFichiers = creerGestionFichiers(
    () => sessionAtelier.visible && autorise() && !fichiers.hidden && sessionAtelier.dernier?.commandes_actives === true,
    (message, resultats = [], source = null) => {
      titreFichiers.focus({ preventScroll: true });
      if (source) fichiersImprimante.afficherResultat(message);
      else {
        retourGestion.textContent = message;
        resultatsGestion.replaceChildren(...resultats.map(texte => el('li', { texte })));
        resultatsGestion.hidden = !resultats.length;
        void navigationFichiers.chargerFichiers(sessionAtelier.dossierActif, sessionAtelier.pageFichiers);
      }
      void pilotage.chargerJournal();
    });
  const fichiersImprimante = creerFichiersImprimante(
    () => sessionAtelier.visible && autorise() && navigationFichiers.lancementPossible(sessionAtelier.dernier), apercuFichier, gestionFichiers, tailleFichier, duree,
    (fichier, bouton, source) => void preparerLancement(fichier, bouton, undefined, 'lancer-' + source),
    () => sessionAtelier.dernier?.commandes_actives === true);
  const sourceFichiers = el('select', { id: 'atelier3d-source-fichiers' },
    el('option', { value: 'cloud', texte: 'Cloud' }),
    el('option', { value: 'interne', texte: 'Stockage interne' }),
    el('option', { value: 'usb', texte: 'Clé USB' }));
  const quotaFichiers = el('p', {});
  const dossierCloud = el('select', { id: 'atelier3d-dossier-cloud', name: 'dossier' });
  const rechercheFichiers = el('input', { id: 'atelier3d-recherche-fichiers', type: 'search', name: 'q', maxlength: 100,
    'aria-label': 'Rechercher dans ce dossier', placeholder: 'Rechercher dans ce dossier' });
  const triFichiers = el('select', { name: 'tri', 'aria-label': 'Trier les fichiers' },
    el('option', { value: 'nom', texte: 'Nom' }), el('option', { value: 'taille', texte: 'Taille' }),
    el('option', { value: 'date', texte: 'Date' }), el('option', { value: 'duree', texte: 'Durée estimée' }));
  const rechercheCloud = el('form', { classe: 'atelier3d-recherche-cloud', 'aria-label': 'Recherche dans les fichiers Cloud' },
    rechercheFichiers, triFichiers, el('button', { type: 'submit', texte: 'Rechercher' }));
  const filtreDossier = el('form', { classe: 'atelier3d-filtres atelier3d-actions', hidden: true, 'aria-label': 'Dossier Cloud' },
    el('div', {}, el('label', { for: dossierCloud.id, texte: 'Dossier' }), dossierCloud),
    el('button', { type: 'submit', texte: 'Ouvrir le dossier' }));
  const fichiersPrecedents = el('button', { type: 'button', texte: 'Précédente' });
  const fichiersSuivants = el('button', { type: 'button', texte: 'Suivante' });
  const relireFichiers = el('button', { type: 'button', texte: 'Actualiser' });
  const listeFichiers = el('ul', { classe: 'atelier3d-impressions atelier3d-liste-fichiers' });
  const choisirFichiers = el('button', { type: 'button', texte: 'Sélectionner', hidden: true });
  const gererSelection = el('button', { type: 'button', texte: 'Gérer la sélection', hidden: true, 'aria-haspopup': 'dialog' });
  const nombreSelection = el('span', { role: 'status', hidden: true });
  const outilsSelection = el('div', { classe: 'atelier3d-actions atelier3d-selection-cloud' },
    choisirFichiers, gererSelection, nombreSelection);
  const envoiFichier = creerEnvoiFichier(autorise, () => navigationFichiers.chargerFichiers('racine', 1), preparerLancement);
  const panneauCloud = el('div', { classe: 'atelier3d-panneau-cloud' }, quotaFichiers, envoiFichier.element,
    filtreDossier, etatFichiers, retourGestion, resultatsGestion,
    el('div', { classe: 'atelier3d-actions atelier3d-pagination' }, fichiersPrecedents, fichiersSuivants, relireFichiers),
    outilsSelection, listeFichiers);
  const fichiers = el('section', { id: 'atelier3d-fichiers', 'aria-labelledby': titreFichiers.id, hidden: true },
    titreFichiers, el('div', { classe: 'atelier3d-source-fichiers' },
      el('label', { for: sourceFichiers.id, texte: 'Source des fichiers' }), sourceFichiers), rechercheCloud,
    retourLancement, panneauCloud, fichiersImprimante.element);
  const titreReglages = el('h2', { id: 'atelier3d-titre-reglages', tabindex: '-1', texte: 'Réglages' });
  const connexion = el('p', { role: 'status', texte: statut.textContent });
  const etapesConnexion = el('dl', {});
  const choisir = el('select', { disabled: true });
  const retourSelection = el('p', { role: 'status' });
  const actualisation = el('p', {}, 'Aucune actualisation Cloud');
  const dateLecture = el('p', { classe: 'atelier3d-lecture' });
  const numeroVersion = el('p', {}, 'Version indisponible');
  const section = (titre, ...contenu) => el('section', { classe: 'atelier3d-carte' },
    el('h3', { texte: titre }), ...contenu);
  const etatCertificats = el('p', { role: 'status', texte: 'Vérification des certificats…' });
  const boutonCertificats = el('button', { type: 'button', classe: 'atelier3d-certificats-action',
    texte: RECUPERER_CERTIFICATS });
  const entretien = creerEntretien(() => sessionAtelier.dernier?.imprimante ?? null, () => sessionAtelier.visible && autorise());
  const diagnostic = creerDiagnostic(() => sessionAtelier.dernier?.imprimante ?? null, () => sessionAtelier.visible && autorise());
  const micrologiciel = creerMicrologiciel(() => sessionAtelier.dernier?.imprimante ?? null, () => sessionAtelier.visible && autorise());
  const renommage = creerRenommage(() => sessionAtelier.dernier?.imprimante ?? null, () => sessionAtelier.visible && autorise(), () => void charger());
  // En surface : l’imprimante, une ligne d’état de la connexion et le compte. La technique est repliée dans « Avancé ».
  const resumeConnexion = el('p', { role: 'status', texte: 'Connexion : vérification…' });
  const voirAvance = el('button', { type: 'button', texte: 'Voir le détail' });
  journal.classList.add('atelier3d-carte');
  const avance = el('details', { classe: 'atelier3d-avance' }, el('summary', { texte: 'Avancé' }),
    el('div', { classe: 'atelier3d-reglages-grille' },
      section('Connexion et suivi', connexion, etapesConnexion, diagnostic.bouton, boutonProvenance),
      section('Dernière actualisation', actualisation, dateLecture, actualiser),
      section('Certificats MQTT', etatCertificats, boutonCertificats),
      section('Micrologiciel', micrologiciel.bouton),
      section('Version', numeroVersion),
      journal));
  voirAvance.addEventListener('click', () => {
    avance.open = true;
    avance.querySelector('summary').focus();
  });
  const reglages = el('section', { id: 'atelier3d-reglages', 'aria-labelledby': titreReglages.id, hidden: true },
    titreReglages, el('div', { classe: 'atelier3d-reglages-grille' },
      section('Imprimante', resumeConnexion, voirAvance, el('label', {}, 'Imprimante suivie', choisir), retourSelection,
        renommage.bouton),
      compte, avance));
  const corps = el('div', { classe: 'atelier3d-contenu' }, suivi, parc.element, historique, fichiers, entretien.section, reglages);
  dialogue.append(barre, corps, appareil.dialogue, videos.dialogue);
  const tendances = creerTendances(RACINE, () => sessionAtelier.visible && autorise() && sessionAtelier.dernier?.imprimante, nombre, duree);
  const catalogueFilaments = creerCatalogueFilaments(() => sessionAtelier.visible && autorise(), () => charger(),
    () => sessionAtelier.dernier?.imprimante);
  document.body.append(dialogue, confirmation, dialogueFiche, tendances.dialogue, catalogueFilaments.dialogue,
    apercuFichier.dialogue, gestionFichiers.dialogue, camera.dialogue, diagnostic.dialogue, micrologiciel.dialogue, renommage.dialogue, commandesKobra.feuille, ...Object.values(consignes).map(({ feuille }) => feuille));

  document.body.append(confirmationCompte);

  const vues = new Map([
    [parc.element, [boutonParc, parc.titre]], [historique, [boutonHistorique, titreHistorique]],
    [fichiers, [boutonFichiers, titreFichiers]], [entretien.section, [boutonEntretien, entretien.titre]],
    [reglages, [boutonReglages, titreReglages]],
  ]);
  for (const [bouton] of vues.values()) bouton.setAttribute('aria-pressed', 'false');
  function montrer(vue) {
    const origine = [...vues].find(([page]) => !page.hidden)?.[1][0] ?? retourSuivi;
    parc.element.hidden = vue !== parc.element;
    reglages.hidden = vue !== reglages;
    historique.hidden = vue !== historique;
    fichiers.hidden = vue !== fichiers;
    entretien.section.hidden = vue !== entretien.section;
    suivi.hidden = vue !== suivi;
    if (suivi.hidden) {
      fermerAppareil();
      camera.fermer();
      tendances.fermer();
      catalogueFilaments.fermer();
    }
    retourSuivi.setAttribute('aria-pressed', String(!suivi.hidden));
    for (const [page, [bouton]] of vues) bouton.setAttribute('aria-pressed', String(!page.hidden));
    actualiserSuivi.hidden = suivi.hidden;
    corps.scrollTop = 0;
    if (reglages.hidden) {
      password.value = '';
      diagnostic.fermer();
      micrologiciel.fermer();
      renommage.fermer();
    }
    if (historique.hidden) {
      sessionAtelier.requeteHistorique?.abort();
      navigationHistorique.fermerDetail();
    }
    else if (!vueNotifications.hidden) void boiteNotifications.lire();
    else if (vueMesures.hidden) {
      navigationHistorique.reinitialiserRecherche();
      void navigationHistorique.chargerHistorique(1);
    }
    if (fichiers.hidden) {
      envoiFichier.annulerPreparation();
      gestionFichiers.fermer();
      apercuFichier.fermer();
      sessionAtelier.requeteFichiers?.abort();
      fichiersImprimante.fermer();
    } else navigationFichiers.afficherSourceFichiers();
    // Rubrique déjà affichée : un nouvel appui ne relit pas le carnet et garde la saisie en cours.
    if (vue !== entretien.section) entretien.fermer();
    else if (origine !== boutonEntretien) entretien.ouvrir();
    // Le segment « Maintenant » reste visible : il garde le focus.
    (vue !== suivi ? vues.get(vue)[1] : document.activeElement === retourSuivi ? retourSuivi : origine).focus();
  }
  boutonReglages.addEventListener('click', () => montrer(reglages));
  boutonHistorique.addEventListener('click', () => montrer(historique));
  // Trois vues de l’Historique : impressions, notifications du compte et mesures de la Kobra (courbes, statistiques).
  const vuesHistorique = new Map([[voirImpressions, vueImpressions], [voirNotifications, vueNotifications], [voirMesures, vueMesures]]);
  function montrerContenuHistorique(choisie) {
    if (!choisie.hidden) return;
    for (const [bouton, vueHistorique] of vuesHistorique) {
      vueHistorique.hidden = vueHistorique !== choisie;
      bouton.setAttribute('aria-pressed', String(vueHistorique === choisie));
    }
    if (choisie !== vueImpressions) sessionAtelier.requeteHistorique?.abort();
    if (choisie === vueNotifications) void boiteNotifications.lire(1);
    else if (choisie === vueImpressions) {
      navigationHistorique.reinitialiserRecherche();
      void navigationHistorique.chargerHistorique(1);
    }
  }
  for (const [bouton, vueHistorique] of vuesHistorique) bouton.addEventListener('click', () => montrerContenuHistorique(vueHistorique));
  boutonParc.addEventListener('click', () => montrer(parc.element));
  boutonFichiers.addEventListener('click', () => montrer(fichiers));
  boutonEntretien.addEventListener('click', () => montrer(entretien.section));
  // Safari ne donne pas le focus au bouton cliqué : sans cela, le focus irait à la rubrique quittée.
  retourSuivi.addEventListener('click', () => { retourSuivi.focus(); montrer(suivi); });
  compte.addEventListener('toggle', () => { if (!compte.open) password.value = ''; });

  function nomImprimante(imprimante) {
    return sessionAtelier.dernier.imprimantes?.find(machine => machine.id === imprimante)?.nom ?? 'Kobra S1';
  }
  function indiquerOperation(active) { return pilotage.indiquerOperation(active); }
  function charger() { return actualisationAtelier.charger(); }
  function preparerLancement(fichier, bouton, encoreActif, action) {
    return navigationFichiers.preparerLancement(fichier, bouton, encoreActif, action);
  }
  function ouvrirDepuisParc(id, zone) { return actualisationAtelier.ouvrirDepuisParc(id, zone); }

  const rendu = creerRenduSuivi({ sessionAtelier, actualiserSuivi, retourSuivi, statut, infosBandeau,
    zoneChronologie, colonneMachine, zoneAce, zoneStatistiques, alerteMachine, provenanceAlerte,
    alertesThermiques, media, ouverturesConsigne, reglagesMachine, reglageVitesse, pilotageAce, zoneThermique,
    commandesKobra, appareil, connexion, tendances, catalogueFilaments });
  const navigationFichiers = creerNavigationFichiers({ sessionAtelier, autorise, resumeLancement, confirmation,
    ouvrirConfirmation, historique, etatFiche, dialogueFiche, apercuFichier, titreFichiers, etatFichiers,
    retourLancement, retourGestion, resultatsGestion, gestionFichiers, fichiersImprimante, sourceFichiers,
    quotaFichiers, dossierCloud, rechercheCloud, rechercheFichiers, triFichiers, filtreDossier, fichiersPrecedents, fichiersSuivants, relireFichiers,
    listeFichiers, choisirFichiers, gererSelection, nombreSelection, envoiFichier, panneauCloud,
    fichiers, nomImprimante, indiquerOperation });
  const pilotage = creerPilotageMachine({ appareil, videos, sessionAtelier, autorise, boutonsCommande, retourCommande,
    listeCommandes, etatJournal, journal, commandes, boutonCamera, camera, consigneCamera, boutonSechage,
    boutonRelais, retourSechage, choixBobine, boutonCharger, boutonDecharger, choixChargement,
    emplacementConfiguration, profilConfiguration, boutonConfiguration, configurationAce, etatFilament,
    consignes, suivi, saisieArret, plateauDegage, confirmation, ouvrirConfirmation, boiteNotifications,
    etatFiche, retourLancement, gestionFichiers, fichiersImprimante, envoiFichier,
    actualiserSelectionFichiers: navigationFichiers.actualiserSelectionFichiers,
    quitterSelectionFichiers: navigationFichiers.quitterSelectionFichiers,
    lancementPossible: navigationFichiers.lancementPossible, nomImprimante, charger });
  const navigationHistorique = creerNavigationHistorique({ sessionAtelier, autorise, titreHistorique,
    statutHistorique, liste, recherche, filtre, plage, lancerRecherche, effacerRecherche, filtres,
    zoneRecherche, dateDebut, dateFin, plage7, plage30, precedent, suivant, relireHistorique, historique, titreFiche, etatFiche, contenuFiche,
    originaux, fermerFiche, dialogueFiche, preparerLancement: navigationFichiers.preparerLancement });
  const actualisationAtelier = creerActualisationAtelier({ sessionAtelier, autorise, parc, boutonsActualiser,
    boutonParc, retourSuivi, pastilleDemo, statut, infosBandeau, zoneChronologie, colonneMachine, zoneAce,
    zoneStatistiques, alertesThermiques, statutCompte, email, password, enregistrer, reconnecter,
    dissocier, boutonCertificatsSuivi, retourCertificatsSuivi, suiviCertificats, camera, media, retourSechage,
    zoneThermique, grille, suivi, confirmation, liste, boiteNotifications, apercuFichier, gestionFichiers,
    fichiersImprimante, envoiFichier, etapesConnexion, choisir, actualisation, dateLecture, numeroVersion,
    etatCertificats, boutonCertificats, entretien, diagnostic, micrologiciel, renommage, resumeConnexion,
    tendances, montrer, afficher: rendu.afficher, messageCloud: rendu.messageCloud,
    reinitialiserFichiers: navigationFichiers.reinitialiserFichiers,
    fermerConsignes: pilotage.fermerConsignes, actualiserCommandes: pilotage.actualiserCommandes,
    fermerDetail: navigationHistorique.fermerDetail,
    reinitialiserRecherche: navigationHistorique.reinitialiserRecherche,
    chargerHistorique: navigationHistorique.chargerHistorique });
  return ouvrirFenetreAtelier({ fermerAppareil, sessionAtelier, source, autorise, dialogue, boutonsActualiser, retourSuivi,
    barre, retour, email, password, enregistrer,
    reconnecter, dissocier, saisieDissociation, confirmerDissociation, confirmationCompte, formulaire, camera,
    consignes, confirmation, boiteNotifications, vueNotifications, historique, dialogueFiche, apercuFichier,
    gestionFichiers, fichiersImprimante, sourceFichiers, envoiFichier, fichiers, choisir, retourSelection,
    entretien, diagnostic, micrologiciel, renommage, tendances, catalogueFilaments,
    chargerFichiers: navigationFichiers.chargerFichiers, fermerConsignes: pilotage.fermerConsignes,
    fermerDetail: navigationHistorique.fermerDetail, chargerHistorique: navigationHistorique.chargerHistorique,
    charger: actualisationAtelier.charger, modifier: actualisationAtelier.modifier });
}
