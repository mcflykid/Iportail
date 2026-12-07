export function journalStandard(message) {
  console.log(new Date().toISOString() + ' ' + message);
}

const EVENEMENTS = Object.freeze({
  configuration_invalide: ['ERREUR', 'configuration', 'Configuration de démarrage invalide. Vérifiez le rôle et les réglages.'],
  proxy_configuration_refusee: ['ERREUR', 'configuration', 'Vérifiez ADMIN_PROXY_AUTORISES, HOTES_ADMIN, COOKIE_SECURE=1 et la double authentification.'],
  proxy_confiance_absente: ['AVERTISSEMENT', 'configuration', 'Renseignez PROXY_AUTORISES pour déclarer les relais de confiance.'],
  proxy_requete_refusee: ['AVERTISSEMENT', 'configuration', 'Vérifiez le pair autorisé, l’en-tête Host et la configuration HTTPS du proxy administratif.'],
  volume_inaccessible: ['ERREUR', 'volume', 'Volume inaccessible. Vérifiez son montage, ses droits et son utilisation par une autre instance.'],
  volume_preparation_requise: ['ERREUR', 'volume', 'Terminez la préparation du rangement v1 avant de reprendre le démarrage.'],
  volume_rangement_invalide: ['ERREUR', 'volume', 'Vérifiez le réglage IPORTAIL_RANGEMENT.'],
  volume_verification: ['INFO', 'volume', 'Vérification du volume.'],
  volume_verrouille: ['INFO', 'volume', 'Volume accessible en écriture, verrou acquis.'],
  volume_lecture_seule: ['INFO', 'volume', 'Rôle public en lecture seule.'],
  migration_verification: ['INFO', 'migration', 'Vérification des reprises locales.'],
  migration_application: ['INFO', 'migration', 'Application des reprises locales.'],
  migration_terminee: ['INFO', 'migration', 'Contrôle des reprises locales terminé.'],
  migration_degradee: ['AVERTISSEMENT', 'migration', 'Démarrage avec des reprises locales refusées. Vérifiez le volume et le coffre.'],
  migration_bloquee: ['ERREUR', 'migration', 'Reprise locale interrompue. Vérifiez le volume et le coffre.'],
  migration_connecteurs_absents: ['DETAIL', 'migration', 'Aucune définition locale admissible à reprendre.'],
  migration_connecteurs_verifies: ['DETAIL', 'migration', 'Définitions de connecteurs vérifiées dans le coffre.'],
  migration_reprise_verifiee: ['DETAIL', 'migration', 'Reprise locale vérifiée.'],
  migration_reprise_ignoree: ['DETAIL', 'migration', 'Reprise locale ignorée.'],
  migration_atelier_ignoree: ['DETAIL', 'migration', 'Reprise du compte Anycubic ignorée.'],
  coffre_indisponible: ['ERREUR', 'coffre', 'Coffre indisponible. Vérifiez la clé d’origine et l’intégrité du volume.'],
  coffre_disponible: ['INFO', 'coffre', 'Coffre disponible.'],
  coffre_export_termine: ['DETAIL', 'coffre', 'Export préparé.'],
  coffre_verification: ['INFO', 'coffre', 'Vérification de l’archive.'],
  coffre_verification_terminee: ['INFO', 'coffre', 'Vérification terminée.'],
  coffre_conflit: ['AVERTISSEMENT', 'coffre', 'Consultez les conflits dans Réglages.'],
  coffre_application: ['INFO', 'coffre', 'Application de la restauration.'],
  coffre_import_applique: ['INFO', 'coffre', 'Restauration terminée.'],
  coffre_operation_refusee: ['AVERTISSEMENT', 'coffre', 'Consultez le résultat dans Réglages.'],
  application_indisponible: ['ERREUR', 'application', 'Initialisation du portail interrompue. Vérifiez les réglages du service.'],
  demarrage: ['INFO', 'demarrage', 'Démarrage d’Iportail.'],
  installation_attendue: ['INFO', 'application', 'Assistant de première installation disponible. Lire le code dans le fichier protégé code-installation.'],
  installation_code_retrait_echec: ['AVERTISSEMENT', 'application', 'Le fichier protégé code-installation n’a pas pu être retiré. Supprimez-le du volume de données.'],
  administrateur_configure: ['DETAIL', 'application', 'Configuration administrateur présente.'],
  ecoute_indisponible: ['ERREUR', 'ecoute', 'Écoute indisponible. Vérifiez la configuration réseau et les ports du service.'],
  ecoute_attendue: ['INFO', 'ecoute', 'Ouverture des écoutes en cours.'],
  public_disponible: ['INFO', 'ecoute', 'Portail public disponible.'],
  admin_disponible: ['INFO', 'ecoute', 'Portail + administration disponibles.'],
  arret_demande: ['INFO', 'arret', 'Arrêt du portail en cours.'],
  arret_termine: ['INFO', 'arret', 'Les collectes et les écoutes sont fermées.'],
  arret_delai: ['AVERTISSEMENT', 'arret', 'La fermeture n’a pas abouti dans le délai prévu.'],
  arret_echec: ['AVERTISSEMENT', 'arret', 'La fermeture a été interrompue.'],
  requete_echec: ['AVERTISSEMENT', 'application', 'Une requête a échoué. Vérifiez l’état du portail et des intégrations.'],
  widget_lecture: ['DETAIL', 'integration', 'État du relevé du widget.'],
  memoire_releve: ['INFO', 'memoire', 'Relevé de la mémoire.'],
  memoire_haute: ['AVERTISSEMENT', 'memoire', 'Mémoire proche de la limite. Un arrêt est possible.'],
  enedis_courbe_vide: ['INFO', 'integration', 'Courbe détaillée sans points.'],
  enedis_courbe_refusee: ['AVERTISSEMENT', 'integration', 'Collecte détaillée refusée.'],
  enedis_courbe_indisponible: ['AVERTISSEMENT', 'integration', 'Collecte détaillée indisponible.'],
});

