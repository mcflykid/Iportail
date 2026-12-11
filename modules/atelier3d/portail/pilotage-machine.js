import { el, api } from '/app/socle.js';
import { NOMS_AXES } from './regles-appareil.js';
import { consignePossible, libelleValeur, limiteConsigne, modeChauffe } from './consignes.js';
import { PROFILS_ACE } from './profils-ace.js';
import { ACTIONS_CAMERA, GESTIONS_FICHIER, RESULTATS_COMMANDES, SOURCES_LANCEMENT, NOMS_LANCEMENT,
  ACTIONS_IMPRESSION, ACTIONS_SECHAGE, ACTIONS_FILAMENT, ACTIONS_RELAIS, MODIFIER_BOBINE, NOMS_CONSIGNE,
  ACTIONS_ACE, SAISIE_PLATEAU, PHASES_FILAMENT, emplacementAdmis } from './libelles-atelier.js';
import { horodatage, nombre } from './cartes-suivi.js';

export function creerPilotageMachine({ appareil, videos, sessionAtelier, autorise, boutonsCommande, retourCommande,
  listeCommandes, etatJournal, journal, commandes, boutonCamera, camera, consigneCamera, boutonSechage,
  boutonRelais, retourSechage, choixBobine, boutonCharger, boutonDecharger, choixChargement,
  emplacementConfiguration, profilConfiguration, boutonConfiguration, configurationAce, etatFilament,
  consignes, suivi, saisieArret, plateauDegage, confirmation, ouvrirConfirmation, boiteNotifications,
  etatFiche, retourLancement, gestionFichiers, fichiersImprimante, envoiFichier,
  actualiserSelectionFichiers, quitterSelectionFichiers, lancementPossible, nomImprimante, charger }) {
  function boitierUnique(resultat) {
    if (!lancementPossible(resultat)) return null;
    const boitiers = resultat.ace?.boitiers;
    if (boitiers?.length !== 1) return null;
    const [boite] = boitiers;
    return boite.numero === 1 && ['ACE Pro', 'ACE 2 Pro'].includes(boite.modele) ? boite : null;
  }

  function boitierPilotable(resultat) {
    const boite = boitierUnique(resultat);
    return boite?.mesures?.sechage?.fraicheur === 'fraiche' ? boite : null;
  }

  function actionRelais(resultat) {
    const mesure = boitierUnique(resultat)?.mesures?.relais;
    if (mesure?.fraicheur !== 'fraiche') return null;
    if (mesure.valeur === false) return 'activer-relais';
    if (mesure.valeur === true) return 'desactiver-relais';
    return null;
  }

  function actionSechage(resultat) {
    const mesure = boitierPilotable(resultat)?.mesures.sechage;
    if (!mesure) return null;
    if (mesure.valeur === 'inactif') return 'secher';
    if (mesure.valeur === 'en_cours') return 'arreter-sechage';
    return null;
  }

  boutonSechage.addEventListener('click', () => void preparerReglageAce(actionSechage));
  boutonRelais.addEventListener('click', () => void preparerReglageAce(actionRelais));

  function fermerConsignes() {
    for (const { feuille } of Object.values(consignes)) if (feuille.open) feuille.close();
  }

  function actualiserConsignes(resultat) {
    for (const consigne of Object.values(consignes)) actualiserConsigne(consigne, resultat);
  }

  function actualiserConsigne({ action, famille, cibles, retour, aide, ouvrir, feuille }, resultat) {
    ouvrir.hidden = resultat?.commandes_actives !== true;
    if (ouvrir.hidden) {
      retour.textContent = '';
      if (feuille.open) feuille.close();
      return;
    }
    const mode = modeChauffe(resultat);
    const limites = Object.fromEntries(Object.keys(cibles).map(cible =>
      [cible, mode ? limiteConsigne(resultat, action, cible) : null]));
    const aucune = famille.masquerInconnues && !Object.values(limites).some(Boolean);
    aide.textContent = !mode ? famille.titre + ' indisponible : sélectionnez une imprimante en ligne dont l’état est frais.'
      : aucune ? 'Aucun ventilateur relevé par l’imprimante pour le moment.'
        : famille.aide ? famille.aide(mode)
          : mode === 'impression' ? 'Une cible par commande, dans les limites annoncées du projet en cours.'
            : 'Une cible par commande, dans les limites annoncées par l’imprimante au repos.';
    for (const [cible, { champ, etat, boutons, ligne }] of Object.entries(cibles)) {
      const limite = limites[cible];
      ligne.hidden = famille.masquerInconnues && !limite;
      for (const { bouton, valeur, option } of boutons) {
        const code = valeur(resultat);
        // Un mode non annoncé par le projet n’est pas proposé ; l’éclairage garde ses deux boutons.
        bouton.hidden = Boolean(option) && code === null;
        bouton.disabled = !consignePossible(resultat, cible, code, action);
      }
      if (etat) etat.textContent = 'État relevé : ' + (famille.etatReleve(resultat) ?? 'inconnu') + '.';
      if (!champ) continue;
      champ.disabled = !limite;
      if (!limite) {
        champ.removeAttribute('min');
        champ.removeAttribute('max');
        champ.placeholder = 'Limite inconnue';
        continue;
      }
      champ.placeholder = '';
      champ.min = String(limite[0]);
      champ.max = String(limite[1]);
    }
  }

  for (const consigne of Object.values(consignes)) {
    consigne.ouverture = 0;
    consigne.feuille.addEventListener('close', () => { consigne.ouverture++; });
    for (const [cible, { champ, boutons }] of Object.entries(consigne.cibles)) {
      champ?.addEventListener('input', () => {
        if (!consigne.ouvrir.hidden) actualiserConsigne(consigne, sessionAtelier.dernier);
      });
      for (const { bouton, valeur } of boutons) bouton.addEventListener('click', () => void preparerConsigne(consigne, cible, valeur()));
    }
    consigne.ouvrir.addEventListener('click', () => ouvrirConsigne(consigne, consigne.ouvrir));
  }

  function ouvrirConsigne(consigne, origine) {
    if (consigne.ouvrir.hidden || consigne.feuille.open || confirmation.open || !sessionAtelier.visible || !autorise()) return;
    consigne.retour.textContent = '';
    actualiserConsigne(consigne, sessionAtelier.dernier);
    consigne.declencheur = origine;
    origine.focus({ preventScroll: true });
    consigne.feuille.showModal();
  }

  async function preparerConsigne(consigne, cible, valeur) {
    const { action, famille, retour, feuille } = consigne;
    const spec = famille.cibles[cible];
    if (!spec || !feuille.open || sessionAtelier.operationEnCours || confirmation.open || !sessionAtelier.visible || !autorise() || suivi.hidden ||
        !consignePossible(sessionAtelier.dernier, cible, valeur, action)) return;
    const imprimante = sessionAtelier.dernier.imprimante;
    const mode = modeChauffe(sessionAtelier.dernier);
    const ouverture = consigne.ouverture;
    indiquerOperation(true);
    retour.textContent = 'Vérification des limites annoncées…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer',
      { method: 'POST', corps: { reference: { cible, valeur } } });
    indiquerOperation(false);
    // Une feuille fermée pendant le prévol rend sa réponse caduque, même si elle a été rouverte depuis.
    if (ouverture !== consigne.ouverture || !feuille.open) {
      retour.textContent = '';
      return;
    }
    if (!sessionAtelier.visible || !autorise() || suivi.hidden) return;
    const plan = r.donnees;
    if (!r.ok || plan?.imprimante !== imprimante || sessionAtelier.dernier?.imprimante !== imprimante ||
        modeChauffe(sessionAtelier.dernier) !== mode || !consignePossible(sessionAtelier.dernier, cible, valeur, action) ||
        !/^[a-f0-9]{32}$/.test(plan.jeton ?? '')) {
      retour.textContent = famille.titre + ' indisponible. Actualisez le suivi ou vérifiez les limites annoncées.';
      return;
    }
    retour.textContent = '';
    const ticket = { jeton: plan.jeton, imprimante, action, cible, valeur, mode };
    // Ventilation, éclairage et vitesse : effet immédiat, le résultat s’affiche dans la feuille (#895).
    if (!famille.question) return void envoyerCommande(ticket);
    // La feuille cède la place à la confirmation ; le focus revient ensuite au bouton de la carte.
    feuille.close();
    ouvrirConfirmation(ticket, { question: famille.question, bouton: famille.valider,
      cible: nomImprimante(imprimante) + ' · ' + spec.libelle + ' · ' + libelleValeur(famille, valeur, nombre, sessionAtelier.dernier) +
        (mode === 'impression' ? ' pendant l’impression' : ' au repos') }, consigne.declencheur);
  }

  async function preparerReglageAce(actionActuelle) {
    const action = actionActuelle(sessionAtelier.dernier);
    if (!action || sessionAtelier.operationEnCours || confirmation.open || !sessionAtelier.visible || !autorise() || suivi.hidden) return;
    const imprimante = sessionAtelier.dernier.imprimante;
    const modele = sessionAtelier.dernier.ace.boitiers[0].modele;
    indiquerOperation(true);
    retourSechage.hidden = false;
    retourSechage.textContent = 'Vérification du boîtier ACE…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer',
      { method: 'POST', corps: { imprimante } });
    indiquerOperation(false);
    if (!sessionAtelier.visible || !autorise() || suivi.hidden) return;
    const plan = r.donnees;
    if (!r.ok || actionActuelle(sessionAtelier.dernier) !== action || sessionAtelier.dernier.imprimante !== imprimante ||
        plan?.imprimante !== imprimante || plan.modele !== modele || !/^[a-f0-9]{32}$/.test(plan.jeton ?? '') ||
        (action === 'secher' && (!Number.isSafeInteger(plan.temperature) || !Number.isSafeInteger(plan.duree)))) {
      retourSechage.textContent = 'Réglage indisponible. Actualisez le suivi du boîtier.';
      return;
    }
    const spec = ACTIONS_ACE[action];
    const cible = action === 'secher'
      ? nomImprimante(imprimante) + ' · ' + plan.modele + ' · ' + plan.temperature + ' °C pendant ' + plan.duree + ' min'
      : nomImprimante(imprimante) + ' · ' + plan.modele;
    ouvrirConfirmation({ jeton: plan.jeton, imprimante, action },
      { question: spec.question, bouton: spec.confirmer, cible }, boutonSechage);
  }

  function trajetFilament(resultat) {
    const boite = boitierPilotable(resultat);
    const charge = boite?.mesures.emplacement_charge;
    if (boite?.mesures.sechage.valeur !== 'inactif' || charge?.fraicheur !== 'fraiche') return null;
    const bobines = (boite.emplacements ?? []).filter(({ numero, mesures }) => emplacementAdmis(numero) &&
      mesures.occupation?.valeur === 'occupe' && mesures.occupation.fraicheur === 'fraiche' &&
      mesures.matiere?.fraicheur === 'fraiche' && mesures.couleurs?.fraicheur === 'fraiche');
    return { modele: boite.modele, charge: charge.valeur, bobines };
  }

  function bobinePilotable(resultat, action, emplacement) {
    const trajet = trajetFilament(resultat);
    if (!trajet || trajet.charge !== (action === 'charger' ? 0 : emplacement)) return null;
    return trajet.bobines.find(bobine => bobine.numero === emplacement) ?? null;
  }

  function actualiserFilament(resultat) {
    const trajet = trajetFilament(resultat);
    const bobines = trajet?.charge === 0 ? trajet.bobines : [];
    const choixActuel = choixBobine.value;
    const options = [['', 'Choisir un emplacement'], ...bobines.map(bobine =>
      [String(bobine.numero), 'Emplacement ' + bobine.numero + ' · ' + bobine.mesures.matiere.valeur])];
    if (JSON.stringify(options) !== choixBobine.dataset.options) {
      choixBobine.dataset.options = JSON.stringify(options);
      choixBobine.replaceChildren(...options.map(([value, texte]) => el('option', { value, texte, disabled: value === '' })));
      choixBobine.value = options.some(([value]) => value === choixActuel) ? choixActuel : '';
    }
    choixChargement.hidden = !bobines.length;
    boutonCharger.disabled = !choixBobine.value;
    boutonDecharger.hidden = !emplacementAdmis(trajet?.charge) ||
      !trajet.bobines.some(bobine => bobine.numero === trajet.charge);
    const operation = resultat?.commandes_actives ? resultat.filament_ace : null;
    const phase = operation && Object.hasOwn(PHASES_FILAMENT, operation.phase) && emplacementAdmis(operation.emplacement)
      ? 'Emplacement ' + operation.emplacement + ' · ' + PHASES_FILAMENT[operation.phase] : '';
    if (etatFilament.textContent !== phase) etatFilament.textContent = phase;
  }

  choixBobine.addEventListener('change', () => { boutonCharger.disabled = !choixBobine.value; });
  boutonCharger.addEventListener('click', () => void preparerFilament('charger', Number(choixBobine.value), boutonCharger));
  boutonDecharger.addEventListener('click', () => void preparerFilament('decharger', trajetFilament(sessionAtelier.dernier)?.charge, boutonDecharger));

  async function preparerFilament(action, emplacement, bouton) {
    const bobine = bobinePilotable(sessionAtelier.dernier, action, emplacement);
    if (!bobine || sessionAtelier.operationEnCours || confirmation.open || !sessionAtelier.visible || !autorise() || suivi.hidden) return;
    const imprimante = sessionAtelier.dernier.imprimante;
    indiquerOperation(true);
    retourSechage.hidden = false;
    retourSechage.textContent = 'Vérification de la bobine et du trajet du filament…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer',
      { method: 'POST', corps: { imprimante, ...(action === 'charger' && { emplacement }) } });
    indiquerOperation(false);
    if (!sessionAtelier.visible || !autorise() || suivi.hidden) return;
    const plan = r.donnees;
    const actuelle = bobinePilotable(sessionAtelier.dernier, action, emplacement);
    if (!r.ok || !actuelle || sessionAtelier.dernier.imprimante !== imprimante || plan?.imprimante !== imprimante ||
        plan.modele !== trajetFilament(sessionAtelier.dernier).modele || !/^[a-f0-9]{32}$/.test(plan.jeton ?? '') ||
        plan.emplacement !== emplacement || plan.matiere !== actuelle.mesures.matiere.valeur ||
        JSON.stringify(plan.couleurs) !== JSON.stringify(actuelle.mesures.couleurs.valeur)) {
      retourSechage.textContent = 'Filament indisponible. Actualisez le suivi du boîtier.';
      return;
    }
    retourSechage.textContent = '';
    ouvrirConfirmation({ jeton: plan.jeton, imprimante, action, emplacement }, {
      question: ACTIONS_FILAMENT[action].question, bouton: ACTIONS_FILAMENT[action].bouton,
      cible: nomImprimante(imprimante) + ' · ' + plan.modele + ' · Boîtier 1 · Emplacement ' + emplacement + ' · ' +
        plan.matiere + ' · ' + plan.couleurs.join(', '),
      avertissement: 'La Kobra chauffe automatiquement la buse et déplace le filament. La buse peut rester chaude après l’opération.',
    }, bouton);
  }

  function emplacementsModifiables(resultat) {
    const boite = boitierUnique(resultat);
    const charge = boite?.mesures?.emplacement_charge;
    if (charge?.fraicheur !== 'fraiche' || (charge.valeur !== 0 && !emplacementAdmis(charge.valeur))) return [];
    return (boite.emplacements ?? []).filter(({ numero, mesures: m }) => emplacementAdmis(numero) && numero !== charge.valeur &&
      m.occupation?.valeur === 'occupe' && m.occupation.fraicheur === 'fraiche' &&
      m.identification?.valeur?.etat === 'manuel' && m.identification.fraicheur === 'fraiche' &&
      m.matiere?.fraicheur === 'fraiche' && m.couleurs?.fraicheur === 'fraiche');
  }

  function verifierChoixConfiguration() {
    boutonConfiguration.disabled = !emplacementConfiguration.value || !profilConfiguration.value;
  }

  function actualiserConfiguration(resultat) {
    const emplacements = emplacementsModifiables(resultat);
    const choixActuel = emplacementConfiguration.value;
    const options = [['', 'Choisir un emplacement'], ...emplacements.map(({ numero, mesures }) =>
      [String(numero), 'Emplacement ' + numero + ' · ' + mesures.matiere.valeur])];
    if (JSON.stringify(options) !== emplacementConfiguration.dataset.options) {
      emplacementConfiguration.dataset.options = JSON.stringify(options);
      emplacementConfiguration.replaceChildren(...options.map(([value, texte]) =>
        el('option', { value, texte, disabled: value === '' })));
      emplacementConfiguration.value = options.some(([value]) => value === choixActuel) ? choixActuel : '';
    }
    configurationAce.hidden = !emplacements.length;
    verifierChoixConfiguration();
  }

  emplacementConfiguration.addEventListener('change', verifierChoixConfiguration);
  profilConfiguration.addEventListener('change', verifierChoixConfiguration);
  boutonConfiguration.addEventListener('click', async () => {
    const emplacement = Number(emplacementConfiguration.value);
    const profil = profilConfiguration.value;
    if (!Object.hasOwn(PROFILS_ACE, profil) || !emplacementsModifiables(sessionAtelier.dernier).some(bobine => bobine.numero === emplacement) ||
        sessionAtelier.operationEnCours || confirmation.open || !sessionAtelier.visible || !autorise() || suivi.hidden) return;
    const imprimante = sessionAtelier.dernier.imprimante;
    const modele = boitierUnique(sessionAtelier.dernier).modele;
    indiquerOperation(true);
    retourSechage.hidden = false;
    retourSechage.textContent = 'Vérification de l’emplacement ACE…';
    const r = await api('prive/atelier3d/commandes/modifier-bobine/preparer',
      { method: 'POST', corps: { emplacement, profil, imprimante } });
    indiquerOperation(false);
    if (!sessionAtelier.visible || !autorise() || suivi.hidden) return;
    const plan = r.donnees;
    const attendu = PROFILS_ACE[profil];
    if (!r.ok || sessionAtelier.dernier?.imprimante !== imprimante || plan?.imprimante !== imprimante || plan.modele !== modele ||
        !/^[a-f0-9]{32}$/.test(plan.jeton ?? '') || plan.emplacement !== emplacement ||
        plan.matiere !== attendu.matiere || JSON.stringify(plan.couleurs) !== JSON.stringify([attendu.couleur]) ||
        !emplacementsModifiables(sessionAtelier.dernier).some(bobine => bobine.numero === emplacement)) {
      retourSechage.textContent = 'Emplacement indisponible. Actualisez le suivi du boîtier.';
      return;
    }
    void envoyerCommande({ jeton: plan.jeton, imprimante, action: MODIFIER_BOBINE, emplacement });
  });

  function actualiserCommandes(resultat) {
    commandes.hidden = resultat?.commandes_actives !== true;
    boiteNotifications.actualiser();
    boutonCamera.hidden = resultat?.camera_disponible !== true;
    consigneCamera.textContent = boutonCamera.hidden ? 'Caméra indisponible pour cette imprimante.'
      : 'La caméra s’allume seulement à votre demande.';
    camera.actualiser(boutonCamera.hidden ? null : resultat.imprimante);
    envoiFichier.afficher(!commandes.hidden, lancementPossible(resultat) ? resultat.imprimante : null);
    fichiersImprimante.actualiserCommandes();
    if (commandes.hidden) {
      gestionFichiers.fermer();
      quitterSelectionFichiers();
    } else actualiserSelectionFichiers();
    const statut = resultat?.machine?.statut;
    for (const [action, bouton] of Object.entries(boutonsCommande)) {
      bouton.hidden = resultat?.etat !== 'disponible' || !resultat.imprimante ||
        statut?.fraicheur !== 'fraiche' || !ACTIONS_IMPRESSION[action].phases.includes(statut.valeur);
    }
    const sechage = actionSechage(resultat);
    boutonSechage.hidden = !sechage;
    if (sechage) boutonSechage.textContent = ACTIONS_SECHAGE[sechage].bouton;
    const relais = actionRelais(resultat);
    boutonRelais.hidden = !relais;
    if (relais) boutonRelais.textContent = ACTIONS_RELAIS[relais].bouton;
    actualiserFilament(resultat);
    actualiserConfiguration(resultat);
    actualiserConsignes(resultat);
    appareil.ouvrir.disabled = videos.ouvrir.disabled = !resultat?.imprimante;
    videos.verifier(resultat?.imprimante);
    appareil.afficher(resultat);
    if (commandes.hidden) retourSechage.hidden = true;
    if (!confirmation.open || !sessionAtelier.ticketCommande) return;
    const { action, imprimante } = sessionAtelier.ticketCommande;
    const disponible = Object.hasOwn(SOURCES_LANCEMENT, action) ? lancementPossible(resultat)
      : Object.hasOwn(ACTIONS_SECHAGE, action) ? action === sechage
      : Object.hasOwn(ACTIONS_RELAIS, action) ? action === relais
      : action === MODIFIER_BOBINE ? emplacementsModifiables(resultat).some(bobine => bobine.numero === sessionAtelier.ticketCommande.emplacement)
      : Object.hasOwn(ACTIONS_FILAMENT, action) ? bobinePilotable(resultat, action, sessionAtelier.ticketCommande.emplacement)
      : Object.hasOwn(consignes, action) ? modeChauffe(resultat) === sessionAtelier.ticketCommande.mode &&
        consignePossible(resultat, sessionAtelier.ticketCommande.cible, sessionAtelier.ticketCommande.valeur, action)
      : Object.hasOwn(NOMS_AXES, action) ? sessionAtelier.ticketCommande.contexteActif()
      : !boutonsCommande[action].hidden;
    if (commandes.hidden || !disponible || imprimante !== resultat?.imprimante) confirmation.close('annuler');
  }

  async function chargerJournal() {
    if (!journal.open || !sessionAtelier.visible || !autorise()) return;
    const r = await api('prive/atelier3d/commandes/journal');
    if (!journal.open || !sessionAtelier.visible || !autorise()) return;
    const lignes = r.ok && Array.isArray(r.donnees?.journal) ? r.donnees.journal.filter(ligne =>
      (Object.hasOwn(NOMS_LANCEMENT, ligne.action) || Object.hasOwn(ACTIONS_IMPRESSION, ligne.action) || Object.hasOwn(ACTIONS_ACE, ligne.action) ||
        Object.hasOwn(GESTIONS_FICHIER, ligne.action) || Object.hasOwn(ACTIONS_CAMERA, ligne.action) ||
        Object.hasOwn(NOMS_CONSIGNE, ligne.action) || Object.hasOwn(NOMS_AXES, ligne.action)) &&
      Object.hasOwn(RESULTATS_COMMANDES, ligne.resultat) &&
      Number.isSafeInteger(ligne.date) && ligne.date >= 0 && ligne.date <= 9_999_999_999_999) : [];
    etatJournal.textContent = !r.ok ? 'Journal indisponible.' : lignes.length ? '' : 'Aucune commande enregistrée.';
    listeCommandes.replaceChildren(...lignes.map(ligne => el('li', {},
      el('span', { texte: (NOMS_LANCEMENT[ligne.action] ?? (ACTIONS_IMPRESSION[ligne.action] ?? ACTIONS_ACE[ligne.action])?.nom ??
        NOMS_AXES[ligne.action] ?? GESTIONS_FICHIER[ligne.action] ?? NOMS_CONSIGNE[ligne.action] ?? ACTIONS_CAMERA[ligne.action]) +
        ' · ' + RESULTATS_COMMANDES[ligne.resultat] }), horodatage(new Date(ligne.date).toISOString()))));
  }
  journal.addEventListener('toggle', () => void chargerJournal());

  function indiquerOperation(active) {
    sessionAtelier.operationEnCours = active;
    for (const bouton of [...Object.values(boutonsCommande), boutonSechage, boutonCharger, boutonDecharger, boutonRelais, boutonConfiguration,
      ...Object.values(consignes).flatMap(({ cibles }) => Object.values(cibles).flatMap(({ boutons }) => boutons.map(({ bouton }) => bouton)))]) {
      if (active) bouton.setAttribute('aria-disabled', 'true');
      else bouton.removeAttribute('aria-disabled');
    }
  }

  async function preparerImpression(action, bouton, retour, contexteActif) {
    if (sessionAtelier.operationEnCours || confirmation.open || !sessionAtelier.visible || !autorise() || boutonsCommande[action].hidden || !contexteActif()) return;
    const imprimante = sessionAtelier.dernier.imprimante;
    indiquerOperation(true);
    retour.textContent = 'Vérification de l’impression…';
    const r = await api('prive/atelier3d/commandes/' + action + '/preparer', { method: 'POST' });
    indiquerOperation(false);
    if (!sessionAtelier.visible || !autorise() || suivi.hidden || !contexteActif()) return;
    retour.textContent = '';
    if (!r.ok || !/^[a-f0-9]{32}$/.test(r.donnees?.jeton ?? '') ||
        r.donnees?.imprimante !== imprimante || sessionAtelier.dernier.imprimante !== imprimante || boutonsCommande[action].hidden || !contexteActif()) {
      retour.textContent = 'Commande indisponible. Actualisez le suivi de l’impression.';
      return;
    }
    const spec = ACTIONS_IMPRESSION[action];
    ouvrirConfirmation({ jeton: r.donnees.jeton, imprimante, action, retour, contexteActif }, { question: spec.question, bouton: spec.confirmer,
      avertissement: spec.avertissement, destructif: action === 'arreter', cible: nomImprimante(imprimante) }, bouton);
  }
  for (const [action, bouton] of Object.entries(boutonsCommande)) {
    bouton.addEventListener('click', () => void preparerImpression(action, bouton, retourCommande, () => !suivi.hidden));
  }
  confirmation.addEventListener('close', () => {
    const ticket = sessionAtelier.ticketCommande;
    sessionAtelier.ticketCommande = null;
    const choix = confirmation.returnValue;
    confirmation.returnValue = '';
    const saisie = saisieArret.value;
    saisieArret.value = '';
    if (choix === 'confirmer') void envoyerCommande(ticket, saisie);
  });

  // Envoi d’un ticket préparé : après la confirmation, ou tout de suite pour un réglage réversible (#895).
  async function envoyerCommande(ticket, saisie) {
    if (!ticket || !sessionAtelier.visible || !autorise() || ticket.imprimante !== sessionAtelier.dernier?.imprimante) return;
    const ace = Object.hasOwn(ACTIONS_ACE, ticket.action) ? ACTIONS_ACE[ticket.action] : null;
    const consigne = Object.hasOwn(consignes, ticket.action) ? consignes[ticket.action] : null;
    if (ticket.contexteActif && !ticket.contexteActif()) return;
    if (ace && suivi.hidden) return;
    if (consigne && (suivi.hidden || modeChauffe(sessionAtelier.dernier) !== ticket.mode ||
        !consignePossible(sessionAtelier.dernier, ticket.cible, ticket.valeur, ticket.action))) return;
    if (Object.hasOwn(ACTIONS_SECHAGE, ticket.action) && actionSechage(sessionAtelier.dernier) !== ticket.action) return;
    if (Object.hasOwn(ACTIONS_RELAIS, ticket.action) && actionRelais(sessionAtelier.dernier) !== ticket.action) return;
    if (Object.hasOwn(ACTIONS_FILAMENT, ticket.action) && !bobinePilotable(sessionAtelier.dernier, ticket.action, ticket.emplacement)) return;
    if (ticket.action === MODIFIER_BOBINE && !emplacementsModifiables(sessionAtelier.dernier).some(bobine => bobine.numero === ticket.emplacement)) return;
    const lancement = Object.hasOwn(SOURCES_LANCEMENT, ticket.action);
    if (lancement && (!plateauDegage.checked || !ticket.contexteActif() || !lancementPossible(sessionAtelier.dernier) ||
        (ticket.saisieRequise && saisie !== SAISIE_PLATEAU))) return;
    const retour = ticket.action === 'reimprimer' ? etatFiche : lancement ? retourLancement : ace ? retourSechage
      : consigne ? consigne.retour : ticket.retour ?? retourCommande;
    // Le résultat d’une consigne s’affiche dans sa feuille : la carte Kobra garde une seule ligne de boutons.
    if (consigne && !consigne.feuille.open && !consigne.ouvrir.hidden) consigne.feuille.showModal();
    indiquerOperation(true);
    retour.textContent = 'Envoi de la demande…';
    const corps = { jeton: ticket.jeton };
    if (lancement) corps.saisie = SAISIE_PLATEAU;
    const r = await api('prive/atelier3d/commandes/confirmer', { method: 'POST', corps });
    indiquerOperation(false);
    if (!sessionAtelier.visible || !autorise()) return;
    if (r.donnees?.resultat === 'acceptee') {
      const objet = NOMS_AXES[ticket.action]?.toLowerCase() ?? ace?.resultat ?? (consigne ? consigne.famille.resultat : {
        pause: 'pause', reprise: 'reprise', arreter: 'fin d’impression', reimprimer: 'réimpression',
      }[ticket.action]) ?? 'lancement';
      // Élision devant une voyelle : « Demande d’éclairage », « Demande de chauffe ».
      retour.textContent = (/^[aeiouyéèêàâîôû]/i.test(objet) ? 'Demande d’' : 'Demande de ') + objet + ' reçue par Anycubic.';
    }
    else if (r.donnees?.resultat === 'rejetee' || r.donnees?.erreur === 'journal_indisponible' || r.statut === 409) {
      retour.textContent = 'Commande non envoyée.';
    }
    else retour.textContent = 'Résultat incertain. Vérifiez l’état avant un nouvel envoi.';
    void chargerJournal();
    void charger();
  }

  return { ouvrirConsigne, preparerImpression, fermerConsignes, actualiserCommandes, chargerJournal, indiquerOperation };
}
