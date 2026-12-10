import { el, jsonGet, api } from '/app/socle.js';
import { BROKER, COMPTE, FLUX, MQTT, resumerConnexion, TLS } from './connexion.js';
import { RACINE, RECUPERER_CERTIFICATS, ETATS, MACHINE } from './libelles-atelier.js';
import { horodatage } from './cartes-suivi.js';

export function creerActualisationAtelier({ sessionAtelier, autorise, parc, boutonsActualiser, boutonParc,
  retourSuivi, pastilleDemo, statut, infosBandeau, zoneChronologie, colonneMachine, zoneAce, zoneStatistiques,
  apercuFile, alertesThermiques, statutCompte, email, password, enregistrer, reconnecter, dissocier,
  boutonCertificatsSuivi, retourCertificatsSuivi, suiviCertificats, camera, media, retourSechage,
  zoneThermique, grille, suivi, confirmation, liste, boiteNotifications, apercuFichier, gestionFichiers,
  fichiersImprimante, envoiFichier, etapesConnexion, choisir, actualisation, dateLecture, numeroVersion,
  etatCertificats, boutonCertificats, entretien, diagnostic, micrologiciel, renommage, resumeConnexion,
  tendances, montrer, afficher, messageCloud, reinitialiserFichiers, fermerConsignes, actualiserCommandes,
  fermerDetail, reinitialiserRecherche, chargerHistorique }) {
  let ecriture = false;
  function afficherReglages(resultat) {
    const imprimantes = resultat?.imprimantes ?? [];
    choisir.replaceChildren(
      el('option', { value: '', disabled: true, texte: imprimantes.length ? 'Choisir une Kobra S1' : 'Aucune imprimante disponible' }),
      ...imprimantes.map(({ id, nom }) => el('option', { value: id, texte: nom })));
    choisir.value = resultat?.imprimante ?? '';
    choisir.disabled = ecriture || !imprimantes.length;
    // « Parc » n’a de sens qu’avec plusieurs imprimantes : seule, la Kobra est déjà dans « Maintenant ». Affiché, il
    // reste visible : une panne passagère du catalogue (liste vide) ne fait pas quitter la rubrique.
    boutonParc.hidden = imprimantes.length < 2 && parc.element.hidden;
    renommage.actualiser(resultat);
    reconnecter.hidden = !resultat?.compte_associe;
    dissocier.hidden = Boolean(resultat && !resultat.compte_associe && resultat.connexion?.compte !== 'session_obtenue');
    dissocier.disabled = ecriture;
    reconnecter.disabled = enregistrer.disabled = ecriture || resultat?.profil !== 'profil_disponible';
    statutCompte.textContent = !resultat ? 'État du compte indisponible.'
      : resultat.compte_associe ? 'Compte associé.' : 'Aucun compte associé.';
    enregistrer.textContent = resultat?.compte_associe ? 'Remplacer le compte' : 'Associer le compte';
    const date = resultat?.derniere_actualisation ?? sessionAtelier.dernier?.derniere_actualisation;
    actualisation.replaceChildren(date ? horodatage(date) : 'Aucune actualisation Cloud');
    dateLecture.replaceChildren(...(resultat?.derniere_lecture
      ? ['Dernière tentative · ', horodatage(resultat.derniere_lecture), ' · Prochaine lecture dans ' + resultat.relecture_s + ' s']
      : []));
    const etapes = resultat?.connexion;
    const etatMachine = resultat?.machine?.statut;
    const statutKobra = ['fraiche', 'inconnue'].includes(etatMachine?.fraicheur)
      ? MACHINE[etatMachine.valeur] : undefined;
    const etape = (libelle, valeur) => el('div', { classe: 'atelier3d-mesure' },
      el('dt', { texte: libelle }), el('dd', {}, valeur));
    resumeConnexion.textContent = resumerConnexion(resultat);
    etapesConnexion.replaceChildren(
      etape('Certificats MQTT', TLS[etapes?.certificats] ?? 'Non vérifiés'),
      etape('Compte Anycubic', COMPTE[etapes?.compte] ?? 'Non vérifié'),
      etape('Broker MQTT', BROKER[resultat?.mqtt] ?? 'Connexion non tentée'),
      etape('Imprimante', statutKobra ?? 'État inconnu'),
      etape('Dernier relevé MQTT', etapes?.dernier_rapport_mqtt
        ? horodatage(etapes.dernier_rapport_mqtt, true) : 'Aucun reçu'));
    if (resultat?.version) numeroVersion.textContent = 'Iportail ' + resultat.version;
  }

  let certificats, affichageCertificats, recuperation = false, erreurCertificats = false;

  function afficherCertificats() {
    const date = certificats?.installee_le;
    const aReinstaller = certificats?.etat === 'a_reinstaller';
    const droits = certificats?.cause === 'droits_dossier';
    const enCours = recuperation || certificats?.en_cours;
    const masquer = certificats ? Boolean(date) : sessionAtelier.dernier?.mqtt !== 'mqtt_certificats_absents';
    const rendu = JSON.stringify([date, aReinstaller, droits, enCours, erreurCertificats, masquer]);
    if (rendu === affichageCertificats) return;
    affichageCertificats = rendu;
    const message = enCours ? 'Récupération des certificats en cours…'
      : erreurCertificats ? 'La récupération des certificats a échoué.'
        : droits ? 'Droits du dossier trop ouverts. Matériel MQTT historique non repris.'
          : aReinstaller ? 'Certificats MQTT à réinstaller.' : '';
    const contenu = message ? [message] : [];
    if (date && !enCours) {
      if (message) contenu.push(' · ');
      contenu.push('Présents · Installés le ', horodatage(date));
    }
    if (!contenu.length) contenu.push(certificats ? 'Absents.' : 'État des certificats indisponible.');
    etatCertificats.replaceChildren(...contenu);
    retourCertificatsSuivi.textContent = message;
    const libelle = erreurCertificats && !enCours ? 'Réessayer' : date ? 'Remplacer' : RECUPERER_CERTIFICATS;
    for (const bouton of [boutonCertificats, boutonCertificatsSuivi]) {
      bouton.textContent = libelle;
      if (enCours) bouton.setAttribute('aria-disabled', 'true');
      else bouton.removeAttribute('aria-disabled');
    }
    if (masquer && document.activeElement === boutonCertificatsSuivi) retourSuivi.focus();
    boutonCertificatsSuivi.hidden = masquer;
    suiviCertificats.classList.toggle('atelier3d-certificats-visible', !masquer || Boolean(message));
  }

  async function chargerCertificats(signal) {
    try {
      const resultat = await jsonGet(RACINE + 'certificats', { signal });
      if (signal.aborted || !sessionAtelier.visible || !autorise()) return;
      certificats = resultat;
    } catch {
      if (signal.aborted || !sessionAtelier.visible || !autorise()) return;
    }
    afficherCertificats();
  }

  async function recupererCertificats() {
    if (ecriture || recuperation || certificats?.en_cours || !autorise()) return;
    recuperation = ecriture = true;
    erreurCertificats = false;
    sessionAtelier.requete?.abort();
    sessionAtelier.requete = null;
    enregistrer.disabled = reconnecter.disabled = dissocier.disabled = choisir.disabled = true;
    afficherCertificats();
    const resultat = await api('prive/atelier3d/certificats', { method: 'POST' });
    recuperation = ecriture = false;
    if (sessionAtelier.ferme || !autorise()) return;
    erreurCertificats = !resultat.ok;
    if (resultat.ok) {
      certificats = { ...resultat.donnees, en_cours: false };
      messageCloud('Lecture du Cloud Anycubic…');
    }
    afficherCertificats();
    afficherReglages(sessionAtelier.dernier);
    void charger();
  }
  boutonCertificats.addEventListener('click', () => void recupererCertificats());
  boutonCertificatsSuivi.addEventListener('click', () => void recupererCertificats());

  async function charger() {
    if (!sessionAtelier.visible || !autorise() || sessionAtelier.requete || ecriture) return;
    const controle = new AbortController();
    sessionAtelier.requete = controle;
    grille.setAttribute('aria-busy', 'true');
    for (const bouton of boutonsActualiser) bouton.setAttribute('aria-disabled', 'true');
    const lectureCertificats = chargerCertificats(controle.signal);
    try {
      const resultat = await jsonGet(RACINE + 'etat', { signal: controle.signal });
      if (controle.signal.aborted || !sessionAtelier.visible || !autorise()) return;
      pastilleDemo.hidden = resultat.demonstration !== true;
      const message = [resultat.demonstration === true && 'Démonstration : données fictives.', ETATS[resultat.etat],
        FLUX[resultat.connexion?.flux] ?? MQTT[resultat.mqtt]].filter(Boolean).join(' ');
      messageCloud(message);
      statut.hidden = resultat.etat === 'disponible';
      const selectionChangee = sessionAtelier.dernier?.imprimante !== resultat.imprimante;
      if (selectionChangee) {
        boiteNotifications.oublier();
        retourSechage.textContent = '';
        retourSechage.hidden = true;
      }
      sessionAtelier.dernier = resultat;
      if (!certificats) afficherCertificats();
      const nom = resultat.imprimantes?.find(machine => machine.id === resultat.imprimante)?.nom;
      afficher(resultat.machine, resultat.ace, nom, resultat.temperatures_recentes,
        !['disponible', 'detail_indisponible'].includes(resultat.etat),
        resultat.chronologie_impression, resultat.apercu_impression, resultat.alertes_thermiques);
      actualiserCommandes(resultat);
      apercuFile.retablir();
      if (!suivi.hidden) void apercuFile.actualiser(resultat.imprimante);
      afficherReglages(resultat);
      parc.afficher(resultat);
      if (selectionChangee) {
        tendances.fermer();
        // Rubrique Entretien affichée : elle relit le carnet de la nouvelle imprimante.
        if (entretien.section.hidden) entretien.fermer();
        else entretien.ouvrir();
        diagnostic.fermer();
        micrologiciel.fermer();
        fermerConsignes();
        fermerDetail();
        reinitialiserRecherche();
        void chargerHistorique(1);
      }
    } catch {
      if (controle.signal.aborted || !sessionAtelier.visible || !autorise()) return;
      messageCloud(ETATS.lecteur_indisponible);
      apercuFile.vider();
      const archiver = mesures => Object.fromEntries(Object.entries(mesures).map(([nom, mesure]) =>
        [nom, { ...mesure, fraicheur: 'archive' }]));
      if (sessionAtelier.dernier) {
        const nom = sessionAtelier.dernier.imprimantes?.find(machine => machine.id === sessionAtelier.dernier.imprimante)?.nom;
        const boitiers = sessionAtelier.dernier.ace.boitiers.map(boitier => ({
          ...boitier, mesures: archiver(boitier.mesures),
          emplacements: boitier.emplacements.map(slot => ({ ...slot, mesures: archiver(slot.mesures) })),
        }));
        afficher(archiver(sessionAtelier.dernier.machine), { ...sessionAtelier.dernier.ace, boitiers }, nom, sessionAtelier.dernier.temperatures_recentes, true,
          sessionAtelier.dernier.chronologie_impression, null, sessionAtelier.dernier.alertes_thermiques);
      } else afficher();
      actualiserCommandes(null);
      afficherReglages(null);
      parc.afficher(sessionAtelier.dernier, true);
    } finally {
      await lectureCertificats;
      if (sessionAtelier.requete === controle) {
        sessionAtelier.requete = null;
        grille.setAttribute('aria-busy', 'false');
        for (const bouton of boutonsActualiser) bouton.removeAttribute('aria-disabled');
      }
    }
  }

  async function modifier(action, donnees, zone, enCours, succes, erreur) {
    if (ecriture || !autorise()) return;
    ecriture = true;
    sessionAtelier.requete?.abort();
    sessionAtelier.requete = null;
    enregistrer.disabled = reconnecter.disabled = dissocier.disabled = choisir.disabled = true;
    zone.textContent = enCours;
    const resultat = await api('prive/atelier3d/' + action, { method: 'POST', corps: donnees });
    ecriture = false;
    if (sessionAtelier.ferme || !autorise()) return;
    zone.textContent = resultat.ok ? succes : erreur;
    if (resultat.ok || action === 'dissociation') {
      if (action === 'compte' || action === 'dissociation') email.value = '';
      if (action === 'dissociation') {
        password.value = '';
        camera.fermer();
        envoiFichier.annulerPreparation();
        if (confirmation.open) confirmation.close('annuler');
        fermerConsignes();
        fermerDetail();
        apercuFichier.fermer();
        gestionFichiers.fermer();
        fichiersImprimante.fermer();
        sessionAtelier.requeteHistorique?.abort();
        sessionAtelier.requeteFichiers?.abort();
        reinitialiserRecherche();
        liste.replaceChildren();
        reinitialiserFichiers();
        afficherReglages(resultat.ok ? { compte_associe: false } : null);
      }
      sessionAtelier.dernier = null;
      boiteNotifications.oublier();
      tendances.fermer();
      actualisation.textContent = 'Aucune actualisation Cloud';
      for (const zone of [infosBandeau, zoneChronologie, zoneThermique, colonneMachine, zoneStatistiques, zoneAce]) zone.replaceChildren();
      media.apercu();
      alertesThermiques.afficher();
      if (action !== 'imprimante') parc.afficher();
      messageCloud('Lecture du Cloud Anycubic…');
    } else afficherReglages(sessionAtelier.dernier);
    void charger();
    return resultat.ok;
  }

  async function ouvrirDepuisParc(id, zone) {
    if (!autorise() || !sessionAtelier.visible) return;
    if (id === sessionAtelier.dernier?.imprimante || await modifier('imprimante', { id }, zone, 'Sélection en cours…',
      '', 'Sélection indisponible. Actualisez le parc.')) {
      if (!parc.element.hidden) montrer(suivi);
    }
  }

  return { charger, modifier, ouvrirDepuisParc };
}