const ECHECS = Object.freeze({
  configuration: 'configuration_invalide', volume: 'volume_inaccessible', migration: 'migration_bloquee',
  coffre: 'coffre_indisponible', application: 'application_indisponible', ecoute: 'ecoute_indisponible',
});

const RAISONS = Object.freeze({
  IPORTAIL_PROXY_CONFIGURATION: 'proxy_configuration_refusee',
  IPORTAIL_VOLUME_PREPARATION: 'volume_preparation_requise',
  IPORTAIL_VOLUME_RANGEMENT: 'volume_rangement_invalide',
});

const INTEGRATIONS = new Set([
  'Plex', 'Tautulli', 'Synology', 'disques Serveur', 'calendriers', 'docker',
  'plex', 'kavita', 'tautulli', 'gluetun', 'qbittorrent', 'prowlarr', 'sonarr', 'radarr', 'seerr',
  'posterizarr', 'filebrowser', 'dockhand', 'cloudflared', 'beszel', 'synology', 'freebox', 'enedis',
  'imprimante', 'playstation', 'xbox', 'appletv', 'crossseed',
]);

export function creerJournalDemarrage(env, journal = (ligne, niveau) => {
  (niveau === 'ERREUR' || niveau === 'AVERTISSEMENT' ? console.error : console.log)(ligne);
}, { version, horloge = Date.now } = {}) {
  let phase = 'configuration';
  const role = env.ROLE || 'tout';
  const developpement = typeof env.IPORTAIL_VERSION_DEVELOPPEMENT === 'string'
    && /^\d{1,5}\.\d{1,5}\.\d{1,5}-dev\.\d{1,5}$/.test(env.IPORTAIL_VERSION_DEVELOPPEMENT)
    && env.IPORTAIL_VERSION_DEVELOPPEMENT.startsWith(version + '-dev.');
  if (developpement) version = env.IPORTAIL_VERSION_DEVELOPPEMENT;
  const contexte = {
    version: /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-dev\.\d{1,5})?$/.test(version) ? version : 'inconnue',
    role: ['public', 'prive', 'unique', 'tout'].includes(role) ? role : 'invalide',
  };
  const dernier = new Map();

  const etats = new Map();

  function publier(id, niveau, phase, message, intervalle, integration, details) {
    if (niveau === 'DETAIL' && env.IPORTAIL_LOG_DETAIL !== '1') return;
    const instant = horloge();
    const cle = integration ? id + ':' + integration : id;
    if (intervalle && instant - (dernier.get(cle) ?? -Infinity) < intervalle) return;
    if (intervalle) dernier.set(cle, instant);
    const ligne = JSON.stringify({ date: new Date(instant).toISOString(), niveau, id, ...contexte, phase,
      ...(integration && { integration }), message, ...(details && { details }) });
    if (Buffer.byteLength(ligne) > 1024) return;
    try { journal(ligne, niveau); } catch { /* Le journal ne change pas le résultat. */ }
  }

  function evenement(id) {
    if (!Object.hasOwn(EVENEMENTS, id)) return;
    const [niveau, phase, message] = EVENEMENTS[id];
    publier(id, niveau, phase, message, 60_000);
  }

  return {
    phase(composant) { if (Object.hasOwn(ECHECS, composant)) phase = composant; },
    evenement,
    enedisCourbe(etat, statutHttp) {
      const identifiants = { vide: 'enedis_courbe_vide', refusee: 'enedis_courbe_refusee',
        indisponible: 'enedis_courbe_indisponible' };
      const id = identifiants[etat];
      if (!id) return;
      const details = Number.isInteger(statutHttp) && statutHttp >= 400 && statutHttp <= 599
        ? { statutHttp } : undefined;
      publier(id, EVENEMENTS[id][0], 'integration', EVENEMENTS[id][2], 60_000, 'enedis', details);
    },
    widgetLecture(source, niveau, dureeMs, etat, ageSecondes, cause) {
      if (!/^[a-z][a-z0-9-]{0,40}$/.test(source) || !['DETAIL', 'AVERTISSEMENT'].includes(niveau)) return;
      if (!['collecte-en-cours', 'échec', 'démonstration', 'cache-en-actualisation', 'sans-relevé', 'cache-périmé', 'cache-frais'].includes(etat)) return;
      if (!Number.isFinite(dureeMs) || dureeMs < 0) return;
      const details = { dureeMs: Math.round(dureeMs), etat, ...(Number.isFinite(ageSecondes) && ageSecondes >= 0 ? { ageSecondes } : {}),
        ...(typeof cause === 'string' && /^widget_[a-z_]+$/.test(cause) ? { diagnostic: cause } : {}) };
      publier('widget_lecture', niveau, 'integration', 'État du relevé du widget.', 60_000, source, details);
    },
    integration(nom, etat, erreur) {
      if (!INTEGRATIONS.has(nom)) return;
      const precedent = etats.get(nom);
      etats.set(nom, etat);
      if (etat === 'en_panne') {
        const [id, conseil] = diagnosticPanneWidget(erreur).split(' · ');
        publier(id, 'AVERTISSEMENT', 'integration', conseil, 600_000, nom);
      } else if (etat === 'disponible' && precedent !== etat) {
        const retablie = precedent === 'en_panne';
        publier(retablie ? 'integration_retablie' : 'integration_disponible', 'INFO', 'integration',
          retablie ? 'Intégration de nouveau disponible.' : 'Intégration disponible.', 60_000, nom);
      }
    },
    memoire(id, details) {
      if (id !== 'memoire_releve' && id !== 'memoire_haute') return;
      const [niveau, phase, message] = EVENEMENTS[id];
      publier(id, niveau, phase, message, 0, undefined, details);
    },
    // Le module fournit uniquement les entrées de son catalogue interne.
    atelier(id, niveau, message) { publier(id, niveau, 'atelier3d', message, 0); },
    echec(erreur) {
      evenement(Object.hasOwn(RAISONS, erreur?.code) ? RAISONS[erreur.code] : ECHECS[phase]);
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

// Les sources passées ici sont les identifiants validés du routeur, jamais les noms des appareils.
export function creerJournalWidgets({ detail, journal, diagnostic = null, horloge = Date.now }) {
  const dernier = new Map();
  return (source, duree, { erreur, releve = {}, demo = false } = {}) => {
    const preparation = erreur?.preparation === true;
    const avertissement = duree >= 1_000 || Boolean(erreur && !preparation);
    if (!detail && !avertissement) return;
    const age = releve['X-Releve-Age'];
    const etat = preparation ? 'collecte-en-cours' : erreur || releve['X-Releve-Echec'] ? 'échec'
      : demo ? 'démonstration' : releve['X-Releve-Actualisation'] ? 'cache-en-actualisation'
        : age === undefined ? 'sans-relevé' : Number(age) > Number(releve['X-Releve-Cycle']) * 2 ? 'cache-périmé' : 'cache-frais';
    const cle = source + ':' + etat;
    const maintenant = horloge();
    if (maintenant - (dernier.get(cle) ?? -Infinity) < 60_000) return;
    dernier.set(cle, maintenant);
    const niveau = avertissement ? 'AVERTISSEMENT' : 'DETAIL';
    const diagnosticPanne = erreur && !preparation ? diagnosticPanneWidget(erreur) : '';
    try {
      if (diagnostic) {
        const cause = diagnosticPanne.split(' · ')[0] || undefined;
        diagnostic.widgetLecture(source, niveau, duree, etat, age === undefined ? undefined : Number(age), cause);
      } else {
        journal(`[${niveau}] [widgets] widget_lecture · ${source} · ${Math.round(duree)} ms · ${etat}${age === undefined ? '' : ' · âge ' + age + ' s'}${diagnosticPanne ? ' · ' + diagnosticPanne : ''}`);
      }
    } catch { /* La sortie du journal ne peut pas faire échouer une lecture. */ }
  };
}
