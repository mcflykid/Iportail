export function journalStandard(message) {
  console.log(new Date().toISOString() + ' ' + message);
}

const CAUSES = Object.freeze({
  configuration: 'Configuration de démarrage invalide. Vérifiez le rôle et les réglages.',
  volume: 'Volume inaccessible. Vérifiez son montage, ses droits et son utilisation par une autre instance.',
  migration: 'Reprise locale interrompue. Vérifiez le volume et le coffre.',
  coffre: 'Coffre indisponible. Vérifiez la clé d’origine et l’intégrité du volume.',
  application: 'Initialisation du portail interrompue. Vérifiez les réglages du service.',
  ecoute: 'Écoute indisponible. Vérifiez la configuration réseau et les ports du service.',
});

const CONSEILS = new Map([
  ['Démarrage suspendu : terminez la préparation du rangement v1.', 'Terminez la préparation du rangement v1.'],
  ['IPORTAIL_RANGEMENT invalide. Utilisez v1 ou laissez le réglage vide.', 'Vérifiez le réglage IPORTAIL_RANGEMENT.'],
]);

export function creerJournalDemarrage(env, journal = journalStandard) {
  let phase = 'configuration';

  return {
    phase(composant) { phase = composant; },
    info(composant, message) { journal(`[INFO] [${composant}] ${message}`); },
    avertir(composant, message) { journal(`[AVERTISSEMENT] [${composant}] ${message}`); },
    detail(composant, message) {
      if (env.IPORTAIL_LOG_DETAIL === '1') journal(`[DETAIL] [${composant}] ${message}`);
    },
    echec(erreur) {
      // Ne transmettre ni le message brut ni la pile, qui peuvent citer le contenu d’un fichier.
      const conseil = phase === 'volume' && CONSEILS.get(erreur?.message);
      journal(`[ERREUR] [${phase}] ${CAUSES[phase]}${conseil ? ' ' + conseil : ''}`);
    },
  };
}
