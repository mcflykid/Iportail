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

// Le diagnostic ne reprend jamais le message d'une dépendance ou l'adresse du service.
export function diagnosticPanneWidget(erreur) {
  const code = erreur?.cause?.code ?? erreur?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return 'widget_dns · Vérifiez la résolution du nom et les réseaux du conteneur.';
  }
  if (code === 'CERT_HAS_EXPIRED') return 'widget_tls_expire · Vérifiez le certificat du service et l’horloge.';
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
    return 'widget_tls_nom · Vérifiez que le nom de connexion figure dans le certificat du service.';
  }
  if (['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(code)) {
    return 'widget_tls_chaine · Vérifiez le certificat du service et son autorité de confiance.';
  }
  if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return 'widget_reseau · Vérifiez que le service écoute et que son port est accessible depuis le conteneur.';
  }
  if (erreur?.name === 'TimeoutError' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') {
    return 'widget_delai · Vérifiez le réseau et le temps de réponse du service.';
  }
  if ([401, 403].includes(erreur?.statutHttp)) return 'widget_acces_refuse · Vérifiez l’accès de l’intégration.';
  return 'widget_indisponible · Vérifiez la configuration et l’état du service.';
}
