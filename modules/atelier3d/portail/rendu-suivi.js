import { el } from '/app/socle.js';
import { carteThermique } from './thermique.js';
import { qualite, carteMachine, infosImpression, carteChronologie, carteVentilation, carteStatistiques,
  carteAce } from './cartes-suivi.js';

export function creerRenduSuivi({ sessionAtelier, actualiserSuivi, retourSuivi, statut, infosBandeau,
  zoneChronologie, colonneMachine, zoneAce, zoneStatistiques, alerteMachine, provenanceAlerte,
  alertesThermiques, media, ouverturesConsigne, reglagesMachine, reglageVitesse, pilotageAce, zoneThermique,
  commandesKobra, appareil, connexion, tendances, catalogueFilaments }) {
  let alerteAffichee = null, alerteMasquee = null;
  function afficherAlerte(mesure) {
    const code = mesure?.valeur?.code;
    const cle = Number.isInteger(code) && mesure.horodatage ? code + '/' + mesure.horodatage : null;
    const focusDansAlerte = alerteMachine.contains(document.activeElement);
    alerteMachine.hidden = !cle || cle === alerteMasquee;
    if (alerteMachine.hidden) {
      if (focusDansAlerte) retourSuivi.focus();
      return;
    }
    if (cle !== alerteAffichee) {
      alerteAffichee = cle;
      const filament = code === 10107;
      const masquer = el('button', { type: 'button', texte: 'Masquer cet épisode', onclick: () => {
        alerteMasquee = cle;
        alerteMachine.hidden = true;
        actualiserSuivi.focus();
      } });
      alerteMachine.replaceChildren(
        el('h2', { id: 'atelier3d-alerte-titre', texte: 'Erreur machine' }),
        el('p', { texte: (filament ? 'Problème de filament signalé. ' : '') + 'Code ' + code }),
        mesure.valeur.tache ? el('p', { texte: 'Signalée pendant l’impression suivie.' }) : el('p', { texte: 'Impression associée inconnue.' }),
        provenanceAlerte,
        el('div', { classe: 'atelier3d-actions' },
          el('a', { texte: filament ? 'Fiche Kobra S1' : 'Codes d’erreur Anycubic',
            href: filament ? 'https://wiki.anycubic.com/en/error-codes/10107-code/s1' : 'https://wiki.anycubic.com/en/error-codes',
            target: '_blank', rel: 'noopener noreferrer' }),
          masquer));
      if (focusDansAlerte) masquer.focus();
    }
    provenanceAlerte.replaceChildren(...qualite(mesure));
  }

  const afficher = (machine, ace, nom, temperatures, archive, chronologie, apercu, alertes) => {
    const focusAce = pilotageAce.contains(document.activeElement) ? document.activeElement : null;
    const focusReglage = ouverturesConsigne.find(bouton => bouton === document.activeElement);
    const focusAppareil = document.activeElement === appareil.ouvrir;
    const focusTendances = tendances.bouton === document.activeElement;
    const focusFilaments = document.activeElement === catalogueFilaments.bouton;
    const imprime = ['en_cours', 'en_pause', 'pause_en_cours', 'reprise_en_cours'].includes(machine?.statut?.valeur);
    const carteBoitiers = carteAce(ace, catalogueFilaments, imprime);
    carteBoitiers.append(pilotageAce);
    infosBandeau.replaceChildren(...infosImpression(machine, apercu, archive, sessionAtelier.dernier?.commandes_actives === true).childNodes);
    media.apercu(infosBandeau.querySelector('.atelier3d-apercu-impression'));
    zoneChronologie.replaceChildren(...[carteChronologie(chronologie)].filter(Boolean));
    zoneThermique.replaceChildren(...[carteThermique(temperatures, archive)].filter(Boolean));
    commandesKobra.remplir(machine, carteVentilation(machine, null), [...reglagesMachine, reglageVitesse]);
    colonneMachine.replaceChildren(carteMachine(machine, nom, [appareil.ouvrir, commandesKobra.ouvrir]));
    zoneStatistiques.replaceChildren(...[carteStatistiques(machine, sessionAtelier.dernier?.imprimante ? tendances.bouton : null)].filter(Boolean));
    zoneAce.replaceChildren(carteBoitiers);
    if (focusAppareil) appareil.ouvrir.focus({ preventScroll: true });
    if (focusAce) focusAce.focus({ preventScroll: true });
    focusReglage?.focus({ preventScroll: true });
    if (focusTendances) tendances.bouton.focus({ preventScroll: true });
    if (focusFilaments) catalogueFilaments.bouton.focus({ preventScroll: true });
    afficherAlerte(machine?.erreur_machine);
    alertesThermiques.afficher(alertes, archive);
  };
  const messageCloud = message => {
    statut.hidden = false;
    if (statut.textContent !== message) statut.textContent = connexion.textContent = message;
  };

  return { afficher, messageCloud };
}
