import { isIP } from 'node:net';

// Journal technique du conteneur (#647) : une seule fonction écrit sur stdout et stderr, en texte lisible et coloré par
// défaut (lu avec `docker compose logs`) ou en JSON avec IPORTAIL_LOG_FORMAT=json pour les outils. Le journal des
// connexions de Réglages reste à part.

// Valeurs à ne jamais écrire, même en mode détaillé : liens, courriels, adresses IP ou matérielles, jetons,
// paires clé=valeur sensibles, codes d'installation ou de secours et longues chaînes opaques.
const MOTIFS_SENSIBLES = [
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"«»<>()]+/gi, '[lien]'],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[courriel]'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?\b/g, '[adresse]'],
  // IPv6 (avec « :: » ou au moins trois deux-points) et adresses matérielles ; une heure « 12:30:45 » reste lisible.
  [/(?<![\w:])[0-9a-f:]*:[0-9a-f:]*(?![\w:])/gi, (t) => isIP(t) === 6 || /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(t) ? '[adresse]' : t],
  // Noms d'hôte (#647) : la cible d'une erreur réseau, puis tout nom à suffixe de réseau local ou de domaine courant.
  // Un nom de fichier (« camera.test.js ») n'est jamais pris pour un hôte.
  [/\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH)\s+[^\s,;'"]+/g, '$1 [hôte]'],
  [/\b(?:[a-z0-9-]+\.)+(?:local|lan|home|internal|localdomain|test|exemple|example|invalid|fr|com|net|org|io|dev|app|cloud|eu|info)(?![\w-]|\.\w)(?::\d{1,5})?\.?/gi, '[hôte]'],
  // Noms d'hôte, d'appareil et de compte donnés en « clé=valeur » ou « clé : valeur ».
  [/\b(host|hostname|hote|serveur|server|broker|user|username|utilisateur|login|sn|serial|serie|nom|name|imprimante|printer|device|appareil)\s*[:=]\s*([^\s,;]+)/gi,
    (_, nom) => nom + '=[masqué]'],
  [/\b(?:bearer|basic)\s+\S+/gi, '[jeton]'],
  // Une valeur au format d'un code d'erreur Node (ECONNRESET…) reste lisible : utile au diagnostic et sans risque.
  [/\b([a-z_]*(?:token|secret|password|passwd|pass|mdp|jeton|cle|key|cookie|code|webhook)[a-z_]*)\s*[:=]\s*([^\s,;]+)/gi,
    (_, nom, valeur) => /^E[A-Z0-9_]{2,}$/.test(valeur) ? nom + '=' + valeur : nom + '=[masqué]'],
  [/\b[A-Z0-9]{4,5}-[A-Z0-9]{4,5}\b/g, '[code]'],
  [/[A-Za-z0-9_+/=-]{24,}/g, '[masqué]'],
];
// Seule exception nommée à l'expurgation (#646, décision du 7 décembre 2026) : le code temporaire du premier compte,
// publié par l'événement installation_code tant qu'aucun compte n'existe. Seul ce format exact passe ; tout autre texte
// reste soumis à MOTIFS_SENSIBLES.
const FORMAT_CODE_INSTALLATION = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
// Variables d'environnement dont la valeur est secrète ou désigne un hôte : leurs valeurs sont masquées telles quelles.
const NOM_SENSIBLE = /TOKEN|SECRET|PASSWORD|PASS|MDP|KEY|CLE|WEBHOOK|COOKIE|CREDENTIAL|USERNAME|_URL|_HOST|_HOTE|RTSP|EMAIL|COURRIEL/i;

export function valeursSensibles(env = {}) {
  return Object.entries(env).filter(([nom, valeur]) => NOM_SENSIBLE.test(nom) && typeof valeur === 'string' && valeur.length >= 6)
    .map(([, valeur]) => valeur).sort((a, b) => b.length - a.length);
}

// Retire d'un texte libre toute valeur sensible connue ou reconnaissable, puis le borne.
export function expurger(texte, secrets = [], longueur = 300) {
  let resultat = String(texte ?? '');
  for (const secret of secrets) resultat = resultat.split(secret).join('[masqué]');
  for (const [motif, remplacement] of MOTIFS_SENSIBLES) resultat = resultat.replace(motif, remplacement);
  resultat = resultat.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return resultat.length > longueur ? resultat.slice(0, longueur - 1) + '…' : resultat;
}

// Couleurs ANSI du format texte : IPORTAIL_LOG_COULEUR=0/1 décide ; sinon NO_COLOR les retire et FORCE_COLOR=0 aussi.
// Actives par défaut : `docker compose logs` les affiche, même sans terminal attaché au conteneur.
export function couleursActives(env = {}) {
  if (env.IPORTAIL_LOG_COULEUR === '0' || env.IPORTAIL_LOG_COULEUR === '1') return env.IPORTAIL_LOG_COULEUR === '1';
  if (typeof env.NO_COLOR === 'string' && env.NO_COLOR !== '') return false;
  return !['0', 'false'].includes(env.FORCE_COLOR);
}

const COULEURS = { INFO: '36', AVERTISSEMENT: '1;33', ERREUR: '1;31', DETAIL: '90' };
const GRIS = '90';
// Aucun caractère de contrôle ne passe : ni saut de ligne, ni séquence ANSI venue d'une valeur.
const nettoyer = (v) => String(v).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ');
const valeurTexte = (v) => {
  const t = nettoyer(Array.isArray(v) ? v.join(',') : v && typeof v === 'object' ? JSON.stringify(v) : v);
  return t === '' || /[\s"=]/.test(t) ? JSON.stringify(t) : t;
};

// Ligne lisible, une par événement : date UTC, niveau aligné, [phase], message, puis les champs utiles en clé=valeur.
// La version et le rôle ne figurent que sur la ligne de démarrage ; l'identifiant reste en fin de ligne pour la recherche.
function ligneTexte(evenement, couleur) {
  const { date, niveau, id, version, role, phase, integration, message, details } = evenement;
  const teinte = (code, texte) => couleur ? `\x1b[${code}m${texte}\x1b[0m` : texte;
  if (niveau === 'DETAIL' && couleur) return teinte(COULEURS.DETAIL, ligneTexte(evenement, false));   // détail : ligne grisée
  const champs = { ...details, ...(integration && { integration }), ...(id === 'demarrage' && { version, role }), id };
  const fin = Object.entries(champs).map(([cle, valeur]) => teinte(GRIS, cle + '=') + valeurTexte(valeur)).join(' ');
  // Date UTC au format ISO 8601, sans millisecondes : identique au champ `date` du format JSON, sans ambiguïté de fuseau.
  const heure = date.replace(/\.\d{3}Z$/, 'Z');
  return `${teinte(GRIS, heure)} ${teinte(COULEURS[niveau], niveau.padEnd(13))} ${teinte(GRIS, '[' + phase + ']')} ${nettoyer(message)}  ${fin}`;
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
  rangement_v1_actif: ['INFO', 'volume', 'Rangement v1 actif. Sauvegarde locale vérifiée et ancien rangement conservé.'],
  rangement_v1_espace_insuffisant: ['AVERTISSEMENT', 'volume', 'Espace insuffisant pour le rangement v1. Le portail utilise le rangement historique.'],
  rangement_v1_refuse: ['AVERTISSEMENT', 'volume', 'Rangement v1 interrompu. Le portail utilise le rangement historique. Vérifiez le volume et le coffre.'],
  rangement_v1_publication_incertaine: ['ERREUR', 'volume', 'Marqueur v1 présent, synchronisation incomplète. Vérifiez le volume avant le redémarrage.'],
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
  installation_attendue: ['INFO', 'application', 'Assistant de première installation disponible sur /admin/. Code : événement installation_code de ce journal ou fichier protégé code-installation.'],
  installation_code_retrait_echec: ['AVERTISSEMENT', 'application', 'Le fichier protégé code-installation n’a pas pu être retiré. Supprimez-le du volume de données.'],
  administrateur_configure: ['DETAIL', 'application', 'Configuration administrateur présente.'],
  ecoute_indisponible: ['ERREUR', 'ecoute', 'Écoute indisponible. Vérifiez la configuration réseau et les ports du service.'],
  ecoute_attendue: ['INFO', 'ecoute', 'Ouverture des écoutes en cours.'],
  docker_proxy_indisponible: ['ERREUR', 'ecoute', 'Proxy Docker indisponible. Vérifiez le montage de la socket Docker et les droits du dossier de la socket filtrée.'],
  docker_proxy_relance: ['AVERTISSEMENT', 'docker', 'Proxy Docker arrêté : nouvelle tentative après une attente croissante.'],
  docker_lecture_active: ['INFO', 'docker', 'Lecture de Docker active : un processus séparé, sous un autre compte, lit la socket du moteur.'],
  docker_lecture_sans_root: ['AVERTISSEMENT', 'docker', 'Socket Docker montée, mais le conteneur ne démarre pas en root : lecture de Docker désactivée. Reprenez user "0:0" et cap_add SETUID et SETGID du compose.yaml de la version.'],
  docker_socket_invalide: ['AVERTISSEMENT', 'docker', '/iportail-moteur/docker.sock n’est pas une socket lisible : lecture de Docker désactivée. Vérifiez le chemin de la socket sur l’hôte.'],
  docker_socket_groupe_refuse: ['AVERTISSEMENT', 'docker', 'La socket Docker appartient au compte ou au groupe du portail (1000 ou 1002) : lecture de Docker désactivée. Donnez-lui son groupe habituel, par exemple chgrp docker /var/run/docker.sock.'],
  docker_amont_actif: ['INFO', 'docker', 'Lecture de Docker par le proxy de socket amont : il refuse les écritures, et le lecteur interne garde sa propre liste de lectures.'],
  docker_amont_permissif: ['AVERTISSEMENT', 'docker', 'Le proxy de socket amont accepte une écriture d’essai : seul le lecteur interne filtre encore. Réglez le proxy en lecture seule (POST=0).'],
  docker_amont_refuse: ['AVERTISSEMENT', 'docker', 'Proxy de socket amont refusé : son nom doit désigner une adresse de réseau privé (service Docker). Lecture de Docker indisponible.'],
  docker_amont_injoignable: ['AVERTISSEMENT', 'docker', 'Proxy de socket amont injoignable : vérifiez son nom, son port et le réseau partagé avec Iportail. Docker indisponible en attendant.'],
  docker_amont_invalide: ['AVERTISSEMENT', 'docker', 'IPORTAIL_DOCKER_AMONT invalide : forme attendue tcp://nom-du-service:2375, sans chemin ni identifiant. Lecture de Docker désactivée.'],
  docker_amont_sans_root: ['AVERTISSEMENT', 'docker', 'IPORTAIL_DOCKER_AMONT renseigné, mais le conteneur ne démarre pas en root : lecture de Docker désactivée. Reprenez user "0:0" et cap_add SETUID et SETGID du compose.yaml de la version.'],
  docker_dossier_socket_absent: ['AVERTISSEMENT', 'docker', 'Le dossier /run/iportail-docker n’est pas inscriptible par le lecteur de Docker : lecture de Docker désactivée. Ajoutez sous tmpfs la ligne « /run/iportail-docker:size=1m,uid=1001,gid=1002,mode=0750 » du compose.yaml de la version.'],
  docker_amont_socket_montee: ['AVERTISSEMENT', 'docker', 'Proxy de socket amont configuré, mais la socket du moteur est encore montée : elle n’est pas utilisée. Retirez son montage (option compose.docker-amont.yaml).'],
  smart_active: ['INFO', 'supervision', 'Santé SMART active : le superviseur lit les disques partagés en lecture seule, toutes les 30 minutes.'],
  smart_sans_root: ['AVERTISSEMENT', 'supervision', 'IPORTAIL_SMART=1, mais le conteneur ne démarre pas en root : santé SMART désactivée.'],
  smart_sans_smartctl: ['AVERTISSEMENT', 'supervision', 'IPORTAIL_SMART=1, mais smartctl est absent de l’image : santé SMART désactivée.'],
  identite_refusee: ['ERREUR', 'demarrage', 'Changement de compte impossible : rien ne démarre en root. Ajoutez cap_add SETUID et SETGID, ou lancez le conteneur en user "1000:1000" (sans lecture de Docker).'],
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
  enedis_courbe_non_souscrite: ['AVERTISSEMENT', 'integration', 'Courbe de charge non activée chez Enedis : consentement « courbe de charge » à compléter sur MyElectricalData.'],
  enedis_courbe_quota: ['INFO', 'integration', 'Collecte détaillée reportée : quota de la passerelle atteint.'],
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
  const detaille = env.IPORTAIL_LOG_DETAIL === '1';
  const json = env.IPORTAIL_LOG_FORMAT === 'json';
  const couleur = !json && couleursActives(env);
  const secrets = valeursSensibles(env);
  // Messages libres d'Iportail : 120 par minute au plus ; le surplus est compté puis signalé une fois.
  const budget = { debut: -Infinity, emis: 0, ignores: 0 };

  function publier(id, niveau, phase, message, intervalle, integration, details, cle = integration ? id + ':' + integration : id) {
    if (niveau === 'DETAIL' && !detaille) return;
    const instant = horloge();
    if (intervalle && instant - (dernier.get(cle) ?? -Infinity) < intervalle) return;
    if (intervalle) {
      if (dernier.size >= 2000) dernier.clear();          // borne la mémoire de l'anti-répétition
      dernier.set(cle, instant);
    }
    const evenement = { date: new Date(instant).toISOString(), niveau, id, ...contexte, phase,
      ...(integration && { integration }), message, ...(details && { details }) };
    // Même borne dans les deux formats, mesurée sur l'objet JSON.
    const objet = JSON.stringify(evenement);
    if (Buffer.byteLength(objet) > 1024) return;
    const ligne = json ? objet : ligneTexte(evenement, couleur);
    try { journal(ligne, niveau); } catch { /* Le journal ne change pas le résultat. */ }
  }

  // Résumé d'une erreur : type et codes de la chaîne de causes. En mode détaillé seulement, les lignes de code et les
  // messages de l'erreur et de ses causes, expurgés et bornés à 200 caractères ; en mode normal, aucun message.
  function resumeErreur(erreur) {
    const codes = [], messages = [];
    for (let e = erreur, n = 0; e && n < 4; e = e.cause, n++) {
      if (typeof e.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(e.code)) codes.push(e.code);
      if (detaille && typeof e.message === 'string' && e.message) messages.push(expurger(e.message, secrets, 200));
    }
    const type = typeof erreur?.name === 'string' && /^[A-Za-z]{1,40}$/.test(erreur.name) ? erreur.name : 'Erreur';
    const pile = detaille ? String(erreur?.stack ?? '').split('\n').slice(1, 6)
      .map((l) => /([\w.-]+\.m?js):(\d+)/.exec(l)).filter(Boolean).map(([, f, n]) => f + ':' + n) : [];
    return { type, ...(codes.length && { codes }), ...(messages.length && { messages }), ...(pile.length && { pile }) };
  }

  function evenement(id) {
    if (!Object.hasOwn(EVENEMENTS, id)) return;
    const [niveau, phase, message] = EVENEMENTS[id];
    publier(id, niveau, phase, message, 60_000);
  }

  return {
    phase(composant) { if (Object.hasOwn(ECHECS, composant)) phase = composant; },
    evenement,
    // Message libre d'Iportail, de la forme « [domaine] texte » : identifiant stable journal_<domaine>, texte expurgé.
    // Un « ⚠ », un mot d'échec ou une vérification proposée en fait un avertissement ; un même texte n'est répété qu'une fois par minute.
    message(brut) {
      const source = brut instanceof Error ? '[application] ' + brut.name : String(brut ?? '');
      const prefixe = /^\[(?:[A-Z]+\] \[)?([a-z0-9-]{1,24})\]\s*/.exec(source);
      const domaine = prefixe ? prefixe[1].replace(/-/g, '_') : 'application';
      const corps = expurger(source.slice(prefixe ? prefixe[0].length : 0), secrets).replace(/^⚠\s*/, '');
      if (!corps) return;
      const alerte = source.includes('⚠') || /\b(?:échec|impossible|indisponible|refus|invalide|illisible|interromp|erreur|vérifiez)/i.test(corps);
      const instant = horloge();
      if (instant - budget.debut >= 60_000) {
        const ignores = budget.ignores;
        Object.assign(budget, { debut: instant, emis: 0, ignores: 0 });
        if (ignores) publier('journal_limite', 'AVERTISSEMENT', 'application',
          'Messages trop nombreux : une partie a été ignorée. Relancez avec IPORTAIL_LOG_DETAIL=1 si le problème persiste.', 0, undefined, { ignores });
      }
      if (budget.emis >= 120) { budget.ignores++; return; }
      budget.emis++;
      publier('journal_' + domaine, alerte ? 'AVERTISSEMENT' : 'INFO', 'application', corps, 60_000, undefined, undefined, domaine + ':' + corps);
    },
    // Code temporaire du premier compte (#646) : chaque nouveau code est écrit une fois, sans anti-répétition ni expurgation.
    // auth.js ne l'appelle que si aucun compte n'existe ; une valeur d'un autre format n'est jamais écrite.
    codeInstallation(code, expire) {
      if (typeof code !== 'string' || !FORMAT_CODE_INSTALLATION.test(code) || !Number.isFinite(expire)) return;
      const fin = new Date(expire);
      const heure = fin.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      publier('installation_code', 'INFO', 'application',
        `Code d’installation : ${code}, valable jusqu’à ${heure} ; ouvrez /admin/.`, 0, undefined, { expire: fin.toISOString() });
    },
    // Erreur non rattrapée : le processus s'arrête et Docker le relance.
    inattendue(erreur) {
      publier('erreur_inattendue', 'ERREUR', phase,
        'Erreur inattendue : le portail s’arrête puis Docker le relance. Si elle revient, relancez avec IPORTAIL_LOG_DETAIL=1 et joignez ces lignes au ticket.',
        0, undefined, resumeErreur(erreur));
    },
    enedisCourbe(etat, statutHttp) {
      const identifiants = { vide: 'enedis_courbe_vide', refusee: 'enedis_courbe_refusee',
        indisponible: 'enedis_courbe_indisponible', 'non-souscrite': 'enedis_courbe_non_souscrite', quota: 'enedis_courbe_quota' };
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
  // Hôte injoignable : cas typique d’un service publié sur l’hôte, visé par son adresse locale depuis le réseau macvlan (#867).
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'EHOSTDOWN') {
    return 'widget_hote_injoignable · Hôte injoignable depuis le conteneur. Pour un service de la même machine, visez son conteneur (http://nom:port) et autorisez cette origine dans *_URL_ORIGINES.';
  }
  if (code === 'ECONNREFUSED') {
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
