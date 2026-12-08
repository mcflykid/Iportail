import { surveillerMemoire } from './journal-memoire.js';
import { creerJournalDemarrage, creerJournalWidgets } from './journal-technique.js';
import { cheminsDonnees, dossierDonneesConfigure, verifierRangementDemarrage } from './chemins-donnees.js';
import { CADENCES } from '../web/public/cadences-sources.js';
// Iportail : Node porte les deux écoutes et supervise les modules locaux.
//  - PUBLIQUE (8080)  : lecture seule (GET/HEAD). C'est elle que Cloudflare expose.
//  - ADMIN   (8081)   : la même chose + administration protégée par mot de passe. Réseau local seulement.
import { creerModules, creerModule, proprietaireRoute, dossiersInterfaces, lireManifestesModules } from './prive/modules.js';
import { creerCatalogueApps, empreinteDossierSync, lireDistribution, lireEtatCatalogue, versionAuMoins } from './prive/catalogue-apps.js';
import { creerJournalConnexions, decrireConnexion, EVENEMENTS_JOURNAL } from './prive/journal-connexions.js';
import { detailConnexion, reductionsAlertesSecurite } from './prive/alertes-securite.js';
import { texteDetailConnexion, texteReductions } from './supervision/centre-notifications.js';
import { creerVerrouProgressif, PALIERS_ADRESSE, PALIERS_COMPTE } from './prive/verrouillage.js';
import { createServer } from 'node:http';
import { avecReleves, entetesReleve } from './releve.js';
import { createRequire } from 'node:module';
import { NOM_ICONE_BOUTIQUE } from './catalogue/validation.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { lstat, opendir, statfs } from 'node:fs/promises';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { idMaintenance, repondreMaintenance } from './supervision/routes-maintenance.js';
import { CSP, enTetesSecurite, repondreJson, repondreErreur, lireJson, creerLimiteur, egalSansFuite, ipClient, cleAdresse, listeAutorisee, configurerHsts, surFermetureReponse } from './securite.js';
import { bornerReceptionCorps, DELAI_CORPS_REQUETE, DELAI_CORPS_TRANSFERT } from './securite.js';
import { creerStatique, empreinteDossiers } from './statique.js';
import { creerVersionsIcones } from './versions-icones.js';
import { ICONES_APPS, cheminSecoursApp, ICONES_RETIREES, iconeRemplacee } from '../web/public/icones-apps.js';
import { creerStockage, projectionPublique, conteneursAttendus, SERVICES_PRIVES, FENETRES_SUPERVISION, MESURES_SUPERVISION } from './disposition.js';
import { creerAuth, cookieSession, cookieEfface } from './auth.js';
import { creerSuiviServices } from './supervision/services.js';
import { cartesDuService } from '../web/public/services-cartes.js';
import { choixNotification, decrireSourcesNotifications, entreeAuCentre } from './supervision/centre-notifications.js';
import { creerEcheances } from './supervision/echeances.js';
import { surveillerVigilance } from './supervision/vigilance.js';
import { creerMeteo, creerVigilance } from './meteo.js';
import { creerLecteurMediasPrives, creerMedias } from './medias/index.js';
import { creerSources } from './sources/index.js';
import { suspendreSources, reprendreSources, attendreSources, annulerSources } from './sources/commun.js';
import { prechaufferWidgets } from './prechauffage-widgets.js';
import { fuseauRegional, jourCivil } from '../web/public/region.js';
import { creerMentions } from './mentions.js';
import { creerDecouverteConteneurs } from './prive/decouverte-conteneurs.js';
import { creerSalonsDiscord } from './supervision/webhooks.js';
import { mesurerAvecFreebox } from './supervision/freebox.js';
import { creerLecteurActiviteBilan } from './supervision/bilan.js';
import paquet from '../package.json' with { type: 'json' };
import donneesDefaut from '../data/disposition.defaut.json' with { type: 'json' };
import { PAS } from './supervision/stockage.js';
import { mesureDemo } from './supervision/demo.js';
import { creerRechercheContenus, fournisseursDeclares, requeteValide } from './recherche-contenus.js';
import { creerCacheVitrine, presenterVitrine, trouverWidgetVitrine } from './vitrine.js';

const charger = createRequire(import.meta.url);
const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconesLivrees = creerVersionsIcones(join(RACINE, 'assets'));
const ROBOTS = 'User-agent: *\nDisallow: /\nContent-Signal: search=no, ai-input=no, ai-train=no\n';
const SORTES = new Set(['recents', 'livres']);
const VERSION_DEVELOPPEMENT = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-dev\.(?:0|[1-9]\d*)$/;

const REVISION = /^[0-9a-f]{12,40}$/;

// Métadonnées gravées dans l'image par les workflows (Dockerfile, ARG en fin d'étape « complet »).
// Une variable vide vaut absence : c'est la valeur par défaut d'une construction locale.
function versionImage(env, versionDeclaree) {
  const candidate = env.IPORTAIL_VERSION_DEVELOPPEMENT;
  if (candidate) {
    const morceaux = typeof candidate === 'string' && VERSION_DEVELOPPEMENT.exec(candidate);
    const baseDeclaree = /^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))/.exec(versionDeclaree)?.[1];
    if (morceaux && morceaux.slice(1, 4).join('.') === baseDeclaree) {
      return { version: candidate, canal: 'Développement' };
    }
    return { version: versionDeclaree, canal: 'Version de construction inconnue' };
  }
  if (env.IPORTAIL_CANAL === 'stable') return { version: versionDeclaree, canal: 'Stable' };
  // Construction locale du canal développement : pas de numéro dev.N, mais une révision vérifiable.
  if (env.IPORTAIL_CANAL === 'developpement' && REVISION.test(env.IPORTAIL_REVISION ?? '')) {
    return { version: versionDeclaree, canal: 'Développement · révision ' + env.IPORTAIL_REVISION.slice(0, 12) };
  }
  return { version: versionDeclaree, canal: 'Version de construction inconnue' };
}
const WIDGETS_SOURCES = new Set(['lecture', 'sorties', 'classement', 'historique']);
const DISQUES = new Set(['nexus', 'synology']);
// Extension de la réponse privée existante. Seuls des états bornés sortent de la base en lecture seule.
function lireActivitesSupervision(fichier, regles, maintenant) {
  const familleDuSignal = (nom) => nom === 'raid' ? 'raid'
    : nom === 'temperature' || nom.startsWith('temperature:') ? 'temperature'
      : nom === 'volume' || nom.startsWith('volume_') ? 'espace'
        : nom === 'memoire' ? 'memoire'
          : nom === 'docker' ? 'conteneurs'
            : nom === 'systemd' ? 'systemd'
              : nom.startsWith('synology:') ? (nom.startsWith('synology:partage:') ? 'montages' : 'synology')
                : '';
  const db = new DatabaseSync(fichier, { readOnly: true });
  try {
    const signaux = db.prepare(`SELECT nom FROM signaux WHERE actif = 1 AND date BETWEEN ? AND ? LIMIT 64`)
      .all(maintenant - 2 * PAS, maintenant);
    const bilans = db.prepare(`SELECT DISTINCT substr(bilan, -5, 2) AS heure FROM envois
      WHERE bilan IS NOT NULL AND livre IS NULL AND date BETWEEN ? AND ? LIMIT 2`).all(maintenant - 60 * 60_000, maintenant);
    return {
      alertesActives: [...new Set(signaux.map(({ nom }) => familleDuSignal(nom)))]
        .filter((id) => id && regles?.[id]?.active === true),
      bilanEnCours: bilans.some(({ heure }) => ['08', '21'].includes(heure) && regles?.['bilan' + heure]?.active === true),
    };
  } finally { db.close(); }
}

// Temps laissé aux collectes en vol pour finir à l'arrêt, avant leur annulation.
const ATTENTE_COLLECTES = 4_000;
const pause = (ms) => new Promise((resoudre) => { const minuteur = setTimeout(resoudre, ms); minuteur.unref?.(); });

export function creerApplication(opts = {}) {
  // Une nouvelle application réactive les collectes partagées, qu'une fermeture précédente avait suspendues.
  reprendreSources();
  const env = opts.env || process.env;
  const { version: versionExecution, canal: canalVersion } = versionImage(env, paquet.version);
  // Rôle du conteneur : 'unique' (tout le site dans un seul conteneur), ou, si on sépare un jour en deux : 'public' (affichage seul, lecture seule,
  // sans administration) et 'prive' (administration + gestion + pages privées). 'tout' = essai local.
  // 'unique' : un seul conteneur qui sert tout le site (pages publiques + pages privées débloquées par le code) = choix du propriétaire.
  const roleDemande = opts.role || env.ROLE || 'tout';
  if (!['public', 'prive', 'unique', 'tout'].includes(roleDemande)) throw new Error('ROLE invalide : unique, public, prive ou tout');
  const role = roleDemande === 'unique' ? 'prive' : roleDemande;
  const dossierDonnees = opts.dossierDonnees || dossierDonneesConfigure(env);
  verifierRangementDemarrage(env, role, dossierDonnees);
  // Comme le registre des modules, le chargement ESM synchrone conserve le contrat de creerApplication.
  const {
    creerEcouteAnnonces, nomsCameras, creerCamerasPortail, creerPontHomekit, identifiantMaison,
    etatLumiereActuel, causeLumiere, LIBELLES_CAUSES, creerReglagesAiDot,
    creerSondesServices, creerLecteurSauvegardes, creerInventaireReseau, TYPE_NOTIFICATION_RESEAU,
    creerSondesEcheances, creerSondeVpn, creerSourcesPrivees, creerFreeboxPlayer,
    creerAppleTvCompanion, toucheAppleTvValide, texteAppleTvValide, presenterAppleTvCompanion, texteAppareil,
    ErreurSessionXbox, periodeCalendrier, nomConteneurDetailValide, creerActivite,
    creerBoutique, creerCycleSupervision, creerNotifieur, destinationsSupervision, creerLecteurMachines,
    creerCoffre, creerAcces, creerEnvironnementPrive, ACCES, avecAppsServices,
  } = role === 'public' ? {} : charger('./prive/demarrage.js');
  const diagnostic = opts.diagnosticDemarrage ?? creerJournalDemarrage({ ...env, ROLE: roleDemande }, opts.journal, { version: versionExecution });
  // Les messages libres d'Iportail passent par le journal technique : identifiant stable, niveau et valeurs expurgées.
  const journal = opts.journal || ((message) => diagnostic.message(message));
  const tracerWidget = creerJournalWidgets({ detail: env.IPORTAIL_LOG_DETAIL === '1', journal,
    diagnostic: opts.diagnosticDemarrage ? diagnostic : null });
  const chemins = cheminsDonnees(dossierDonnees);
  if (role !== 'public') mkdirSync(dossierDonnees, { recursive: true, mode: 0o700 });

  const racineModules = opts.racineModules ?? join(RACINE, 'modules');
  // Collection immuable de l’image : les modules optionnels n’y sont chargés qu’une fois installés (état dans le volume de données).
  const racineDistribution = opts.racineDistribution ?? join(RACINE, 'distribution');
  const empreinteWeb = empreinteDossiers([join(RACINE, 'web', 'public'), join(RACINE, 'web', 'admin'), ...dossiersInterfaces(racineModules)]);
  // Coffre de clés : adresses et clés saisies dans l'interface, chiffrées dans le dossier de données (jamais dans le rôle public).
  const camerasEmbarquees = ['prive', 'tout'].includes(role);
  const camerasConfigurees = camerasEmbarquees ? nomsCameras(env, { inclureReserves: true }) : [];
  const portabiliteCoffre = role !== 'public' && charger('./prive/coffre-portable.js');
  if (role !== 'public') opts.diagnosticDemarrage?.phase('coffre');
  const coffre = role === 'public' ? null : creerCoffre({ dossier: dossierDonnees, env, journal, lectureStricte: true,
    notifierAiDot(db, centre, evenement) {
      const { type, gravite, date } = evenement;
      const choix = choixNotification(stockage.lire().reglages, type, destinations, { gravite, date });
      centre.ajouter({ ...evenement, banniere: choix.banniere, masquee: !entreeAuCentre(choix) });
      supervision.noterDiscord(db, evenement);
    },
    variablesAutorisees: portabiliteCoffre.VARIABLES_COFFRE, variablesVersionnees: ['AIRVPN_API_KEY'] });
  if (coffre) opts.diagnosticDemarrage?.evenement('coffre_disponible');
  opts.diagnosticDemarrage?.phase('application');
  const coffrePortable = portabiliteCoffre && portabiliteCoffre.creerPortabiliteCoffre(coffre, env, { dossier: dossierDonnees });
  let requeteCoffreEnCours = false;
  const manifestes = lireManifestesModules(racineModules, journal);
  const etatCatalogue = role === 'public' ? { installes: [], desactives: [] } : lireEtatCatalogue(dossierDonnees, journal, {
    coffre, manifestes, hpDeplace: existsSync(join(racineDistribution, 'hp', 'manifest.json')) && !existsSync(join(racineModules, 'hp', 'manifest.json')),
  });
  const distribues = role === 'public' ? new Map() : lireDistribution(racineDistribution, journal);
  const manifestesDistribues = role === 'public' ? new Map() : lireManifestesModules(racineDistribution);
  const versionWeb = createHash('sha1').update(empreinteWeb).update(iconesLivrees.revision)
    .update([...distribues.values()].map(({ sha256 }) => sha256).join('')).digest('hex').slice(0, 10);
  const installesDistribution = etatCatalogue.installes.filter(id => distribues.has(id) && manifestesDistribues.has(id) && !manifestes.has(id));
  const versionsDistribuees = new Map();
  for (const id of installesDistribution) {
    const minimum = manifestesDistribues.get(id).fiche.iportailMin;
    if (minimum && !versionAuMoins(paquet.version, minimum)) continue;
    // L’empreinte du paquet est contrôlée avant chaque chargement : un paquet modifié reste hors du registre.
    try {
      if (empreinteDossierSync(distribues.get(id).dossier) !== distribues.get(id).sha256) throw new Error();
      versionsDistribuees.set(id, manifestesDistribues.get(id));
    } catch { journal('[catalogue] Paquet ' + id + ' ignoré : contenu non conforme au catalogue.'); }
  }
  for (const [id, meta] of versionsDistribuees) manifestes.set(id, meta);
  const envSources = coffre ? creerEnvironnementPrive(env, coffre) : env;
  let modeCompteAtelier3d;
  if (coffre) {
    try {
      const { etatDissociation } = charger('./stockage/dissociation-atelier3d.js');
      modeCompteAtelier3d = etatDissociation(dossierDonnees);
    } catch { modeCompteAtelier3d = 'invalide'; }
  }
  const compteDansCoffre = coffre && (modeCompteAtelier3d === 'associe-coffre' ||
    (!['associe-fichier', 'invalide'].includes(modeCompteAtelier3d) && !existsSync(chemins.atelierCompte)));
  const contexteModules = { racine: racineModules, env, dossierDonnees, journal, journalAtelier: diagnostic.atelier, versionWeb, versionPortail: paquet.version,
    lireAdresseFreebox: () => envSources.FREEBOX_URL,
    lireAdresseGluetun: () => envSources.GLUETUN_URL,
    lireCleGluetun: () => envSources.GLUETUN_API_KEY,
    accesAirvpn: {
      lireCle: () => coffre?.lire('AIRVPN_API_KEY'),
      etatCle: () => ({ presente: coffre?.existe('AIRVPN_API_KEY') === true, revision: coffre?.version('AIRVPN_API_KEY') ?? 0 }),
      lireAppareil: () => coffre?.lire('AIRVPN_APPAREIL'),
    },
    // App Notifications : accès au centre, résolu à la requête (la supervision est créée après le registre).
    accesNotifications: {
      lireHistorique: () => supervision.lireHistorique(),
      marquerLues: (ids) => supervision.marquerLues(ids),
      effacerHistorique: (ids) => supervision.effacerHistorique(ids),
      mettreEnPause: (source, duree) => supervision.mettreEnPause(source, duree),
      reprendre: (source) => supervision.reprendre(source),
    },
    importerNotificationsAtelier: (evenements) => supervision.importerNotificationsAtelier(evenements),
    // App Musique : adresse et jeton Plex lus à la demande (coffre compris), jamais transmis au navigateur.
    lireAccesPlex: () => ({ url: envSources.PLEX_URL, jeton: envSources.PLEX_TOKEN, fichier: envSources.PLEX_TOKEN_FILE }),
    coffreAtelier3d: coffre?.materielAtelier3d,
    coffreCompteAtelier3d: compteDansCoffre ? coffre?.compteAtelier3d : null,
    coffreFilaments: coffre?.fichesFilament,
    effacerCompteCoffreAtelier3d: coffre?.compteAtelier3d.effacer };
  const modules = creerModules({ ...contexteModules, manifestes, publicSeulement: role === 'public',
    desactives: new Set(etatCatalogue.desactives) });
  const catalogueApps = role === 'public' ? null : creerCatalogueApps({ dossierDonnees, racineModules, racineDistribution, env, journal,
    versionPortail: paquet.version, modules, coffre, manifestes, etatInitial: etatCatalogue, distribution: distribues, manifestesDistribues,
    creerInstance: (id, meta) => creerModule(id, meta, contexteModules) });
  // Lues à la requête : le catalogue active et désactive des modules sans redémarrage.
  const applicationsPubliques = () => [...modules].filter(([, m]) => m.portee === 'publique').map(([id]) => id);
  const modulesAccessibles = session => [...modules].filter(([, m]) => m.portee === 'publique' || session || !m.sessionReelle).map(([id]) => id);
  const destinations = coffre ? destinationsSupervision(env, coffre) : {};
  const salonsDiscord = coffre && creerSalonsDiscord({ coffre, destinations, appeler: opts.appelerSupervision, horloge: opts.horlogeSupervision });
  const sansAppStore = (d, session) => session ? d : { ...d, dock: d.dock.filter((id) => id !== 'appstore') };
  const stockage = creerStockage({
    dossierDonnees, fichierDefaut: opts.fichierDefaut ?? join(RACINE, 'data', 'disposition.defaut.json'),
    lectureSeule: role === 'public', manifestes, coffre, appStoreActif: () => modules.get('appstore')?.portee === 'privee',
  });
  // Le conteneur public n'a ni mot de passe ni session : l'authentification n'y existe pas.
  const notifieur = role === 'public' ? null : (opts.notifieur || creerNotifieur({ env: envSources, journal }));
  // Les routes d’authentification transmettent leur résultat au centre privé.
  // Alerte de connexion : détail fermé (appareil, lieu approximatif, méthode), jamais l’adresse IP ni le compte.
  const alerter = (quoi, req, methode = '') => supervision?.notifierConnexion(quoi, detailConnexion(decrireConnexion(req, { proxyFiable, autorises }), methode));
  // Échecs rapprochés : 5 refus ou limitations en 10 minutes, toutes adresses confondues, alertent tout de suite
  // (au plus une fois par quart d’heure). Le compteur reste en mémoire : le journal, lui, garde tout.
  const FENETRE_ECHECS = 10 * 60_000, SEUIL_ECHECS = 5, PAUSE_ALERTE_ECHECS = 15 * 60_000;
  let echecsRecents = [], derniereAlerteEchecs = -Infinity;
  const compterEchec = () => {
    const maintenant = Date.now();
    echecsRecents = [...echecsRecents.filter((date) => maintenant - date < FENETRE_ECHECS), maintenant].slice(-1000);
    if (echecsRecents.length >= SEUIL_ECHECS && maintenant - derniereAlerteEchecs >= PAUSE_ALERTE_ECHECS) {
      derniereAlerteEchecs = maintenant;
      supervision?.alerterSecurite('echecs-rapproches', String(Math.min(echecsRecents.length, 999_999)));
    }
  };
  const cookieSecurise = env.COOKIE_SECURE === '1';
  const hotesAdmin = (env.HOTES_ADMIN || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const relaisAdminRequis = role !== 'public' && env.ADMIN_PROXY_AUTORISES !== undefined;
  const relaisAdmin = listeAutorisee(env.ADMIN_PROXY_AUTORISES);
  if (relaisAdminRequis && (!relaisAdmin.size || !hotesAdmin.length || !cookieSecurise || env.EXIGER_2FA === '0')) {
    throw Object.assign(new Error('Le relais administratif exige des pairs et des hôtes explicites, le cookie Secure et la double authentification.'),
      { code: 'IPORTAIL_PROXY_CONFIGURATION' });
  }
  const signeProduction = env.NODE_ENV === 'production' || env.COOKIE_SECURE === '1' || env.TRUST_PROXY === '1' || roleDemande === 'public';
  // L’image de production refuse les deux modes sans mot de passe, même sans signal émis par un proxy.
  const sansAuth = env.AUTH_DESACTIVEE === '1';
  if (sansAuth && signeProduction) throw new Error('AUTH_DESACTIVEE=1 est interdit en production.');
  if (sansAuth) journal('[admin] ⚠ MODE ESSAI : mot de passe DÉSACTIVÉ. Accès limité au poste local.');
  const modeEssai = env.DEV === '1' && !signeProduction
    && ['prive', 'tout'].includes(roleDemande);
  const boucleLocale = (adresse) => ['127.0.0.1', '::1'].includes(String(adresse).replace(/^::ffff:/, ''));
  const connexionDirecteLocale = (req) => boucleLocale(req.socket.remoteAddress)
    && !Object.keys(req.headers).some((nom) => /^(?:forwarded$|x-forwarded-|x-real-ip$|cf-)/.test(nom));
  const connexionLocale = (req) => connexionDirecteLocale(req)
    && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? '');
  const fichierOuvert = chemins.modeLocal;
  const essaiLocal = (req) => modeEssai && connexionLocale(req);
  const lireOuvert = () => { try { return modeEssai && JSON.parse(readFileSync(fichierOuvert, 'utf8')).actif === true; } catch { return false; } };
  if (role !== 'public' && signeProduction) { try { unlinkSync(fichierOuvert); } catch { /* absent : rien à retirer */ } }   // en production, un ancien réglage « sans mot de passe » ne doit jamais se réactiver tout seul
  let ouvertPersistant = lireOuvert();
  if (ouvertPersistant) journal('[admin] ⚠ Mot de passe désactivé par réglage (poste local seulement).');
  // L’exception locale existante s’applique de la même façon aux routes et à leurs modules.
  function modeLocalPermis(req, ecriture = false) {
    if (!connexionLocale(req)) return false;
    if (sansAuth) return true;
    return ouvertPersistant && (!ecriture || Boolean(req.headers.origin));
  }
  // Ce choix de navigateur permet de rester visiteur après une déconnexion sur un portail local ouvert.
  const choixVisiteurLocal = req => /(?:^|;\s*)nexus_visiteur_local=1(?:;|$)/.test(req.headers.cookie || '');
  const accesLocalSansMotDePasse = (req, ecriture = false) => modeLocalPermis(req, ecriture) && !choixVisiteurLocal(req);
  const proxyFiable = env.TRUST_PROXY === '1';
  const autorises = listeAutorisee(env.PROXY_AUTORISES);
  const installationSurHttps = (req) => Boolean(req.socket.encrypted)
    || (proxyFiable && autorises.has(String(req.socket.remoteAddress || '').toLowerCase().replace(/^::ffff:/, ''))
      && req.headers['x-forwarded-proto'] === 'https');
  // Sans liste d'adresses de confiance (comportement voulu, testé), l'adresse transmise est ignorée : à corriger en production, sinon 5 échecs de n'importe qui bloquent aussi le propriétaire.
  if (proxyFiable && autorises.size === 0) diagnostic.evenement('proxy_confiance_absente');
  configurerHsts(cookieSecurise);
  const production = env.NODE_ENV === 'production';
  const codeDansFichier = production || !opts.journal;
  const auth = role === 'public' ? null : creerAuth({ dossierDonnees, coffre, journal,
    diagnosticInstallation: opts.diagnosticDemarrage ? etat => etat === 'code_retrait_echec' && diagnostic.evenement('installation_code_retrait_echec') : null,
    annoncerCode: diagnostic.codeInstallation ? (code, expire) => diagnostic.codeInstallation(code, expire) : null,
    exiger2fa: production || env.EXIGER_2FA !== '0', secure: cookieSecurise, codeDansFichier });
  const meteo = creerMeteo({ lireDisposition: () => stockage.lire(), appeler: opts.appelerMeteo || opts.appelerHttp || fetch, journal });
  const vigilance = role === 'public' ? null : creerVigilance({ cle: env.METEO_FRANCE_VIGILANCE_API_KEY, jeton: env.METEO_FRANCE_VIGILANCE_TOKEN,
    departement: env.VIGILANCE_DEPARTEMENT, zone: env.VIGILANCE_ZONE, nuts: env.VIGILANCE_NUTS,
    appeler: opts.appelerMeteo || opts.appelerHttp || fetch, horloge: opts.horlogeSupervision, journal });
  const lireMentions = creerMentions(dossierDonnees, { journalActif: Boolean(auth), journal,
    coffre: opts.reprendreMentions === false ? null : coffre,
  });
  const licencePolices = readFileSync(join(RACINE, 'assets', 'polices', 'LICENSE'), 'utf8');
  const medias = opts.medias || creerMedias({ env, journal });
  const lireMediasPrives = coffre && creerLecteurMediasPrives(envSources, journal);
  // Données privées : instanciées seulement hors du rôle public (le public n'a ni clés ni accès aux services).
  const acces = coffre ? creerAcces({ coffre, env }) : null;
  if (coffre) {
    const { reprendreAccesServeur } = charger('./prive/reprendre-acces.js');
    const nombre = reprendreAccesServeur(coffre, env);
    if (nombre) journal(`[INFO] [coffre] ${nombre} accès repris depuis la configuration du conteneur`);
  }
  // Les sources du portail réutilisent les accès configurés dans le coffre.
  const appleTv = coffre && creerAppleTvCompanion(envSources, { connecter: opts.connecterAppleTv, horloge: opts.horlogeTelecommande });
  const freeboxPlayer = coffre && creerFreeboxPlayer(envSources, { appeler: opts.fetchFreeboxPlayer, horloge: opts.horlogeTelecommande });
  const lireFuseau = () => fuseauRegional(stockage.lire().reglages);
  const calendrierPortail = () => {
    const maintenant = Date.now();
    return { instant: Math.floor(maintenant / 1000), jour: jourCivil(maintenant, lireFuseau()) };
  };
  const sources = opts.sources || creerSources({ env, journal, lireFuseau, observerIntegration: coffre ? undefined : diagnostic.integration });
  const sourcesWidgetsPrives = coffre && (opts.sources || creerSources({ env: envSources, journal, lireFuseau, observerIntegration: diagnostic.integration }));
  if (!opts.sources) (sourcesWidgetsPrives ?? sources).prechauffer({ synology: role !== 'public' });
  let activite = null;
  const privees = role === 'public' ? null : (opts.sourcesPrivees || creerSourcesPrivees({
    env, journal, coffre, dossierDonnees, appelerHttp: opts.appelerSourcesPrivees, observerIntegration: diagnostic.integration, diagnosticDemarrage: diagnostic, releverLampes: (lampes, date) => activite?.releverTableaux({ lampes }, date),
    lireFriseLampes: (fin) => activite?.lireFriseLampes(fin),
  }));
  // Le rôle public ne charge ni le moteur de flux ni son stockage.
  let actualites;
  const ouvrirActualites = () => actualites ??= Promise.resolve().then(() =>
    modules.get('actualites')?.ouvrirMoteur?.({ dossier: dossierDonnees, coffre, journal, ...opts.actualites })
  ).catch(() => { journal('[actualites] Stockage indisponible.'); actualites = null; return null; });
  // Amorçage : CPU, débits et charge se calculent entre deux relevés. Sans amorçage, les widgets restent vides
  // une à deux minutes après chaque redémarrage ; on prend donc deux relevés rapprochés dès le démarrage.
  if (privees && !opts.sourcesPrivees && env.DEV !== '1') {
    const amorcer = () => { for (const [nom, arg] of [['conteneurs'], ['serveur', 'nexus']]) Promise.resolve(privees.lire(nom, arg)).catch(() => {}); };
    setTimeout(amorcer, 1500).unref();
    setTimeout(amorcer, 13_000).unref();
  }
  const iconesPortail = new Map(readdirSync(join(RACINE, 'assets', 'icons'))
    .filter((f) => /^[a-zA-Z0-9_-]+\.(svg|png|webp)$/.test(f)).map((f) => [f.split('.')[0].toLowerCase(), '/assets/icons/' + f]));
  for (const [id, [, ancien]] of Object.entries(ICONES_APPS)) {
    if (ancien) continue;
    const chemin = cheminSecoursApp(null, id, true);
    iconesPortail.set(id, chemin);
    iconesPortail.set(id.replaceAll('-', ''), chemin);
  }
  for (const [id, famille] of Object.entries(ICONES_RETIREES)) {
    const chemin = `/assets/icons-v2/familles/${famille}.svg`;
    iconesPortail.set(id, chemin);
    iconesPortail.set(id.replaceAll('-', ''), chemin);
  }
  const lireMachines = privees && creerLecteurMachines({
    fichier: chemins.supervision, privees,
    actif: env.SUPERVISION_ACTIVE === '1', horloge: opts.horlogeSupervision,
  });
  const boutique = coffre ? creerBoutique({ dossier: dossierDonnees, coffre, acces, privees, journal,
    iconeLocale: (nom) => iconesPortail.get(String(nom).toLowerCase()) ?? '/assets/icons/portail.png',
    transport: opts.transportBoutique, reprendre: opts.reprendreConnecteurs }) : null;
  // Calendrier préchauffé (26/11/2026) : le mois en cours (fenêtre identique à celle du Calendrier : du 1er − 7 j au 1er du
  // mois suivant + 7 j) est lu au démarrage puis toutes les 3 h, pour que même la première ouverture soit immédiate.
  if (privees && !opts.sourcesPrivees && env.DEV !== '1') {
    const prechaufferCalendrier = () => {
      const jour = jourCivil(Date.now(), lireFuseau());
      const decaler = (d, n) => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);
      // Mois en cours et mois suivant (le plus consulté après lui), l'un après l'autre pour ne pas charger les sources.
      const fenetres = [0, 1].map((ecart) => {
        const premier = new Date(jour.slice(0, 7) + '-01T00:00:00Z');
        premier.setUTCMonth(premier.getUTCMonth() + ecart);
        const suivant = new Date(premier);
        suivant.setUTCMonth(suivant.getUTCMonth() + 1);
        return { debut: decaler(premier, -7), fin: decaler(suivant, 7) };
      });
      fenetres.reduce((p, fenetre) => p.then(() => privees.lireCalendrier(fenetre,
        boutique && ((nom) => boutique.lireServiceRiche(nom, fenetre)))).catch(() => {}), Promise.resolve());
    };
    setTimeout(prechaufferCalendrier, 20_000).unref();
    setInterval(prechaufferCalendrier, 3 * 3_600_000).unref();
  }
  const reglagesAiDot = coffre ? creerReglagesAiDot(coffre, env) : null;
  const spectateursCamera = new WeakMap();
  const cameras = coffre && creerCamerasPortail({ env, coffre, cameras: camerasConfigurees, embarquer: camerasEmbarquees,
    envImages: envSources, journal, spectateur: (res) => spectateursCamera.get(res)?.(), creerGo2rtc: opts.creerGo2rtc,
    appelerHttp: opts.appelerHttp, dureeFluxCamera: opts.dureeFluxCamera });
  // Pont Apple Maison (HomeKit) : désactivé sans HOMEKIT_ADRESSE, jamais en rôle public.
  const homekit = cameras && camerasEmbarquees ? (opts.creerPontHomekit ?? creerPontHomekit)({ env, coffre, dossierDonnees,
    cameras: () => cameras.noms(), journal }) : null;
  const noterDiscord = (db, evenement) => supervision.noterDiscord(db, evenement);
  const echeances = coffre && creerEcheances({
    fichier: chemins.supervision,
    sondes: opts.sondesEcheances ?? creerSondesEcheances({ env: envSources, privees, cameras, coffre, appeler: opts.appelerHttp }),
    horloge: opts.horlogeSupervision, reglages: () => stockage.lire().reglages, journal, noterDiscord,
  });
  const decouverteConteneurs = role === 'public' ? null : creerDecouverteConteneurs({
    coffre, dossier: dossierDonnees,
    lireNoms: () => privees.lireNomsDocker?.() ?? null,
    lireSuivis: () => conteneursAttendus(stockage.lire()),
    lireEtiquetes: () => privees.lireSuggestionsDocker?.() ?? [],
  });
  const suiviServices = coffre && creerSuiviServices({
    fichier: chemins.supervision,
    sondes: creerSondesServices({ env: envSources, appeler: opts.appelerHttp }),
    lireSauvegardes: creerLecteurSauvegardes({ env: envSources, dossierDonnees, appeler: opts.appelerHttp }),
    actif: env.SUPERVISION_ACTIVE === '1',
    horloge: opts.horlogeSupervision, reglages: () => stockage.lire().reglages, journal, noterDiscord,
    seuilsJours: { portail: env.SAUVEGARDE_PORTAIL_MAX_JOURS,
      synology: env.SAUVEGARDE_SYNOLOGY_MAX_JOURS },
  });
  const limiteurBoutique = creerLimiteur({ max: 20, fenetreMs: 60_000 });
  // App Fichiers (remplace FileBrowser) : un seul dossier racine, administration seulement.
  let partages = null;      // créé juste après : un renommage ou une suppression dans Fichiers met à jour les liens de partage
  const fichiers = modules.get('fichiers')?.creerFichiers?.({ racine: env.FICHIERS_RACINE, dossierDonnees, coffre: existsSync(chemins.fichiersReglages) ? null : coffre, journal, surChemin: (a, n) => partages?.suivre(a, n), limiteEnvoi: Number(env.FICHIERS_ENVOI_MAX) || undefined,
    quotaOctets: env.FICHIERS_QUOTA_OCTETS === undefined ? undefined : Number(env.FICHIERS_QUOTA_OCTETS),
    reserveOctets: env.FICHIERS_RESERVE_OCTETS === undefined ? undefined : Number(env.FICHIERS_RESERVE_OCTETS),
  });
  const limiteurFichiers = creerLimiteur({ max: 120, fenetreMs: 60_000 });
  partages = fichiers ? modules.get('fichiers').creerPartages({ dossierDonnees, fichiers, coffre: existsSync(chemins.fichiersPartages) ? null : coffre, journal }) : null;
  // Adresse publique du portail (pour afficher le lien complet à envoyer). Facultatif ; jamais utilisée pour appeler quoi que ce soit.
  const urlPubliquePartage = (() => { try { const u = new URL(env.PARTAGE_URL_PUBLIQUE ?? ''); return ['https:', 'http:'].includes(u.protocol) ? u.origin : ''; } catch { return ''; } })();
  const limiteurPartageLien = creerLimiteur({ max: 8, fenetreMs: 15 * 60 * 1000 });     // essais de mot de passe par adresse ET par lien
  const limiteurPartageIp = creerLimiteur({ max: 40, fenetreMs: 15 * 60 * 1000 });
  // Plafond par lien, tous visiteurs confondus : sans lui, changer d'adresse à chaque essai suffirait à tester un mot de passe court.
  // Revers assumé : une rafale bloque aussi les vrais destinataires pendant 15 min (ceux qui ont déjà le cookie ne sont pas touchés).
  const limiteurPartageTotal = creerLimiteur({ max: 30, fenetreMs: 15 * 60 * 1000 });
  if (role !== 'public') {
    try { activite = creerActivite({ env: envSources, fichierSupervision: chemins.supervision, fichierAllumage: chemins.maisonAllumage, journal }); }
    catch { journal('[activite] configuration indisponible'); }
  }
  const supervision = role === 'public' ? null : creerCycleSupervision({
    env, envSources, cameras, dossierDonnees, destinations, journal, appeler: opts.appelerSupervision,
    horloge: opts.horlogeSupervision,
    atelierDisponible: () => modules.has('atelier3d'),
    mesurer: mesurerAvecFreebox({ env, envSources, dossierDonnees, mesurer: opts.mesurerSupervision,
      lire: () => privees.lireFreeboxNative?.('alertes') }),
    lireConfiguration: () => stockage.lire().reglages, notifieur,
    lireVpn: creerSondeVpn(envSources, journal),
    privees, releverActivite: (date) => activite?.relever?.(privees.lireEtatNatif, date),
    lireConteneursAttendus: () => conteneursAttendus(stockage.lire()),
    lireActiviteBilan: (date) => creerLecteurActiviteBilan(envSources)?.(date) ?? Promise.resolve(null),
    lireLectures: () => sourcesWidgetsPrives?.lireLecturePrivee?.(),
  });
  const cacheVitrine = creerCacheVitrine({ delai: CADENCES.vitrine });
  async function lireDonneesVitrine(widget) {
    const c = widget.config ?? {};
    const type = widget.type;
    if (type.startsWith('prive-stats-')) return supervision.lire(type.slice(12), c.fenetre ?? '24h');
    if (type === 'prive-appareil' && c.variante && ['freebox', 'synology'].includes(c.appareil)) return privees.lire('serveur', c.appareil);
    if (type === 'prive-appareil' && c.appareil === 'enedis') {
      const donnees = await privees.lire('enedis');
      const jours = Array.isArray(donnees?.jours) ? donnees.jours : [];
      const dernier = jours.at(-1);
      const recents = jours.slice(-30);
      return {
        ...(Number.isFinite(dernier?.wh) ? { energieJour: dernier.wh } : {}),
        ...(recents.length ? { energie30Jours: recents.reduce((total, jour) => total + (Number.isFinite(jour.wh) ? jour.wh : 0), 0) } : {}),
        ...(donnees?.demo === true ? { demo: true } : {}),
        ...(Array.isArray(donnees?.courbe?.points) ? { points: donnees.courbe.points.slice(-24).map((point) => ({ valeur: point.w })).filter((point) => Number.isFinite(point.valeur)) } : {}),
      };
    }
    if (type === 'prive-appareil') return privees.lire('appareil', c.appareil);
    if (type === 'prive-conteneurs') return privees.lire('conteneurs');
    if (type === 'prive-conteneurs-sante') return privees.lire('conteneurs-resume');
    if (type === 'prive-conteneur') return privees.lire('conteneur-detail', c.conteneur);
    if (type === 'prive-machines') return lireMachines({ historique: true });
    if (type === 'prive-services') return suiviServices.lire();
    if (type === 'prive-catalogue') return boutique
      ? boutique.lireServiceRiche(c.service, 'complet') : privees.lireServiceRiche(c.service, { format: 'complet' });
    if (type === 'prive-consommation') {
      const donnees = privees.energieMaison?.lire() ?? { maison: null };
      return { maison: donnees.maison };
    }
    if (type === 'prive-actualites') {
      const service = await ouvrirActualites();
      return service?.moteur.widget() ?? privees.lire('actualites');
    }
    if (type === 'prive-activite') return activite?.lireTableaux();
    if (type === 'prive-lectures') return privees.lire('lectures');
    if (type === 'prive-telechargements') return privees.lire('telechargements');
    return null;
  }
  const reseau = privees && creerInventaireReseau({
    fichier: chemins.supervision, coffre,
    lireSources: () => privees.lireTopologieNatif?.(), reglages: () => stockage.lire().reglages, noterDiscord,
    horloge: opts.horlogeSupervision, journal,
  });
  const annoncesLan = auth && (opts.annoncesLan || creerEcouteAnnonces());
  // Journal des connexions : non effaçable, chaîné, ancré dans le coffre (voir server/prive/journal-connexions.js).
  const connexions = auth && creerJournalConnexions(chemins.journalConnexions, { ancre: coffre.journalConnexions });
  // Repère d’appareil : cookie aléatoire réservé à l’API d’administration, distinct de la session. Il sert seulement
  // à savoir ce que CET appareil a déjà vu ; le journal n’en garde qu’un HMAC tronqué.
  const NOM_REPERE = 'iportail_repere', VIE_REPERE_S = 400 * 86400;
  const lireRepere = (req) => {
    const brut = String(req.headers.cookie ?? '').split(';').map((x) => x.trim()).find((x) => x.startsWith(NOM_REPERE + '='));
    const id = brut?.slice(NOM_REPERE.length + 1) ?? '';
    return /^[0-9a-f]{64}$/.test(id) ? id : '';
  };
  const cookieRepere = (id) => `${NOM_REPERE}=${id}; HttpOnly; SameSite=Strict; Path=/admin/api; Max-Age=${VIE_REPERE_S}${cookieSecurise ? '; Secure' : ''}`;
  const noterConnexion = (type, req, authentifie = false, entree = '', methode = '', repere = lireRepere(req)) => {
    // Une panne du journal (base verrouillée, disque plein) ne bloque jamais la requête en cours.
    try {
      connexions?.noter(type, decrireConnexion(req, { proxyFiable, autorises }), authentifie ? auth.nomUtilisateur() || 'Administrateur' : '',
        entree, methode, repere ? connexions.empreinteAppareil(repere) : '');
    } catch { /* le journal reprendra au lot suivant */ }
  };
  const noterVisite = (req, entree, admin) => {
    if (!connexions || req.method !== 'GET') return;
    const authentifie = Boolean(auth.session(req, { passif: true }));
    const accesLocal = admin && (entree === 'Accueil' || entree === 'Administration') && !authentifie && accesLocalSansMotDePasse(req);
    const methode = accesLocal ? 'local' : '';
    noterConnexion('visite', req, authentifie, entree, methode);
  };
  // Autres actions limitées (code d’installation, accès, appairage, lumières…) : fenêtre fixe de 5 essais par quart
  // d’heure, sans palier progressif. Une lampe hors ligne ne doit pas priver le propriétaire de commandes pendant des heures.
  const limiteurConnexion = creerLimiteur({ max: 5, fenetreMs: 15 * 60 * 1000 });
  // Connexion seulement, par adresse (ou appareil de confiance) : 5 échecs en 15 min verrouillent, de plus en plus
  // longtemps à chaque récidive (15 min… 24 h), puis la source est oubliée après 24 h de calme.
  const verrouConnexion = creerVerrouProgressif({ seuil: 5, fenetreMs: 15 * 60 * 1000, paliersMs: PALIERS_ADRESSE });
  // Compte : 10 échecs répartis en 15 min, visant le nom d’administrateur, le verrouillent 5 min… 60 min. Un appareil
  // de confiance et un code de secours y échappent : le propriétaire garde toujours un moyen d’entrer.
  const verrouCompte = creerVerrouProgressif({ seuil: 10, fenetreMs: 15 * 60 * 1000, paliersMs: PALIERS_COMPTE });
  // Codes de secours : aucun plafond global, qu’un attaquant pourrait saturer pour bloquer le propriétaire. Ils restent
  // soumis au verrou progressif de leur adresse ; leur entropie et leur usage unique bornent une recherche répartie.
  const limiteurGlobal = creerLimiteur({ max: 60, fenetreMs: 15 * 60 * 1000 });   // filet de sécurité si quelqu'un contourne la limite par adresse

  // Plafond de calculs coûteux (scrypt) simultanés : le surplus est refusé tout de suite, le site public reste réactif.
  let calculsEnCours = 0;
  const MAX_CALCULS = 2;
  const surCalcul = async (res, travail) => {
    if (calculsEnCours >= MAX_CALCULS) return repondreJson(res, 429, { erreur: 'Trop de demandes. Réessayez dans un instant.' }, { 'Retry-After': '5' });
    calculsEnCours += 1;
    try { return await travail(); } finally { calculsEnCours -= 1; }
  };
  // Mots de passe des liens de partage : plafond SÉPARÉ (un calcul à la fois). Une rafale venue d'Internet sur un lien
  // ne prend donc ni les places de la connexion du propriétaire, ni tous les fils de calcul qui servent aussi les fichiers.
  let calculsPartage = 0;
  const surCalculPartage = async (res, travail) => {
    if (calculsPartage >= 1) return repondreJson(res, 429, { erreur: 'Trop de demandes. Réessayez dans un instant.' }, { 'Cache-Control': 'no-store', 'Retry-After': '5' });
    calculsPartage += 1;
    try { return await travail(); } finally { calculsPartage -= 1; }
  };

  // « Appareil de confiance » : après une connexion réussie, le navigateur reçoit un cookie signé (distinct de la session).
  // Avec lui, la connexion échappe au plafond global (60 essais / 15 min pour tout Internet) et à la limite de l'adresse,
  // et ne garde que sa propre limite (5 essais). Sans cela, n'importe qui pouvait bloquer le propriétaire en envoyant
  // 60 requêtes vides par quart d'heure (ou 5 si tous les visiteurs partagent l'adresse du tunnel). Le cookie ne remplace
  // ni le mot de passe ni le code : il ne change que le compteur utilisé.
  const NOM_APPAREIL = 'nexus_appareil', VIE_APPAREIL_MS = 90 * 86400e3;
  let secretAppareils;
  const cleAppareils = () => {
    if (secretAppareils) return secretAppareils;
    // Clé conservée dans les données (0600) pour survivre aux redémarrages ; à défaut, clé en mémoire (perdue au redémarrage).
    const f = chemins.appareilsConfiance;
    try { const b = readFileSync(f); if (b.length === 32) return (secretAppareils = b); } catch { /* absente : créée ci-dessous */ }
    secretAppareils = randomBytes(32);
    try { writeFileSync(f, secretAppareils, { mode: 0o600, flag: 'wx' }); } catch { /* lecture seule ou déjà là : clé en mémoire */ }
    return secretAppareils;
  };
  const signerAppareil = (base) => createHmac('sha256', cleAppareils()).update('appareil:' + base).digest('base64url');
  function appareilConfiance(req) {
    const brut = String(req.headers.cookie ?? '').split(';').map((x) => x.trim()).find((x) => x.startsWith(NOM_APPAREIL + '='));
    const m = /^([0-9a-f]{32})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(brut?.slice(NOM_APPAREIL.length + 1) ?? '');
    if (!m || Number(m[2]) <= Date.now()) return null;
    return egalSansFuite(m[3], signerAppareil(m[1] + '.' + m[2])) ? m[1] : null;
  }
  function cookieAppareil(id = randomBytes(16).toString('hex')) {
    const base = id + '.' + (Date.now() + VIE_APPAREIL_MS);
    return `${NOM_APPAREIL}=${base}.${signerAppareil(base)}; HttpOnly; SameSite=Strict; Path=/admin/api/connexion; Max-Age=${VIE_APPAREIL_MS / 1000}${cookieSecurise ? '; Secure' : ''}`;
  }

  let diagnosticSources, expirationDiagnostic = 0;
  async function lireDiagnosticSources() {
    const widgets = Object.values(stockage.lire().widgets);
    const catalogue = new Set(widgets.filter((w) => w.type === 'prive-catalogue').map((w) => w.config.service));
    // File Browser et Beszel sont absorbés par le portail et leurs conteneurs retirés du serveur (vérifié le 26/11/2026) :
    // on ne les sonde plus, sauf si un widget de la disposition les utilise encore.
    const absorbes = new Set(['filebrowser', 'beszel'].filter((id) => !catalogue.has(id) && !widgets.some((w) => w.config?.service === id)));
    const services = new Set([...SERVICES_PRIVES, ...catalogue].filter((id) => !absorbes.has(id)).slice(0, 48));
    // Chaque lecture est accompagnée du cache qui l'a servie : le diagnostic attend le renouvellement
    // déjà lancé et signale un échec, même quand la dernière valeur a été servie immédiatement.
    const lectures = [
      ['docker', () => privees.lire('conteneurs'), () => privees.dernierEtat?.('conteneurs')],
      ...['nexus', 'synology', 'freebox'].map((id) => ['serveur-' + id, () => privees.lire('serveur', id),
        () => privees.dernierEtat?.('serveur', id)]),
      ...['netgear', 'hp'].map((id) => ['appareil-' + id, () => privees.lire('appareil', id),
        () => privees.dernierEtat?.('appareil', id)]),
      ...['lumieres', 'reseau', 'sorties'].map((id) => [id, () => privees.lire(id), () => privees.dernierEtat?.(id)]),
      ['cameras', async () => {
        const noms = cameras?.noms() ?? [];
        if (!noms.length) return { etat: 'inconnu' };
        // Une seule lecture d’aperçu à la fois, sans ouvrir de flux ni renvoyer d’image.
        for (const nom of noms) if (!(await cameras.lire(nom))) return null;
        return { etat: 'ok' };
      }],
      ...[...services].map((id) => ['service-' + id, async () => {
        const donnees = await boutique?.lire(id, { legacy: !catalogue.has(id) });
        return donnees ?? privees.lire('service', id);
      }, () => boutique?.etatCache?.(id) ?? privees.dernierEtat?.('service', id)]),
    ];
    const etats = [];
    // Les lecteurs existants bornent leurs requêtes. Six lectures à la fois, partagées entre les sessions.
    for (let i = 0; i < lectures.length; i += 6) {
      etats.push(...await Promise.all(lectures.slice(i, i + 6).map(async ([id, lire, cache]) => {
        let etat = 'indisponible';
        try {
          const d = await lire();
          if (cache) {
            const entree = cache();
            await entree?.attendre?.();
            if (entree?.echec?.()) throw new Error('Dernière collecte en échec');
          }
          if (d?.demo === true) etat = 'demo';
          else if (d?.etat === 'hors-ligne') etat = 'hors-ligne';
          else if (d?.etat === 'inconnu' || d?.etat === 'retire') etat = 'inconnu';
          else if (d) etat = 'ok';
        } catch { /* Les réponses et erreurs des sources restent côté serveur. */ }
        return [id, etat];
      })));
    }
    return Object.fromEntries(etats);
  }
  const pageAncienLien = Buffer.from(iconesLivrees.reecrire(readFileSync(join(RACINE, 'web', 'public', 'ancien-lien.html'), 'utf8'), '.html', 'ancien-lien.html'));
  const hoteNonce = (env.CLOUDFLARE_JSD_HOST || '').trim().toLowerCase();
  const servirWeb = creerStatique(join(RACINE, 'web', 'public'), { version: versionWeb, hoteNonce, compression: true, transformer: iconesLivrees.reecrire });
  const servirAdminWeb = creerStatique(join(RACINE, 'web', 'admin'), { version: versionWeb, cache: 'no-store', hoteNonce, transformer: iconesLivrees.reecrire });
  // Fonds d'écran ajoutés par le propriétaire : dossier `fonds/` des données (créé par l'administration, lu aussi par le rôle public).
  const dossierFonds = chemins.fonds;
  if (role !== 'public') mkdirSync(dossierFonds, { recursive: true, mode: 0o700 });
  const servirFonds = (req, res, rel) => { let s; try { s = creerStatique(role === 'public' ? cheminsDonnees(dossierDonnees).fonds : dossierFonds, { cache: 'public, max-age=86400' }); } catch { return repondreErreur(res, 404); } return s(req, res, rel); };
  const servirAssets = creerStatique(join(RACINE, 'assets'), { cache: 'public, max-age=86400' });

  // ---------- API publique (lecture seule) ----------
  // Liens de partage : lecture seule (GET / HEAD), identifiant de 128 bits, mot de passe en en-tête, accès ensuite par cookie signé HttpOnly.
  async function servirPartage(req, res, id, action) {
    if (!partages || !fichiers) return repondreErreur(res, 404);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return repondreErreur(res, 405); }
    const parametres = new URL(req.url, 'http://x').searchParams;
    const p = await partages.trouver(id);
    if (!p) return repondreErreur(res, 404);                          // inconnu, expiré ou épuisé : même réponse
    const ip = cleAdresse(ipClient(req, { proxyFiable, autorises }));     // IPv6 regroupée par /64 (clé des compteurs)
    const nomCookie = 'partage_' + id;
    const cookie = Object.fromEntries(String(req.headers.cookie ?? '').split(';').map((x) => x.trim().split(/=(.*)/s).slice(0, 2)).filter(([k]) => k));
    const acces = await partages.jetonValide(id, p, cookie[nomCookie]);
    const sansCache = { 'Cache-Control': 'no-store' };
    // « limite » (oui/non seulement) : la page n'affiche pas l'aperçu d'image d'un lien limité, qui consommerait un téléchargement.
    if (action === 'info') return repondreJson(res, 200, { protege: Boolean(p.hash), acces, expire: p.expire, ...(acces ? { nom: p.nom, type: p.type, limite: p.limite != null } : {}) }, sansCache);
    if (action === 'acces') {
      if (!p.hash) return repondreJson(res, 200, { ok: true }, sansCache);
      const cleLien = ip + '|' + id;
      if (!limiteurPartageLien.verifier(cleLien).ok || !limiteurPartageIp.verifier(ip).ok || !limiteurPartageTotal.verifier(id).ok) return repondreErreur(res, 429);
      // L'essai est réservé AVANT le calcul, sans attente entre les deux (comme pour la connexion) : auparavant le compteur
      // n'augmentait qu'après scrypt, et 300 essais simultanés passaient tous la limite de 8. Une réussite rend l'essai du lien.
      limiteurPartageLien.echec(cleLien); limiteurPartageIp.echec(ip); limiteurPartageTotal.echec(id);
      let mdp = '';
      try { mdp = decodeURIComponent(String(req.headers['x-partage-mot-de-passe'] ?? '')); } catch { /* mot de passe mal encodé : refusé plus bas */ }
      const bon = await surCalculPartage(res, () => partages.verifierMotDePasse(p, mdp));
      if (bon === undefined || res.writableEnded) return;                // plafond de calculs atteint : déjà refusé (429)
      if (!bon) {
        journal('[partages] mot de passe refusé');
        await new Promise((r) => setTimeout(r, 400));
        return repondreErreur(res, 401);
      }
      limiteurPartageLien.reussite(cleLien);
      const jeton = await partages.emettreJeton(id, p);
      return repondreJson(res, 200, { ok: true }, { ...sansCache, 'Set-Cookie': `${nomCookie}=${jeton}; Path=/api/partage/${id}/; HttpOnly; SameSite=Strict; Max-Age=3600${cookieSecurise ? '; Secure' : ''}` });
    }
    if (!acces) return repondreErreur(res, 401);
    const rel = parametres.get('chemin') ?? '';
    const finir = (flux) => { res.on('close', () => flux.destroy()); flux.on('error', () => res.destroy()); flux.pipe(res); };
    try {
      if (action === 'liste') {
        if (p.type !== 'dossier') return repondreErreur(res, 400);
        const l = await fichiers.listerSous(p.chemin, rel);
        return repondreJson(res, 200, { chemin: l.chemin, elements: l.elements, tronque: l.tronque }, sansCache);
      }
      if (action === 'fichier') {
        const telecharger = parametres.get('telecharger') === '1';
        // Un téléchargement est réservé AVANT l'ouverture (atomique, donc la limite tient même avec des requêtes simultanées).
        // Tout GET compte, avec ou sans « telecharger=1 » et quelle que soit la plage : sans ce paramètre, ou avec
        // « Range: bytes=1- », le fichier partait en entier sans être compté. Seul HEAD (aucun contenu) reste gratuit.
        // Revers : l'aperçu d'image de la page de partage et la reprise d'un transfert coupé comptent aussi (voir docs/DECISIONS.md).
        const comptable = req.method === 'GET';
        if (comptable && !(await partages.reserver(id))) return repondreErreur(res, 404);
        let f;
        try { f = p.type === 'fichier' ? await fichiers.lire(p.chemin, { telecharger, plage: req.headers.range }) : await fichiers.lireSous(p.chemin, rel, { telecharger, plage: req.headers.range }); }
        catch (e) { if (comptable) await partages.rendre(id); throw e; }
        const entetes = { ...f.entetes, ...sansCache, 'Content-Length': f.fin - f.debut + 1 || 0 };
        if (f.partiel) entetes['Content-Range'] = `bytes ${f.debut}-${f.fin}/${f.taille}`;
        res.writeHead(f.partiel ? 206 : 200, entetes);
        if (!f.flux || req.method === 'HEAD') { f.flux?.destroy(); return res.end(); }      // HEAD : on referme tout de suite le fichier ouvert
        return finir(f.flux);
      }
      if (action === 'zip') {
        if (p.type !== 'dossier') return repondreErreur(res, 400);
        const compte = req.method === 'GET';
        if (compte && !(await partages.reserver(id))) return repondreErreur(res, 404);
        let a;
        try { a = await fichiers.archiveSous(p.chemin, rel); } catch (e) { if (compte) await partages.rendre(id); throw e; }
        const nom = a.nom.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${nom}.zip"; filename*=UTF-8''${encodeURIComponent(a.nom)}.zip`, ...sansCache });
        if (req.method === 'HEAD') { a.flux.destroy(); return res.end(); }
        return finir(a.flux);
      }
    } catch (e) {
      if (res.headersSent) return res.destroy();
      const statut = [400, 404, 413, 416].includes(e?.statut) ? e.statut : 503;
      return repondreErreur(res, statut, statut === 503 ? 'Service indisponible.' : e.message);
    }
    return repondreErreur(res, 404);
  }

  const dernieresPannesWidgets = new Map();
  function signalerPanneWidget(message) {
    // Les appelants fournissent des libellés fixes ou des noms de route validés.
    const maintenant = Date.now();
    if (maintenant < (dernieresPannesWidgets.get(message) ?? 0)) return;
    dernieresPannesWidgets.set(message, maintenant + CADENCES.meteo);
    journal(message);
  }

  function dispositionPublique(disposition) {
    const modulesActifs = applicationsPubliques();
    return { ...projectionPublique(disposition, new Set(modulesActifs)), modulesActifs };
  }

  // Registre des fournisseurs de la recherche universelle, par ID de module : seules les données déjà servies par la route
  // publique de l’app sont lues. Ajouter ici le fournisseur d’un module qui déclare `recherche` dans son manifeste.
  const fournisseursRecherche = {
    actualites: (type) => ({ module: 'actualites', type, async chercher(requete) {
      const publication = await import('./actualites/publication.js');
      const service = await ouvrirActualites();
      const recherche = publication.recherchePublication(new URLSearchParams({ recherche: requete }));
      const donnees = service ? await service.moteur.publication.lister(true, recherche)
        : publication.chercherPublication(publication.applicationDemo, recherche);
      return donnees.articles.map((a) => ({ titre: a.titre, detail: a.source, lien: a.lien }));
    } }),
  };
  const rechercheSignalee = new Set();

  async function apiPublique(req, res, chemin, parametres) {
    const lien = /^\/api\/partage\/([A-Za-z0-9_-]{22})\/(info|acces|liste|fichier|zip)$/.exec(chemin);
    if (lien) return servirPartage(req, res, lien[1], lien[2]);
    if (chemin === '/health') {
      const entetes = { 'Cache-Control': 'no-store' };
      if (req.method === 'GET' && req.headers['x-iportail-diagnostic'] === '1' && connexionDirecteLocale(req)) {
        entetes['X-Iportail-Role'] = roleDemande;
      }
      return repondreJson(res, 200, { ok: true }, entetes);
    }
    if (chemin === '/api/modules') return repondreJson(res, 200, { modules: applicationsPubliques() }, { 'Cache-Control': 'no-store' });
    // Recherche universelle (#743) : contenus publics des apps qui déclarent `recherche` dans leur manifeste, sans session.
    if (chemin === '/api/recherche') {
      const requete = requeteValide(parametres.get('q'));
      if (!requete) return repondreErreur(res, 400);
      const fournisseurs = fournisseursDeclares(modules, fournisseursRecherche, journal, rechercheSignalee);
      return repondreJson(res, 200, await creerRechercheContenus({ fournisseurs })(requete), { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/api/disposition') {
      return repondreJson(res, 200, dispositionPublique(stockage.lire()), { 'Cache-Control': 'no-store' });
    }
    const routeVitrine = /^\/api\/vitrine\/([a-f0-9]{24})$/.exec(chemin);
    if (routeVitrine) {
      if (req.method !== 'GET' || role === 'public' || parametres.size) return repondreErreur(res, 404);
      const identifiant = routeVitrine[1];
      const placement = trouverWidgetVitrine(stockage.lire(), identifiant);
      if (!placement) return repondreErreur(res, 404);
      const cache = cacheVitrine.lire(identifiant);
      if (cache) return repondreJson(res, 200, cache, { 'Cache-Control': 'no-store' });
      try {
        const donnees = await cacheVitrine.partager(identifiant, () => lireDonneesVitrine(placement.widget));
        if (!donnees) return repondreErreur(res, 503);
        // La disposition peut changer pendant la lecture de la source : vérifier à nouveau
        // que ce même widget est toujours explicitement posé sur une page publique.
        const placementActuel = trouverWidgetVitrine(stockage.lire(), identifiant);
        if (!placementActuel || placementActuel.id !== placement.id) return repondreErreur(res, 404);
        const copie = presenterVitrine(placementActuel.widget, donnees);
        if (copie === null) return repondreErreur(res, 503);
        cacheVitrine.ecrire(identifiant, copie);
        return repondreJson(res, 200, copie, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/api/mentions-legales') {
      return repondreJson(res, 200, { ...lireMentions(), credits: donneesDefaut.creditsReglages, licencePolices,
      }, { 'Cache-Control': 'private, no-store' });
    }
    if (chemin === '/api/meteo') {
      const [v, alertes] = await Promise.all([meteo.lire(), vigilance?.()]);
      if (!v && !alertes?.length) return repondreErreur(res, 503);
      const resultat = vigilance ? { ...(v ?? { ville: 'Paris', temperature: null }),
        vigilance: alertes, vigilanceLieu: vigilance.lieu, vigilanceDepartement: vigilance.departement } : v;
      // Le cache de la source conserve la mesure. L’âge HTTP est recalculé à chaque réponse.
      return repondreJson(res, 200, resultat, { 'Cache-Control': 'private, no-store' });
    }
    if (chemin === '/api/actualites') {
      try {
        const service = await actualites;
        if (!service && modules.has('actualites') && role !== 'public') return repondreErreur(res, 503);
        const vueApp = parametres.get('vue') === 'app';
        const publication = vueApp && modules.has('actualites') && parametres.has('recherche')
          ? await import('./actualites/publication.js') : null;
        const recherche = publication?.recherchePublication(parametres);
        let donnees = service ? await service.moteur.publication.lister(vueApp, recherche)
          : modules.has('actualites') ? (await import('./actualites/publication.js'))[vueApp ? 'applicationDemo' : 'actualitesDemo']
            : vueApp ? { demo: true, categories: [], sources: [], articles: [] } : { demo: true, elements: [] };
        if (!service && recherche) donnees = publication.chercherPublication(donnees, recherche);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch (e) { return repondreErreur(res, e?.statut === 400 ? 400 : 503); }
    }
    const articleActualites = /^\/api\/actualites\/article\/([a-f0-9]{24})$/.exec(chemin);
    if (articleActualites) {
      try {
        const service = await actualites;
        if (!service && modules.has('actualites') && role !== 'public') return repondreErreur(res, 503);
        const id = articleActualites[1];
        const article = service ? await service.moteur.publication.lire(id)
          : modules.has('actualites') ? (await import('./actualites/publication.js')).articleDemo(id) : null;
        return article ? repondreJson(res, 200, article, { 'Cache-Control': 'no-store' }) : repondreErreur(res, 404);
      } catch (e) { return repondreErreur(res, e.statut === 404 ? 404 : 503); }
    }
    const imageActualites = /^\/api\/actualites\/image\/([a-f0-9]{24})$/.exec(chemin);
    if (imageActualites) {
      const service = await actualites;
      return service ? service.servirImage(req, res, service.moteur.publication.image(imageActualites[1]))
        : repondreErreur(res, 404);
    }
    let m = /^\/api\/medias\/([a-z]+)$/.exec(chemin);
    if (m) {
      if (!SORTES.has(m[1])) return repondreErreur(res, 404);
      try { return repondreJson(res, 200, await medias.lister(m[1]), { 'Cache-Control': 'private, max-age=30' }); }
      catch { signalerPanneWidget('[medias] ' + m[1] + ' : indisponible'); return repondreErreur(res, 503); }
    }
    m = /^\/api\/widget\/([a-z]+)(?:\/([a-z0-9-]+))?$/.exec(chemin);
    if (m) {
      return servirSourceWidget(res, m, sources, 'private, max-age=15');
    }
    m = /^\/api\/image\/([a-f0-9]{24})$/.exec(chemin);
    if (m) {
      try {
        const img = (await medias.image(m[1])) || (await sources.image(m[1]));
        if (!img) return repondreErreur(res, 404);
        enTetesSecurite(res, { cache: 'private, max-age=300' });
        res.writeHead(200, { 'Content-Type': img.type, 'Content-Length': img.octets.length });
        return res.end(req.method === 'HEAD' ? undefined : img.octets);
      } catch { signalerPanneWidget('[medias] image : indisponible'); return repondreErreur(res, 404); }
    }
    return null;
  }

  async function lireWidgetJournalise(source, lire) {
    const debut = performance.now();
    try {
      const valeur = await lire();
      tracerWidget(source, performance.now() - debut, { demo: valeur?.demo, releve: entetesReleve() });
      return valeur;
    } catch (erreur) {
      tracerWidget(source, performance.now() - debut, { erreur, releve: entetesReleve() });
      throw erreur;
    }
  }

  function signalerPreparationWidget(res, erreur, delai = '5') {
    if (!erreur?.preparation) return false;
    repondreJson(res, 503, { erreur: 'Indisponible' },
      { 'Cache-Control': 'no-store', 'Retry-After': delai, 'X-Source-Preparation': '1' });
    return true;
  }

  async function servirSourceWidget(res, route, lecteur, cache) {
    const [, nom, arg] = route;
    // La source du classement valide la borne régionale avec le même instant que la collecte.
    const moisOk = nom === 'classement' && /^(?:[1-9]|1[0-2])$/.test(arg || '');
    const ok = nom === 'disques' ? DISQUES.has(arg) : WIDGETS_SOURCES.has(nom) && (arg === undefined || moisOk);
    if (!ok) return repondreErreur(res, 404);
    try { return repondreJson(res, 200, await lireWidgetJournalise(nom, () => lecteur.lire(nom, arg)), { 'Cache-Control': cache }); }
    catch (e) {
      if (e.statut === 404) return repondreErreur(res, 404);
      // Premier chargement encore en cours (#529) : le navigateur revient dans 15 s au lieu d'attendre son long cycle.
      if (signalerPreparationWidget(res, e, '15')) return;
      return repondreErreur(res, 503);
    }
  }

  // ---------- Administration ----------
  const memeOrigine = (req) => {
    const o = req.headers.origin;
    if (!o) return true;                                   // requête non navigateur ou même origine sans en-tête
    try { const u = new URL(o); return u.host === req.headers.host && u.protocol === (cookieSecurise ? 'https:' : u.protocol); } catch { return false; }
  };
  const origineAdmin = (req) => (cookieSecurise || req.socket.encrypted ? 'https://' : 'http://') + req.headers.host;
  const refuserSessionVerrouillee = (res) => repondreJson(res, 423, { erreur: 'Session verrouillée' }, { 'Cache-Control': 'no-store' });
  const sessionDeverrouillee = (req) => {
    const session = auth.session(req, { passif: true });
    return Boolean(session && !session.verrouillee);
  };
  // Les réponses encore ouvertes appartiennent à leur session (par identifiant public). Un verrou ou une révocation
  // les ferme même si le relais amont est silencieux, sans affecter les autres sessions.
  const reponsesPrivees = new Map();
  const suivreReponsePrivee = (req, res, { id }) => {
    // Une réponse en attente peut ne pas avoir encore reçu sa socket.
    const transport = req.socket;
    if (typeof transport?.once !== 'function' || typeof res.once !== 'function') return;
    const reponses = reponsesPrivees.get(id) ?? new Map();
    reponsesPrivees.set(id, reponses);
    reponses.set(res, transport);
    surFermetureReponse(res, () => {
      if (reponses.delete(res) && !reponses.size) reponsesPrivees.delete(id);
    });
  };
  const transportsSession = (id) => new Set(reponsesPrivees.get(id)?.values());
  // Coupe les réponses privées d'une session révoquée. Un transport partagé avec la requête en cours
  // n'est fermé qu'une fois sa réponse envoyée.
  const couperSession = (id, req, res) => {
    for (const transport of transportsSession(id)) {
      if (transport === req.socket) res.once('finish', () => transport.destroy());
      else transport.destroy();
    }
  };

  // Mesure logique des fichiers du dossier de données, sans ouvrir leur contenu.
  async function espaceDonnees() {
    const volume = await statfs(dossierDonnees);
    const disponible = volume.bsize * volume.bavail;
    const dossiers = [dossierDonnees];
    const limite = AbortSignal.timeout(2000);
    let utilise = 0, compte = 0;
    try {
      while (dossiers.length) {
        limite.throwIfAborted();
        const parent = dossiers.pop();
        for await (const entree of await opendir(parent)) {
          limite.throwIfAborted();
          if (++compte > 10000) return { utilise: null, disponible };
          const chemin = join(parent, entree.name);
          if (entree.isDirectory()) dossiers.push(chemin);
          else if (entree.isFile()) {
            const fichier = await lstat(chemin);
            if (fichier.isFile()) utilise += fichier.size;
          }
        }
      }
    } catch { return { utilise: null, disponible }; }
    return { utilise, disponible };
  }

  async function apiAdmin(req, res, chemin, parametres) {
    const ipComplete = ipClient(req, { proxyFiable, autorises });        // pour le journal et les alertes
    const ip = cleAdresse(ipComplete);                                    // pour les compteurs : IPv6 regroupée par /64
    const ecriture = req.method !== 'GET' && req.method !== 'HEAD';
    const soumissionInstallation = req.method === 'POST'
      && ['/admin/api/installer', '/admin/api/installer/confirmer'].includes(chemin);
    if (soumissionInstallation && cookieSecurise) {
      if (!installationSurHttps(req)) return repondreJson(res, 403, {
        erreur: 'HTTPS requis. Ouvrez /admin/ à l’adresse HTTPS de votre installation.',
      }, { 'Cache-Control': 'no-store' });
      if (req.headers.origin !== origineAdmin(req)) return repondreErreur(res, 403);
    }
    const apiPrivee = chemin.startsWith('/admin/api/prive/');
    const changementVerrou = /^\/admin\/api\/prive\/securite\/(verrouiller|deverrouiller)$/.exec(chemin)?.[1];
    const sessionReelle = auth.session(req, {
      passif: Boolean(changementVerrou) || (req.method === 'GET' && (apiPrivee || chemin === '/admin/api/etat')),
    });
    if (changementVerrou) {
      if (req.method !== 'POST') {
        if (sessionReelle?.verrouillee) return refuserSessionVerrouillee(res);
        res.setHeader('Allow', 'POST');
        return repondreErreur(res, 405);
      }
      if (!sessionReelle) return repondreErreur(res, 401);
      if (req.headers.origin !== origineAdmin(req) || !egalSansFuite(req.headers['x-csrf'] || '', sessionReelle.csrf))
        return repondreErreur(res, 403);
      const verrouillee = changementVerrou === 'verrouiller';
      const transports = verrouillee ? transportsSession(sessionReelle.id) : null;
      if (transports?.has(req.socket)) {
        // Le même transport ne peut pas couper la réponse privée antérieure
        // et confirmer le verrou. Le client peut recommencer sur une connexion neuve.
        req.socket.destroy();
        return;
      }
      const statut = auth.modifierVerrouSession(sessionReelle.jeton, verrouillee);
      if (statut !== 200) return repondreErreur(res, statut);
      for (const transport of transports ?? []) transport.destroy();
      return repondreJson(res, 200, { verrouillee }, { 'Cache-Control': 'no-store' });
    }
    // Le journal des connexions ne se modifie jamais par l’API : la tentative est refusée et consignée, session ou non,
    // avant même les contrôles d’origine. Le budget horaire du journal borne les rafales.
    if (ecriture && /^\/admin\/api\/prive\/journal-connexions(?:\/|$)/.test(chemin)) {
      if (!connexions) return repondreErreur(res, 404);
      noterConnexion('effacement', req, Boolean(sessionReelle));
      journal('[admin] tentative de modification du journal des connexions refusée');
      if (sessionReelle?.verrouillee) return refuserSessionVerrouillee(res);
      return repondreJson(res, 403, { erreur: 'Le journal des connexions ne peut pas être modifié.' }, { 'Cache-Control': 'no-store' });
    }
    const exceptionVerrou = (req.method === 'GET' && (chemin === '/admin/api/etat' || chemin === '/admin/api/prive/notifications/non-lues'))
      || (req.method === 'POST' && chemin === '/admin/api/deconnexion');
    if (!exceptionVerrou && sessionReelle?.verrouillee) return refuserSessionVerrouillee(res);
    const actualitesSensible = /^\/admin\/api\/prive\/actualites\/(?:vues|import-opml)(?:\/|$)/.test(chemin);
    const actionCoffre = /^\/admin\/api\/prive\/coffre\/(exporter|apercu|importer)$/.exec(chemin)?.[1];
    const routeHomekit = /^\/admin\/api\/prive\/maison\/homekit(?:\/([a-z][a-z0-9_]{0,23})(?:\/(appairer|revoquer))?)?$/.exec(chemin);
    const routeDecouverte = /^\/admin\/api\/prive\/decouverte-conteneurs(?:\/(accepter|refuser|reinitialiser))?$/.exec(chemin);
    const routeMaintenance = idMaintenance(chemin);
    const appairage = /^\/admin\/api\/prive\/(?:(?:freebox|xbox)\/autoriser|hue\/appairer)$/.test(chemin);
    if (ecriture && (actualitesSensible || actionCoffre || routeHomekit || appairage || routeMaintenance || routeDecouverte ? req.headers.origin !== origineAdmin(req) : !memeOrigine(req))) return repondreErreur(res, 403);
    if (sansAuth && !connexionLocale(req)) return repondreErreur(res, 403);
    const ouvert = accesLocalSansMotDePasse(req, ecriture);
    const lireAppleTv = chemin === '/admin/api/prive/service/appletv';
    const telecommande = chemin === '/admin/api/prive/telecommande';
    const suggestionsDocker = chemin === '/admin/api/prive/suggestions-docker';
    const sessionObligatoire = suggestionsDocker || routeDecouverte || actualitesSensible || ['/admin/api/prive/journal-connexions', '/admin/api/prive/appareils-detectes', '/admin/api/prive/supervision/capteurs'].includes(chemin) || telecommande || lireAppleTv || /^\/admin\/api\/prive\/(?:camera|maison\/homekit|reseau|catalogue-apps|(?:freebox|xbox)\/autoriser|hue\/appairer|freebox\/(?:details|droits|wifi)|maison\/activite|echeances|services-supervises|securite|notifications\/(?:centre|discord|non-lues))(?:\/|$)/.test(chemin)
      || (/^\/admin\/api\/prive\/actualites(?:\/|$)/.test(chemin) && !essaiLocal(req));
    const s = sessionReelle || (ouvert && !sessionObligatoire ? { jeton: 'essai', csrf: 'essai' } : null);
    if (!exceptionVerrou && sessionReelle) suivreReponsePrivee(req, res, sessionReelle);
    if (chemin === '/admin/api/reprendre-local' && req.method === 'POST') {
      if (!req.headers.origin || !modeLocalPermis(req, true) || !choixVisiteurLocal(req)) return repondreErreur(res, 403);
      return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store', 'Set-Cookie': cookieEfface('nexus_visiteur_local', { secure: cookieSecurise }) });
    }

    if (chemin === '/admin/api/etat' && req.method === 'GET') {
      return repondreJson(res, 200, {
        configure: modeLocalPermis(req) || auth.configure(), ...(choixVisiteurLocal(req) && modeLocalPermis(req) ? { repriseLocale: true } : {}), connecte: Boolean(s), csrf: s?.csrf ?? null,
        exige2fa: !ouvert && auth.exiger2fa, utilisateur: !ouvert && auth.utilisateurRequis(),
        sansAuth: ouvert, modifiable: !sansAuth && essaiLocal(req) && auth.configure(), verrouillee: sessionReelle?.verrouillee ?? false,
        ...(sessionReelle ? { nomAdministrateur: auth.nomUtilisateur() } : {}),
      }, { 'Cache-Control': 'no-store' });
    }

    if (chemin === '/admin/api/prive/modules' && req.method === 'GET') {
      if (!s) return repondreErreur(res, 401);
      return repondreJson(res, 200, { modules: modulesAccessibles(sessionReelle) }, { 'Cache-Control': 'no-store' });
    }
    const widgetPrive = /^\/admin\/api\/prive\/widget\/([a-z]+)(?:\/([a-z0-9-]+))?$/.exec(chemin);
    const imageWidgetPrive = /^\/admin\/api\/prive\/widget-image\/([a-f0-9]{24})$/.exec(chemin);
    if (widgetPrive || imageWidgetPrive) {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (ecriture) return repondreErreur(res, 405);
      if (widgetPrive) return servirSourceWidget(res, widgetPrive, sourcesWidgetsPrives, 'private, no-store');
      try {
        const image = await sourcesWidgetsPrives.image(imageWidgetPrive[1]);
        if (!image) return repondreErreur(res, 404);
        enTetesSecurite(res, { cache: 'private, no-store' });
        res.writeHead(200, { 'Content-Type': image.type, 'Content-Length': image.octets.length });
        return res.end(req.method === 'HEAD' ? undefined : image.octets);
      } catch { return repondreErreur(res, 404); }
    }
    const listeMedia = /^\/admin\/api\/prive\/medias\/(recents|livres)$/.exec(chemin);
    const imageMedia = /^\/admin\/api\/prive\/medias\/image\/([a-f0-9]{24})$/.exec(chemin);
    if (listeMedia || imageMedia) {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (ecriture) return repondreErreur(res, 405);
      try {
        const lecteur = lireMediasPrives();
        if (listeMedia) return repondreJson(res, 200, await lecteur.lister(listeMedia[1]), { 'Cache-Control': 'private, no-store' });
        const image = await lecteur.image(imageMedia[1]);
        if (!image) return repondreErreur(res, 404);
        enTetesSecurite(res, { cache: 'private, no-store' });
        res.writeHead(200, { 'Content-Type': image.type, 'Content-Length': image.octets.length });
        return res.end(req.method === 'HEAD' ? undefined : image.octets);
      } catch {
        signalerPanneWidget(listeMedia ? '[medias] ' + listeMedia[1] + ' : indisponible' : '[medias] image : indisponible');
        return repondreErreur(res, listeMedia ? 503 : 404);
      }
    }
    if (chemin === '/admin/api/installer' && req.method === 'POST') {
      if (production && !req.headers.origin) return repondreErreur(res, 403);
      if (!limiteurConnexion.verifier('i:' + ip).ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 4096);
      if (typeof c?.motDePasse !== 'string' || c.motDePasse !== c.confirmationMotDePasse) {
        return repondreJson(res, 400, { erreur: 'Les mots de passe ne correspondent pas' }, { 'Cache-Control': 'no-store' });
      }
      const r = await surCalcul(res, () => auth.installer(c.code, c.motDePasse, c.utilisateur));
      if (!r || res.writableEnded) return;
      if (!r.ok) { limiteurConnexion.echec('i:' + ip); return repondreJson(res, 400, { erreur: r.erreur }); }
      return repondreJson(res, 200, { ok: true, totp: r.totp });
    }
    if (chemin === '/admin/api/installer/confirmer' && req.method === 'POST') {
      if (production && !req.headers.origin) return repondreErreur(res, 403);
      if (!limiteurConnexion.verifier('i:' + ip).ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 4096);
      const r = await auth.confirmerInstallation(c?.code, c?.codeTotp);
      if (!r.ok) { limiteurConnexion.echec('i:' + ip); return repondreJson(res, 400, { erreur: r.erreur }); }
      return repondreJson(res, 200, { ok: true, secours: r.secours });
    }

    if (chemin === '/admin/api/connexion' && req.method === 'POST') {
      const methode = auth.exiger2fa ? 'double' : 'mot-de-passe';
      // Appareil de confiance : son propre compteur, hors plafond global et hors verrou du compte (voir cleAppareils).
      const appareil = appareilConfiance(req);
      // Repère de l’appareil : un essai refusé ne reçoit jamais de cookie ; le repère n’est posé qu’à la réussite.
      // Les essais d’un appareil déjà repéré (fautes de frappe comprises) ne lui sont pas présentés comme venus d’ailleurs.
      const repereConnu = lireRepere(req), repere = repereConnu || randomBytes(32).toString('hex');
      const cle = appareil ? 'a:' + appareil : 'c:' + ip;
      const c = await lireJson(req, 4096);
      // Code de secours (format reconnu) : il échappe au verrou du compte et au plafond global, pas à celui de son adresse.
      const secours = !appareil && typeof c?.code2fa === 'string' && /^[A-Za-z0-9-]{11}$/.test(c.code2fa.trim());
      const nomAdmin = auth.nomUtilisateur?.() ?? '';
      const visant = !appareil && !secours && (!auth.utilisateurRequis?.() ||
        (typeof c?.utilisateur === 'string' && nomAdmin && c.utilisateur.trim().toLowerCase() === nomAdmin.toLowerCase()));
      const libre = { ok: true };
      const verrous = [
        verrouConnexion.verifier(cle),
        appareil || secours ? libre : limiteurGlobal.verifier('g'),
        visant ? verrouCompte.verifier('compte') : libre,
      ];
      const bloque = verrous.find((v) => !v.ok);
      if (bloque) {
        noterConnexion('blocage', req, false, '', methode, repereConnu); alerter('blocage', req, methode); compterEchec();
        const minutes = Math.max(1, Math.ceil(bloque.reessayerMs / 60_000));
        const erreur = `Trop de tentatives. Réessayez dans ${minutes} min.` + (verrous[2] === bloque
          ? ' Un appareil de confiance ou un code de secours reste accepté.' : '');
        return repondreJson(res, 429, { erreur }, { 'Retry-After': Math.ceil(bloque.reessayerMs / 1000) });
      }
      // On réserve la tentative de la source AVANT le calcul coûteux (sinon un afflux simultané passerait la limite) ;
      // une réussite la rend. Le compte et les codes de secours ne comptent que les échecs constatés.
      const verrouillage = verrouConnexion.echec(cle); if (!appareil && !secours) limiteurGlobal.echec('g');
      const ok = await surCalcul(res, () => auth.verifier(c?.motDePasse, c?.code2fa, c?.utilisateur));
      if (ok === undefined || res.writableEnded) {
        if (res.statusCode === 429) {
          noterConnexion('blocage', req, false, '', methode, repereConnu);
          compterEchec();
        }
        return;
      }
      if (ok) {
        verrouConnexion.reussite(cle);
        const nouvelle = auth.creerSession(decrireConnexion(req, { proxyFiable, autorises }));
        noterConnexion('connexion', req, true, '', methode, repere);
        alerter('ok', req, methode);     // alerte de routine, selon Réglages > Notifications (inchangé)
        // Appareil ou navigateur inconnu depuis 30 jours : alerte immédiate détaillée, active par défaut (thème Sécurité).
        // Une panne du journal ne bloque jamais une connexion : appareil inconnu par prudence, l’alerte part quand même.
        let nouvelAppareil = true;
        try { nouvelAppareil = connexions ? connexions.memoriserAppareil(connexions.empreinteAppareil(repere)) : false; }
        catch { /* base verrouillée, disque plein ou illisible */ }
        if (nouvelAppareil) {
          try { supervision?.alerterSecurite('connexion-nouvel-appareil', detailConnexion(decrireConnexion(req, { proxyFiable, autorises }), methode)); }
          catch { /* l’alerte est une aide : elle ne bloque pas la connexion */ }
        }
        journal('[admin] connexion réussie');
        return repondreJson(res, 200, { ok: true, csrf: nouvelle.csrf }, { 'Set-Cookie': [
          cookieSession(auth.nomCookie, nouvelle.jeton, { maxAgeS: nouvelle.maxAgeS, secure: cookieSecurise }),
          cookieAppareil(appareil ?? undefined),                          // posé ou prolongé à chaque connexion réussie
          ...(repereConnu ? [] : [cookieRepere(repere)]),
        ] });
      }
      noterConnexion('refus', req, false, '', methode, repereConnu); alerter('refus', req, methode); compterEchec(); journal('[admin] connexion refusée');
      // Un verrou qui démarre (adresse ou compte) est une tentative limitée : journal inaltérable et alerte de sécurité.
      const verrouCompteDemarre = visant && verrouCompte.echec('compte').verrouille;
      if (verrouillage.verrouille || verrouCompteDemarre) {
        noterConnexion('blocage', req, false, verrouCompteDemarre ? 'Compte' : '', methode, repereConnu); alerter('blocage', req, methode);
        journal(verrouCompteDemarre ? '[admin] compte protégé temporairement après des échecs répartis' : '[admin] adresse limitée après des échecs');
      }
      await new Promise((r) => setTimeout(r, 400));        // ralentit les essais en rafale
      return repondreJson(res, 401, { erreur: 'Identifiants incorrects.' });          // même message quel que soit l'élément faux
    }

    if (chemin === '/admin/api/prive/informations' && req.method === 'GET') {
      const cache = { 'Cache-Control': 'no-store' };
      if (!s || (ouvert && !auth.session(req, { passif: true }))) {
        return repondreJson(res, 401, { erreur: 'Connexion requise' }, cache);
      }
      try {
        const d = stockage.lire();
        const [stockageDonnees, docker] = await Promise.all([
          espaceDonnees().catch(() => ({ utilise: null, disponible: null })),
          privees.lire('conteneurs').catch(() => null),
        ]);
        return repondreJson(res, 200, {
          nom: 'Iportail', version: versionExecution, canalVersion,
          versionDeclaree: paquet.version, versionCompatibilite: paquet.version,
          dernierEnregistrement: stockage.dernierEnregistrement(),
          pages: d.pages.length, apps: Object.keys(d.apps).length, widgets: Object.keys(d.widgets).length,
          etatConteneurs: docker?.demo ? 'non_configure' : docker ? 'disponible' : 'indisponible',
          conteneurs: docker && !docker.demo ? docker.elements.length : null,
          stockage: stockageDonnees, credits: donneesDefaut.creditsReglages, licencePolices,
        }, cache);
      } catch { return repondreJson(res, 503, { erreur: 'Indisponible' }, cache); }
    }
    // Tout ce qui suit exige une session ; les écritures exigent en plus le jeton anti-CSRF.
    if (!s) return repondreErreur(res, 401);
    if (ecriture && !egalSansFuite(req.headers['x-csrf'] || '', s.csrf)) return repondreErreur(res, 403);

    // Sessions actives : lecture et révocation réservées à une vraie session, origine exacte pour toute révocation.
    const routeSessions = /^\/admin\/api\/prive\/securite\/sessions(?:\/([^/]*))?$/.exec(chemin);
    if (routeSessions) {
      const cache = { 'Cache-Control': 'private, no-store' };
      if (!sessionReelle) return repondreErreur(res, 401);
      const cible = routeSessions[1];
      const methode = cible === undefined ? 'GET' : cible === 'revoquer-autres' ? 'POST' : /^[A-Za-z0-9_-]{16}$/.test(cible) ? 'DELETE' : null;
      if (!methode) return repondreErreur(res, 404);
      if (req.method !== methode) { res.setHeader('Allow', methode); return repondreErreur(res, 405); }
      if (methode === 'GET') return repondreJson(res, 200, { sessions: auth.listerSessions(sessionReelle.id) }, cache);
      if (req.headers.origin !== origineAdmin(req)) return repondreErreur(res, 403);
      if (cible === 'revoquer-autres') {
        const { fermees, enregistree } = auth.revoquerAutresSessions(sessionReelle.id);
        if (!enregistree) journal('[admin] révocation appliquée mais non enregistrée sur disque');
        for (const id of fermees) couperSession(id, req, res);
        if (fermees.length) noterConnexion('reglage', req, true, `Sessions révoquées : ${fermees.length} autre${fermees.length > 1 ? 's' : ''}`);
        return repondreJson(res, 200, { revoquees: fermees.length }, cache);
      }
      // La session courante se ferme par « Se déconnecter », jamais par révocation.
      if (cible === sessionReelle.id) return repondreJson(res, 400, { erreur: 'Utilisez « Se déconnecter » pour cette session.' }, cache);
      const fermee = auth.revoquerSession(cible);
      if (!fermee) return repondreErreur(res, 404);
      if (!fermee.enregistree) journal('[admin] révocation appliquée mais non enregistrée sur disque');
      couperSession(fermee.id, req, res);
      noterConnexion('reglage', req, true, 'Session révoquée : ' + [fermee.appareil, fermee.navigateur].filter(Boolean).join(', '));
      return repondreJson(res, 200, { revoquees: 1 }, cache);
    }

    // Catalogue des apps : lecture et opérations réservées à une vraie session administrateur (jamais l’accès local sans mot de passe).
    const routeCatalogue = /^\/admin\/api\/prive\/catalogue-apps(?:\/([a-z][a-z0-9-]*)\/(installer|activer|desactiver|desinstaller|supprimer-donnees))?$/.exec(chemin);
    if (routeCatalogue) {
      const cache = { 'Cache-Control': 'no-store' };
      if (!catalogueApps) return repondreErreur(res, 404);
      if (!sessionReelle) return repondreErreur(res, 401);
      const [, idApp, operation] = routeCatalogue;
      if (!idApp) {
        if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
        return repondreJson(res, 200, await catalogueApps.lister(true), cache);
      }
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return repondreErreur(res, 405); }
      if (operation === 'supprimer-donnees') {
        let corps;
        try { corps = await lireJson(req, 256); } catch { return repondreErreur(res, 400); }
        if (corps?.confirmer !== true || Object.keys(corps).length !== 1) return repondreErreur(res, 400);
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
      }
      const resultat = await catalogueApps[operation](idApp);
      if (!resultat.ok) return repondreJson(res, resultat.statut, { ok: false, code: resultat.code, erreur: resultat.erreur,
        ...(resultat.dependances ? { dependances: resultat.dependances } : {}), ...(resultat.dependants ? { dependants: resultat.dependants } : {}) }, cache);
      return repondreJson(res, 200, resultat, cache);
    }

    if (telecommande) {
      const cache = { 'Cache-Control': 'no-store' };
      if (parametres.size) return repondreErreur(res, 400);
      if (req.method === 'GET') {
        const [apple, freebox] = await Promise.all([appleTv.etat(), freeboxPlayer.etat()]);
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        return repondreJson(res, 200, { ...freebox, appareils: [apple, ...freebox.appareils].filter(Boolean) }, cache);
      }
      if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return repondreErreur(res, 405); }
      try {
        const corps = await lireJson(req, 1024);
        if (!corps || Array.isArray(corps)) return repondreErreur(res, 400);
        const { appareil, touche, texte } = corps;
        const saisie = appareil === 'appletv' && touche === 'texte';
        const champs = saisie ? ['appareil', 'touche', 'texte'] : ['appareil', 'touche'];
        if (Object.keys(corps).length !== champs.length || !champs.every((champ) => Object.hasOwn(corps, champ)) ||
            typeof touche !== 'string' || (saisie && !texteAppleTvValide(texte))) return repondreErreur(res, 400);
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        let statut = 400;
        if (appareil === 'appletv' && toucheAppleTvValide(touche)) statut = await appleTv.commander(touche, { telecommande: true, texte });
        if (appareil === 'freebox-player') statut = await freeboxPlayer.commander(touche);
        if (statut === 429) res.setHeader('Retry-After', '1');
        return statut === 200 ? repondreJson(res, 200, { ok: true }, cache) : repondreErreur(res, statut);
      } catch (e) { return repondreErreur(res, [400, 413].includes(e?.statut) ? e.statut : 503); }
    }

    if (lireAppleTv && req.method === 'GET') {
      try {
        const lecture = appleTv.lireAvecMetadonnees();
        if (lecture) {
          const etat = await lecture;
          if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
          return repondreJson(res, 200, presenterAppleTvCompanion(etat), { 'Cache-Control': 'no-store' });
        }
        // Compatibilité : la source privée existante reste disponible si Companion n’est pas configuré.
      } catch (e) {
        // Cause gardée dans le journal du serveur seulement (le widget restait « indisponible » sans aucune trace, 26/11/2026).
        journal('[appletv] lecture impossible : ' + String(e?.message || 'échec').replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '…').slice(0, 160));
        return repondreErreur(res, 503);
      }
    }

    if (chemin === '/admin/api/prive/diagnostic') {
      if (req.method !== 'GET') return repondreErreur(res, 405);
      if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
      if (parametres.size) return repondreErreur(res, 400);
      if (!diagnosticSources || Date.now() >= expirationDiagnostic) {
        expirationDiagnostic = Infinity;
        diagnosticSources = lireDiagnosticSources().finally(() => { expirationDiagnostic = Date.now() + 15_000; });
      }
      const sources = await diagnosticSources;
      if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
      return repondreJson(res, 200, { sources }, { 'Cache-Control': 'no-store' });
    }

    const routeEcheances = /^\/admin\/api\/prive\/echeances(?:\/(verifier))?$/.exec(chemin);
    if (routeEcheances) {
      const action = routeEcheances[1];
      const cache = { 'Cache-Control': 'no-store' };
      try {
        if (!action && req.method === 'GET') return repondreJson(res, 200, echeances.lire(), cache);
        if (action === 'verifier' && req.method === 'POST') return repondreJson(res, 200, await echeances.verifier(), cache);
        return repondreErreur(res, 405);
      } catch (e) { return repondreErreur(res, [400, 413].includes(e.statut) ? e.statut : 503); }
    }

    if (chemin === '/admin/api/prive/reseau') {
      if (!['GET', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, POST'); return repondreErreur(res, 405); }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        const donnees = req.method === 'GET' ? await reseau.lire() : await reseau.modifier(await lireJson(req, 1024));
        // Une lecture peut se terminer après la fermeture de la session.
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch (e) { return repondreErreur(res, [400, 404, 413].includes(e.statut) ? e.statut : 503); }
    }

    const routeDiscord = /^\/admin\/api\/prive\/notifications\/discord(?:\/([a-z0-9-]{1,36})(\/test)?)?$/.exec(chemin);
    if (routeDiscord) {
      const [, id, test] = routeDiscord;
      const cache = { 'Cache-Control': 'no-store' };
      if (parametres.size) return repondreErreur(res, 400);
      const sessionValide = () => sessionDeverrouillee(req);
      try {
        if (!id && req.method === 'GET') {
          const groupes = await salonsDiscord.lire();
          if (!sessionValide()) return repondreErreur(res, 401);
          return repondreJson(res, 200, { groupes }, cache);
        }
        if (id && req.method === 'POST') {
          const statut = test ? await salonsDiscord.tester(id)
            : await salonsDiscord.modifier(id, await lireJson(req, 512), sessionValide);
          return statut === 200 ? repondreJson(res, 200, { ok: true }, cache) : repondreErreur(res, statut);
        }
        res.setHeader('Allow', id ? 'POST' : 'GET');
        return repondreErreur(res, 405);
      } catch (e) { return repondreErreur(res, [400, 413].includes(e.statut) ? e.statut : 503); }
    }

    // Bilan à la demande (matin ou soir) : écriture, donc POST avec session et contrôle anti-falsification comme les autres routes.
    const routeBilan = /^\/admin\/api\/prive\/notifications\/bilan\/(matin|soir)$/.exec(chemin);
    if (routeBilan) {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return repondreErreur(res, 405);
      }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        await lireJson(req, 64);
        const { statut, ...resultat } = await supervision.bilanMaintenant(routeBilan[1]);
        return statut === 200 ? repondreJson(res, 200, resultat, { 'Cache-Control': 'no-store' }) : repondreErreur(res, statut);
      } catch (e) { return repondreErreur(res, e.statut === 400 || e.statut === 413 ? e.statut : 503); }
    }

    // Nombre de non lues, sans aucun contenu : il sert aussi l’écran verrouillé (issue #513).
    if (chemin === '/admin/api/prive/notifications/non-lues') {
      const cache = { 'Cache-Control': 'no-store' };
      if (req.method !== 'GET') return repondreErreur(res, 405);
      try { return repondreJson(res, 200, { nonLues: supervision.compterNonLues() }, cache); }
      catch { return repondreErreur(res, 503); }
    }

    const actionCentre = /^\/admin\/api\/prive\/notifications\/centre(?:\/(lire|effacer))?$/.exec(chemin);
    if (actionCentre) {
      const action = actionCentre[1];
      const cache = { 'Cache-Control': 'no-store' };
      try {
        if (!action && req.method === 'GET') return repondreJson(res, 200, supervision.lireCentre(), cache);
        if (!action || req.method !== 'POST') return repondreErreur(res, 405);
        const corps = await lireJson(req, action === 'effacer' ? 4096 : 512);
        const idValide = (id) => Number.isSafeInteger(id) && id > 0;
        if (action === 'effacer' && corps && Object.hasOwn(corps, 'ids')) {
          const { ids } = corps;
          if (Object.hasOwn(corps, 'id') || !Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(idValide)) {
            return repondreErreur(res, 400);
          }
          supervision.modifierCentre(action, ids);
        } else {
          if (!idValide(corps?.id)) return repondreErreur(res, 400);
          supervision.modifierCentre(action, corps.id);
        }
        return repondreJson(res, 200, { ok: true }, cache);
      } catch (e) { return repondreErreur(res, e.statut === 400 || e.statut === 413 ? e.statut : 503); }
    }

    if (chemin === '/admin/api/deconnexion' && req.method === 'POST') {
      if (s.jeton !== 'essai') noterConnexion('deconnexion', req, true);
      auth.fermer(s.jeton);
      const effacer = cookieEfface(auth.nomCookie, { secure: cookieSecurise });
      const cookies = modeLocalPermis(req, true) ? [effacer, 'nexus_visiteur_local=1; Path=/; HttpOnly; SameSite=Strict'] : effacer;
      return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store', 'Set-Cookie': cookies });
    }
    if (routeMaintenance) return repondreMaintenance(req, res, routeMaintenance, suiviServices);
    const ficheService = /^\/admin\/api\/prive\/services-supervises\/([a-z][a-z0-9-]{0,39})$/.exec(chemin)?.[1];
    if (chemin === '/admin/api/prive/services-supervises' || ficheService) {
      if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return repondreErreur(res, 405);
      }
      const idIncident = parametres.get('incident');
      if (parametres.size && (!ficheService || parametres.size !== 1 || !/^[1-9]\d{0,14}$/.test(idIncident ?? '')))
        return repondreErreur(res, 400);
      try {
        const cache = { 'Cache-Control': 'no-store' };
        if (!ficheService) return repondreJson(res, 200, suiviServices.lire(), cache);
        const fiche = suiviServices.lireFiche(ficheService);
        if (!fiche) return repondreErreur(res, 404);
        const incident = idIncident ? suiviServices.lireIncident(ficheService, Number(idIncident)) : null;
        if (idIncident && !incident) return repondreErreur(res, 404);
        return repondreJson(res, 200, { ...fiche, cartes: cartesDuService(stockage.lire(), ficheService),
          ...(incident && { incident }) }, cache);
      }
      catch { return repondreErreur(res, 503); }
    }
    const mesure = /^\/admin\/api\/prive\/supervision\/([a-z-]+)$/.exec(chemin)?.[1];
    if (mesure && req.method === 'GET') {
      if (!['notifications', 'capteurs', 'conteneurs-cpu'].includes(mesure) && !MESURES_SUPERVISION.includes(mesure)) return repondreErreur(res, 404);
      const fenetre = parametres.get('fenetre') ?? '24h';
      if (['capteurs', 'conteneurs-cpu'].includes(mesure) && [...parametres.keys()].some((cle) => cle !== 'fenetre')) return repondreErreur(res, 400);
      // Processeur par conteneur : seules les 24 dernières heures sont conservées.
      if (mesure === 'conteneurs-cpu' && fenetre !== '24h') return repondreErreur(res, 400);
      if (mesure !== 'notifications' && (!FENETRES_SUPERVISION.includes(fenetre) || parametres.getAll('fenetre').length > 1)) {
        return repondreErreur(res, 400);
      }
      try {
        const donnees = mesure === 'notifications' ? supervision.notifications() : await supervision.lire(mesure, fenetre);
        if (mesure === 'notifications' && privees.reseauConfigure?.()) {
          donnees.sources.push(...decrireSourcesNotifications(new Set([TYPE_NOTIFICATION_RESEAU])));
        }
        if (mesure === 'notifications' && donnees.disponible) {
          const horloge = opts.horlogeSupervision || Date.now;
          Object.assign(donnees, lireActivitesSupervision(chemins.supervision,
            stockage.lire().reglages.supervision, horloge()));
        }
        const nomServeur = mesure === 'notifications' ? null : texteAppareil(env.SERVEUR_NOM);
        return repondreJson(res, 200, nomServeur ? { ...donnees, nomServeur } : donnees, { 'Cache-Control': 'no-store' });
      } catch {
        const demo = essaiLocal(req) && (!ouvert || sansAuth) && !['notifications', 'capteurs', 'conteneurs-cpu'].includes(mesure) ? mesureDemo(mesure, fenetre) : null;
        if (demo) {
          const nomServeur = texteAppareil(env.SERVEUR_NOM);
          return repondreJson(res, 200, nomServeur ? { ...demo, nomServeur } : demo, { 'Cache-Control': 'no-store' });
        }
        return repondreErreur(res, 503);
      }
    }
    // Lecture Plex complète (avec utilisateur et appareil) : session obligatoire ; la route publique, elle, ne les renvoie jamais.
    if (chemin === '/admin/api/prive/lecture' && req.method === 'GET') {
      if (!s) return repondreErreur(res, 401);
      const cache = { 'Cache-Control': 'no-store' };
      try {
        if (!sessionReelle) return repondreJson(res, 200, await sources.lire('lecture'), cache);
        if (typeof sourcesWidgetsPrives?.lireLecturePrivee !== 'function') return repondreErreur(res, 404);
        return repondreJson(res, 200, await sourcesWidgetsPrives.lireLecturePrivee(), cache);
      } catch { return repondreErreur(res, 503); }
    }
    // Les états de lecture et les réglages restent derrière la session et le contrôle CSRF commun.
    const sousRouteActualites = chemin.startsWith('/admin/api/prive/actualites/') && chemin.slice('/admin/api/prive/actualites/'.length);
    if (sousRouteActualites) {
      const service = await ouvrirActualites();
      const cleSession = createHash('sha256').update(s.jeton).digest('hex');
      return service ? service.servir(service.moteur, req, res, sousRouteActualites, parametres, cleSession) : repondreErreur(res, 503);
    }
    if (chemin === '/admin/api/prive/actualites' && req.method === 'GET') {
      try {
        const service = await ouvrirActualites();
        const donnees = service?.moteur.widget() ?? await privees.lire('actualites');
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if ((chemin === '/admin/api/prive/activite-tableaux' || chemin === '/admin/api/prive/journal-activite') && req.method === 'GET') {
      if (!activite) return repondreErreur(res, 503);
      try { return repondreJson(res, 200, chemin.endsWith('tableaux') ? await activite.lireTableaux() : await activite.lireJournal(), { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    // Avatar d'un profil de jeu (PlayStation, Xbox) : identifiant opaque de 24 caractères hexadécimaux, octets et type seulement.
    const routeAvatar = /^\/admin\/api\/prive\/avatar\/([a-f0-9]{24})$/.exec(chemin);
    if (routeAvatar && (req.method === 'GET' || req.method === 'HEAD')) {
      try {
        const img = await privees.imageAvatar(routeAvatar[1]);
        if (!img) return repondreErreur(res, 404);
        res.writeHead(200, { 'Content-Type': img.type, 'Content-Length': img.octets.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(req.method === 'HEAD' ? undefined : img.octets);
      } catch { return repondreErreur(res, 404); }
    }
    // Vue privée : mêmes données que Homepage, uniquement avec une session ouverte, lecture seule.
    const routeActivite = /^\/admin\/api\/prive\/activite(?:\/([a-f0-9]{24}))?$/.exec(chemin);
    if (routeActivite && req.method === 'GET') {
      if (!activite) return repondreErreur(res, 503);
      const periode = parametres.get('periode') ?? 'jour';
      if (!['jour', 'semaine'].includes(periode)) return repondreErreur(res, 400);
      try {
        const donnees = routeActivite[1] ? activite.lireAppareil(routeActivite[1], periode) : activite.lire(periode);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch (e) { return repondreErreur(res, e.statut === 404 ? 404 : 503); }
    }
    if (chemin === '/admin/api/prive/freebox/wifi' || chemin === '/admin/api/prive/freebox/wifi/occupation') {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        const wifi = await privees.lireFreeboxNative?.(chemin.endsWith('/occupation') ? 'wifi-occupation' : 'wifi-app');
        return repondreJson(res, 200, wifi ?? { cartes: [] }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/freebox/details' || chemin === '/admin/api/prive/freebox/droits') {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        const details = await privees.lireFreeboxNative?.('details');
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        const donnees = chemin.endsWith('/droits') ? { droits: details?.droits ?? [] } : details ?? {};
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/freebox/switch') {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      const periode = parametres.get('periode') ?? 'heure';
      const port = parametres.get('port');
      if (!['heure', 'jour', 'semaine', 'mois'].includes(periode) || port !== null && !/^[1-9]\d{0,3}$/.test(port)
          || parametres.size !== Number(parametres.has('periode')) + Number(port !== null)) return repondreErreur(res, 400);
      try {
        const d = await privees.lireFreeboxNative?.('switch-app', { periode, port: port === null ? null : Number(port) });
        return repondreJson(res, 200, d ?? { ports: [] }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    const carteServeur = /^\/admin\/api\/prive\/serveur\/(nexus|synology(?:\/baies)?|freebox)$/.exec(chemin)?.[1];
    const carteEnedis = chemin === '/admin/api/prive/enedis';
    if ((carteServeur || carteEnedis) && req.method === 'GET') {
      try {
        const [donnees, complements] = await Promise.all([
          lireWidgetJournalise(carteServeur ?? 'enedis', () => privees.lire(carteServeur ? 'serveur' : 'enedis', carteServeur)),
          carteServeur === 'freebox' ? privees.lireFreeboxNative?.('resume') : null,
        ]);
        return repondreJson(res, 200, complements ? { ...donnees, complements } : donnees, { 'Cache-Control': 'no-store' });
      } catch (e) {
        if (signalerPreparationWidget(res, e)) return;
        // Électricité : la raison (clés refusées ou consentement Enedis) sert au bouton « Tester la connexion » (26/11/2026).
        if (carteEnedis && ['connexion', 'consentement'].includes(e?.raison)) return repondreJson(res, 503, { erreur: e.raison });
        return repondreErreur(res, 503);
      }
    }
    const appareil = /^\/admin\/api\/prive\/appareil\/(freebox|netgear|hp)$/.exec(chemin);
    if (appareil && req.method === 'GET') {
      try { return repondreJson(res, 200, await privees.lire('appareil', appareil[1]), { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    const autorisationAppareil = /^\/admin\/api\/prive\/(freebox|xbox)\/autoriser$/.exec(chemin)?.[1];
    if (autorisationAppareil && req.method === 'POST') {
      if (!limiteurConnexion.verifier('k:' + ip).ok) return repondreErreur(res, 429);
      try {
        const resultat = await privees.lire('autoriser-' + autorisationAppareil);
        if (resultat.etat === 'refuse') limiteurConnexion.echec('k:' + ip);
        return repondreJson(res, 200, resultat, { 'Cache-Control': 'no-store' });
      } catch (e) {
        // Adresse absente : erreur de configuration, pas un échec à compter contre le visiteur.
        if (e?.statut === 400) return repondreJson(res, 400, { erreur: 'Adresse non configurée.' }, { 'Cache-Control': 'no-store' });
        limiteurConnexion.echec('k:' + ip);
        return repondreJson(res, 502, { erreur: 'Le service ne répond pas.' }, { 'Cache-Control': 'no-store' });
      }
    }
    if (chemin === '/admin/api/prive/hue/appairer' && req.method === 'POST') {
      if (!limiteurConnexion.verifier('k:' + ip).ok) return repondreErreur(res, 429);
      try { return repondreJson(res, 200, await privees.lire('appairer-hue'), { 'Cache-Control': 'no-store' }); }
      catch (e) {
        if (e?.statut === 400) return repondreJson(res, 400, { erreur: 'Adresse du pont non configurée.' }, { 'Cache-Control': 'no-store' });
        limiteurConnexion.echec('k:' + ip);
        return repondreJson(res, 502, { erreur: 'Le pont Hue ne répond pas.' }, { 'Cache-Control': 'no-store' });
      }
    }
    const rtspCamera = /^\/admin\/api\/prive\/camera\/([a-z][a-z0-9_]{0,23})\/rtsp$/.exec(chemin);
    if (rtspCamera && req.method === 'POST') {
      const corps = await lireJson(req, 4096);
      try {
        const statut = await cameras.enregistrer(rtspCamera[1], corps?.rtsp);
        if (statut !== 200) return repondreErreur(res, statut);
        return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    const routeHls = /^\/admin\/api\/prive\/camera(?:\/([a-z][a-z0-9_]{0,23}))?\/hls\/(stream\.m3u8|hls\/(?:playlist\.m3u8|init\.mp4|segment\.m4s))$/.exec(chemin);
    if (routeHls && req.method === 'GET') {
      const spectateur = createHash('sha256').update(s.jeton).digest('hex');
      spectateursCamera.set(res, () => sessionDeverrouillee(req) ? spectateur : null);
      return cameras.hls(routeHls[1] ?? 'chambre', routeHls[2], parametres, res, repondreErreur);
    }
    const routeCamera = /^\/admin\/api\/prive\/camera(?:\/([a-z][a-z0-9_]{0,23}))?(\/flux)?$/.exec(chemin);
    if (routeCamera && req.method === 'GET') {
      const [, nom, flux] = routeCamera;
      if (nom === 'liste' && !flux) return repondreJson(res, 200, { cameras: cameras.noms() }, { 'Cache-Control': 'no-store' });
      const camera = nom === 'flux' || !nom ? 'chambre' : nom;
      if (!cameras.noms().includes(camera)) return repondreErreur(res, 404);
      if (flux || nom === 'flux') return cameras.mp4(camera, res, repondreErreur, () => sessionDeverrouillee(req));
      try {
        const image = await cameras.lire(camera);
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': image.length, 'Cache-Control': 'no-store, private', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', ...entetesReleve() });
        return res.end(image);
      } catch (e) { return repondreErreur(res, e.statut === 404 ? 404 : 503); }
    }
    if (chemin === '/admin/api/prive/lumieres/aidot' && reglagesAiDot && ['GET', 'POST'].includes(req.method)) {
      const cle = 'aidot:' + ip;
      if (!limiteurBoutique.verifier(cle).ok) return repondreErreur(res, 429);
      limiteurBoutique.echec(cle);
      try {
        const entree = req.method === 'POST' ? await lireJson(req, 4096) : null;
        const appareils = await privees.lire('aidot-inventaire');
        if (req.method === 'POST') await reglagesAiDot.enregistrer(entree, appareils);
        return repondreJson(res, 200, await reglagesAiDot.lister(appareils), { 'Cache-Control': 'no-store' });
      } catch (e) { return repondreErreur(res, [400, 409, 413].includes(e?.statut) ? e.statut : 503); }
    }
    // Compte AiDot : état lisible (cause, prochaine reprise) et bouton « Réessayer la connexion AiDot » (POST, jeton anti-CSRF exigé).
    if (chemin === '/admin/api/prive/lumieres/aidot/etat' && req.method === 'GET') {
      try { return repondreJson(res, 200, { etat: await privees.lire('aidot-etat') }, { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/lumieres/aidot/reessayer' && req.method === 'POST') {
      if (!limiteurConnexion.verifier('aidot-reessai:' + ip).ok) return repondreErreur(res, 429);
      limiteurConnexion.echec('aidot-reessai:' + ip);
      try { return repondreJson(res, 200, { etat: await privees.lire('aidot-reessayer') }, { 'Cache-Control': 'no-store' }); }
      catch (e) { return repondreErreur(res, [404, 409, 429].includes(e?.statut) ? e.statut : 503); }
    }
    if (chemin === '/admin/api/prive/maison/activite' && req.method === 'GET') {
      if (!activite) return repondreErreur(res, 503);
      const appareil = parametres.get('appareil');
      if (parametres.size && (parametres.size !== 1 || appareil === null)) return repondreErreur(res, 400);
      try {
        const evenements = activite.lireMaison(appareil);
        if (!evenements) return repondreErreur(res, 400);
        return repondreJson(res, 200, { evenements }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    const directMaison = /^\/admin\/api\/prive\/camera\/([a-z][a-z0-9_]{0,23})\/direct$/.exec(chemin);
    if (directMaison && req.method === 'POST') {
      const nom = directMaison[1];
      if (!cameras?.noms().includes(nom)) return repondreErreur(res, 404);
      try {
        activite?.noterDirectMaison(nom[0].toUpperCase() + nom.slice(1).replaceAll('_', ' '));
        return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    // Apple Maison : lecture et interrupteur par caméra ; le code d'appairage et la révocation exigent le mot de passe.
    if (routeHomekit) {
      if (!modules.has('maison')) return repondreErreur(res, 404);
      if (!sessionReelle) return repondreErreur(res, 401);
      const entetes = { 'Cache-Control': 'no-store' };
      const [, nom, action] = routeHomekit;
      if (!nom && req.method === 'GET') {
        if (!homekit) return repondreJson(res, 200, { disponible: false, cameras: [] }, entetes);
        try { return repondreJson(res, 200, { disponible: true, ...(await homekit.etat()) }, entetes); }
        catch { return repondreErreur(res, 503); }
      }
      if (!nom || req.method !== 'POST') return repondreErreur(res, 405);
      if (!homekit) return repondreErreur(res, 404);
      const corps = await lireJson(req, 4096);
      try {
        if (!action) {
          await homekit.activer(nom, corps?.actif);
          return repondreJson(res, 200, { disponible: true, ...(await homekit.etat()) }, entetes);
        }
        const cleLimite = 'r:' + ip;
        if (!limiteurConnexion.verifier(cleLimite).ok) return repondreErreur(res, 429);
        const ok = await surCalcul(res, () => auth.verifierMotDePasse(corps?.motDePasse));
        if (ok === undefined || res.writableEnded) return;
        if (!ok) {
          limiteurConnexion.echec(cleLimite);
          return repondreJson(res, 400, { erreur: 'Mot de passe incorrect.' }, entetes);
        }
        if (action === 'revoquer') {
          await homekit.revoquer(nom);
          journal('[homekit] « ' + nom + ' » retirée de tous les appareils Apple depuis ' + ipComplete);
          return repondreJson(res, 200, { disponible: true, ...(await homekit.etat()) }, entetes);
        }
        const appairage = await homekit.ouvrirAppairage(nom);
        journal('[homekit] Code d’ajout de « ' + nom + ' » affiché depuis ' + ipComplete);
        return repondreJson(res, 200, appairage, entetes);
      } catch (e) { return repondreErreur(res, [400, 404, 409].includes(e?.statut) ? e.statut : 503); }
    }
    if (chemin === '/admin/api/prive/maison/energie' && req.method === 'GET') {
      const source = privees.energieMaison;
      const tarifKwh = stockage.lire().reglages.maison?.tarifKwh ?? null;
      const donnees = source?.lire() ?? { lampes: [], maison: null };
      return repondreJson(res, 200, { ...donnees, tarifKwh }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/prive/lumieres/historique' && req.method === 'GET') {
      try {
        const d = await privees.lire('historique-lumieres');
        const lampes = d.lampes.map((l) => ({ id: identifiantMaison(l.id), periodes: l.periodes }));
        const { debut, fin } = d;
        return repondreJson(res, 200, { debut, fin, lampes }, { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/lumieres' && req.method === 'GET') {
      try {
        const d = await privees.lire('lumieres');
        const elements = d.elements.map((lampe) => {
          const { id, nom, piece, luminosite, capacites, kelvin, teinte, rgb, groupeHA, observeLe, expireLe } = lampe;
          const etat = etatLumiereActuel(lampe);
          const validiteMs = etat !== 'indisponible' && Number.isFinite(expireLe) ? Math.max(0, expireLe - Date.now()) : undefined;
          return { id: id ? identifiantMaison(id) : null, nom, piece, etat, cause: causeLumiere(lampe),
            luminosite: etat === 'indisponible' ? null : luminosite, capacites, kelvin, teinte, rgb, observeLe, validiteMs,
            groupe: groupeHA === true || /^(?:groupe:|aidot:groupe:)/.test(id ?? '') };
        });
        const problemes = (d.problemes ?? []).map((c) => LIBELLES_CAUSES[c]).filter(Boolean);
        return repondreJson(res, 200, { demo: d.demo, elements, problemes }, { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/lumieres/commande' && req.method === 'POST') {
      if (!limiteurConnexion.verifier('lumiere:' + ip).ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 2048);
      try { await privees.lire('commande-lumiere', { id: c?.id, action: c?.action, valeur: c?.valeur }); return repondreJson(res, 200, { ok: true, termineLe: Date.now() }, { 'Cache-Control': 'no-store' }); }
      catch (e) { limiteurConnexion.echec('lumiere:' + ip); return repondreJson(res, [400, 404, 501, 502, 503].includes(e.statut) ? e.statut : 400, { erreur: e.statut === 501 ? 'jeton-absent' : 'refus' }); }
    }
    // Scènes enregistrées sur le pont Hue et scènes locales de Maison (MAISON_SCENES) : liste, puis activation (POST : session + jeton anti-CSRF exigés plus haut).
    if (chemin === '/admin/api/prive/scenes' && req.method === 'GET') {
      try { return repondreJson(res, 200, await privees.lire('scenes'), { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/scenes/activer' && req.method === 'POST') {
      if (!limiteurConnexion.verifier('scene:' + ip).ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 1024);
      try { await privees.lire('scenes-activer', c?.id); return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' }); }
      catch (e) { limiteurConnexion.echec('scene:' + ip); return repondreJson(res, [404, 409, 503].includes(e?.statut) ? e.statut : 400, { erreur: 'refus' }, { 'Cache-Control': 'no-store' }); }
    }
    const fichiersRoute = /^\/admin\/api\/prive\/fichiers\/(etat|liste|contenu|dossier|renommer|deplacer|supprimer|envoi|reglages|partages|partager|revoquer|copier|fichier|ecrire|corbeille|restaurer|purger)$/.exec(chemin);
    if (fichiersRoute) {
      const action = fichiersRoute[1];
      if (action === 'etat' && req.method === 'GET') return repondreJson(res, 200, { actif: Boolean(fichiers) }, { 'Cache-Control': 'no-store' });
      if (!fichiers) return repondreErreur(res, 404);
      if (!limiteurFichiers.verifier(ip).ok) return repondreErreur(res, 429);
      limiteurFichiers.echec(ip);
      try {
        const rel = parametres.get('chemin') ?? '';
        if (req.method === 'GET' && action === 'reglages') return repondreJson(res, 200, await fichiers.lireReglages(), { 'Cache-Control': 'no-store' });
        if (req.method === 'GET' && action === 'partages') return repondreJson(res, 200, { partages: await partages.lister(), urlPublique: urlPubliquePartage }, { 'Cache-Control': 'no-store' });
        if (req.method === 'GET' && action === 'corbeille') return repondreJson(res, 200, await fichiers.listerCorbeille(), { 'Cache-Control': 'no-store' });
        if (req.method === 'GET' && action === 'liste') return repondreJson(res, 200, await fichiers.lister(rel), { 'Cache-Control': 'no-store' });
        if (req.method === 'GET' && action === 'contenu') {
          const f = await fichiers.lire(rel, { telecharger: parametres.get('telecharger') === '1', plage: req.headers.range });
          if (res.destroyed || req.socket.destroyed) return f.flux?.destroy();
          const entetes = { ...f.entetes, 'Cache-Control': 'no-store', 'Content-Length': f.fin - f.debut + 1 || 0 };
          if (f.partiel) entetes['Content-Range'] = `bytes ${f.debut}-${f.fin}/${f.taille}`;
          res.writeHead(f.partiel ? 206 : 200, entetes);
          if (!f.flux) return res.end();
          surFermetureReponse(res, () => f.flux.destroy());
          f.flux.on('error', () => res.destroy());
          return f.flux.pipe(res);
        }
        if (req.method === 'POST' && action === 'envoi') {
          const taille = Number(req.headers['content-length']);
          const r = await fichiers.televerser(parametres.get('dossier') ?? '', parametres.get('nom') ?? '', req, { taille });
          return repondreJson(res, 200, { ok: true, ...r }, { 'Cache-Control': 'no-store' });
        }
        if (req.method === 'POST') {
          const c = await lireJson(req, action === 'ecrire' ? 700 * 1024 : 8192);
          if (action === 'ecrire') return repondreJson(res, 200, { ok: true, ...(await fichiers.ecrireTexte(c?.chemin, c?.contenu, c?.modifie)) }, { 'Cache-Control': 'no-store' });
          if (action === 'restaurer') return repondreJson(res, 200, { ok: true, ...(await fichiers.restaurer(c?.nom)) }, { 'Cache-Control': 'no-store' });
          if (action === 'dossier') await fichiers.creerDossier(c?.chemin);
          else if (action === 'fichier') await fichiers.creerFichier(c?.chemin);
          else if (action === 'copier') await fichiers.copier(c?.chemin, c?.vers);
          else if (action === 'purger') await fichiers.purger(c?.nom);
          else if (action === 'renommer') await fichiers.renommer(c?.chemin, c?.nom);
          else if (action === 'deplacer') await fichiers.deplacer(c?.chemin, c?.vers);
          else if (action === 'supprimer') await fichiers.supprimer(c?.chemin);
          else if (action === 'reglages') await fichiers.ecrireReglages({ favoris: c?.favoris, style: c?.style });
          else if (action === 'partager') { const lien = await partages.creer({ chemin: c?.chemin, duree: c?.duree, motDePasse: c?.motDePasse ?? '', limite: c?.limite ?? null }); return repondreJson(res, 200, { ...lien, url: urlPubliquePartage ? urlPubliquePartage + '/partage/' + lien.id : '' }, { 'Cache-Control': 'no-store' }); }
          else if (action === 'revoquer') await partages.revoquer(c?.id);
          else return repondreErreur(res, 405);
          return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' });
        }
        return repondreErreur(res, 405);
      } catch (e) {
        if (res.headersSent) return res.destroy();
        const statut = [400, 404, 409, 413, 416, 429, 507].includes(e?.statut) ? e.statut : 503;
        return repondreErreur(res, statut, statut === 503 ? 'Service indisponible.' : e.message);
      }
    }
    const boutiqueRoute = /^\/admin\/api\/prive\/boutique\/([a-z]+)(?:\/([a-z][a-z0-9-]{0,39}))?$/.exec(chemin);
    if (boutiqueRoute && boutique) {
      const [, action, id] = boutiqueRoute;
      const repondre = (donnees) => repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      try {
        if (req.method === 'GET') {
          if (action === 'liste' && !id) return repondre({ services: await boutique.lister() });
          if (action === 'fiche' && id) return repondre(await boutique.fiche(id));
          if (action === 'service' && id) return repondre(await boutique.lire(id));
        }
        if (req.method === 'POST' && (id && ['acces', 'test'].includes(action))) {
          if (!limiteurBoutique.verifier(ip).ok) return repondreErreur(res, 429);
          // Les tests réussis consomment aussi le quota réseau.
          limiteurBoutique.echec(ip);
          const corps = await lireJson(req, id === 'xbox' ? 20 * 1024 : 8192);
          if (action === 'test') return repondre(await boutique.tester(id, corps?.champs));
          await boutique.modifierAcces(id, corps?.champs);
          return repondre({ ok: true });
        }
        return repondreErreur(res, 404);
      } catch (e) {
        const statut = [400, 404, 409, 413, 429, 503].includes(e?.statut) ? e.statut : 503;
        const message = statut === 503 && !(e instanceof ErreurSessionXbox) ? 'Service indisponible.' : e.message;
        return repondreJson(res, statut, { erreur: message },
          { 'Cache-Control': 'no-store' });
      }
    }
    const riche = /^\/admin\/api\/prive\/service-riche\/([a-z]+)$/.exec(chemin)?.[1];
    if (chemin === '/admin/api/prive/sorties' && (parametres.has('debut') || parametres.has('fin'))) {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      const fenetre = periodeCalendrier(parametres);
      if (!fenetre) return repondreErreur(res, 400);
      try {
        const donnees = await privees.lireCalendrier(fenetre, boutique && ((nom) => boutique.lireServiceRiche(nom, fenetre)));
        if (!auth.session(req, { passif: true }) && !ouvert) return repondreErreur(res, 401);
        if (donnees.demo && !(essaiLocal(req) && (!ouvert || sansAuth))) return repondreErreur(res, 503);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store, private' });
      } catch { return repondreErreur(res, 503); }
    }
    if (req.method === 'GET' && (riche || chemin === '/admin/api/prive/machines')) {
      const format = parametres.get('format') ?? 'complet';
      if (parametres.size > (parametres.has('format') ? 1 : 0) || !['compact', 'complet'].includes(format)) {
        return repondreErreur(res, 400);
      }
      try {
        const demonstration = essaiLocal(req) && (!ouvert || sansAuth);
        const source = riche ? (SERVICES_PRIVES.includes(riche) ? riche : 'service-riche') : 'machines';
        const donnees = await lireWidgetJournalise(source, () => riche
          ? (boutique ? boutique.lireServiceRiche(riche, format) : privees.lireServiceRiche(riche, { format }))
          : lireMachines({ historique: format === 'complet', demonstration }));
        if (donnees.demo && !demonstration) return repondreErreur(res, 503);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch (erreur) {
        if (signalerPreparationWidget(res, erreur)) return;
        return repondreErreur(res, erreur?.statut === 404 ? 404 : 503);
      }
    }
    if (suggestionsDocker) {
      if (req.method !== 'GET') return repondreErreur(res, 405);
      if (parametres.size) return repondreErreur(res, 400);
      try {
        const detectees = await privees.lireSuggestionsDocker?.() ?? [];
        const dejaSuivis = new Set(conteneursAttendus(stockage.lire()));
        const suggestions = detectees.filter(({ id }) => !dejaSuivis.has(id));
        return repondreJson(res, 200, { suggestions }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (routeDecouverte) {
      const action = routeDecouverte[1];
      const cache = { 'Cache-Control': 'no-store' };
      if (req.method !== (action ? 'POST' : 'GET')) { res.setHeader('Allow', action ? 'POST' : 'GET'); return repondreErreur(res, 405); }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        if (!action) return repondreJson(res, 200, await decouverteConteneurs.proposer(), cache);
        const corps = await lireJson(req, 512);
        if (action === 'reinitialiser') {
          decouverteConteneurs.reinitialiser();
          return repondreJson(res, 200, { ok: true }, cache);
        }
        if (!corps || typeof corps !== 'object' || Object.keys(corps).some((cle) => cle !== 'nom') || typeof corps.nom !== 'string') return repondreErreur(res, 400);
        if (action === 'refuser') return decouverteConteneurs.refuser(corps.nom) ? repondreJson(res, 200, { ok: true }, cache) : repondreErreur(res, 400);
        const proposition = await decouverteConteneurs.accepter(corps.nom);
        return proposition ? repondreJson(res, 200, { proposition }, cache) : repondreErreur(res, 404);
      } catch (e) { return repondreErreur(res, e?.statut === 400 || e?.statut === 413 ? e.statut : 503); }
    }
    const prefixeConteneur = '/admin/api/prive/conteneur/';
    const resumeConteneurs = chemin === '/admin/api/prive/conteneurs-resume';
    // Sans socket de lecture, l’interface distingue « non configurée » d’une panne et renvoie vers le guide.
    // L’essai local garde sa démonstration.
    if (!env.DOCKER_SOCKET && req.method === 'GET' && !(essaiLocal(req) && (!ouvert || sansAuth))
      && (resumeConteneurs || chemin === '/admin/api/prive/conteneurs' || chemin.startsWith(prefixeConteneur))) {
      res.setHeader('X-Source-Non-Configuree', 'docker');
    }
    if (req.method === 'GET' && (resumeConteneurs || chemin.startsWith(prefixeConteneur))) {
      const nom = resumeConteneurs ? undefined : chemin.slice(prefixeConteneur.length);
      if (!resumeConteneurs && !nomConteneurDetailValide(nom)) return repondreErreur(res, 404);
      try {
        const donnees = resumeConteneurs ? await privees.lire('conteneurs-resume') : await privees.lire('conteneur-detail', nom);
        if (donnees.demo && !(essaiLocal(req) && (!ouvert || sansAuth))) return repondreErreur(res, 503);
        const nomServeur = resumeConteneurs ? texteAppareil(env.SERVEUR_NOM) : null;
        return repondreJson(res, 200, nomServeur ? { ...donnees, nomServeur } : donnees, { 'Cache-Control': 'no-store' });
      } catch (e) {
        return repondreErreur(res, e?.statut === 404 ? 404 : 503);
      }
    }
    const mp = /^\/admin\/api\/prive\/(conteneurs|service\/([a-z]+))$/.exec(chemin);
    if (mp && req.method === 'GET') {
      const nom = mp[1] === 'conteneurs' ? 'conteneurs' : 'service', arg = mp[2];
      if (nom === 'service' && !SERVICES_PRIVES.includes(arg)) return repondreErreur(res, 404);
      try {
        const donnees = await lireWidgetJournalise(arg ?? nom, async () => {
          const boutiqueConfiguree = nom === 'service' ? await boutique?.lire(arg, { legacy: true }) : null;
          return boutiqueConfiguree ?? privees.lire(nom, arg);
        });
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      }
      catch (e) {
        if (signalerPreparationWidget(res, e)) return;
        return repondreErreur(res, 503, e instanceof ErreurSessionXbox ? e.message : '');
      }
    }
    // Accès aux services (adresse + clé) : l'interface écrit, elle ne relit jamais une clé (seulement son état).
    if (chemin === '/admin/api/prive/acces' && req.method === 'GET') {
      if (!acces) return repondreErreur(res, 404);
      const services = acces.etat();
      if (!sessionReelle) {
        services.freebox = services.freebox.filter(c => !c.cablage);
        delete services.cloudflared;
      }
      if (!sessionReelle || !modules.has('airvpn')) delete services.airvpn;
      return repondreJson(res, 200, { services }, { 'Cache-Control': 'no-store' });
    }
    if (actionCoffre && req.method === 'POST') {
      if (!coffrePortable || sansAuth || !auth.configure()) return repondreErreur(res, 404);
      if (!sessionReelle) return repondreErreur(res, 401);
      const cleLimite = 'r:' + ip;
      if (!limiteurConnexion.verifier(cleLimite).ok) return repondreErreur(res, 429);
      const entetes = { 'Cache-Control': 'no-store' };
      if (requeteCoffreEnCours) return repondreErreur(res, 429);
      requeteCoffreEnCours = true;
      try {
        const c = await lireJson(req, actionCoffre === 'exporter' ? 4096 : portabiliteCoffre.LIMITE_REQUETE_COFFRE);
        const ok = await surCalcul(res, () => auth.verifierMotDePasse(c?.motDePasse));
        if (ok === undefined || res.writableEnded) return;
        if (!ok) {
          limiteurConnexion.echec(cleLimite);
          diagnostic.evenement('coffre_operation_refusee');
          return repondreJson(res, 400, { erreur: 'Mot de passe incorrect.' }, entetes);
        }
        try {
          if (actionCoffre === 'exporter') {
            const resultat = await coffrePortable.exporter(c.phrase);
            diagnostic.evenement('coffre_export_termine');
            return repondreJson(res, 200, resultat, entetes);
          }
          const secret = sessionReelle.jeton;
          if (actionCoffre === 'apercu') {
            diagnostic.evenement('coffre_verification');
            const plan = await coffrePortable.apercu(c.archive, c.phrase, secret);
            diagnostic.evenement(plan.conflits?.length ? 'coffre_conflit' : 'coffre_verification_terminee');
            return repondreJson(res, 200, plan, entetes);
          }
          diagnostic.evenement('coffre_application');
          const { ajouts, identiques } = await coffrePortable.importer(c.archive, c.phrase, c.empreinte, secret,
            () => sessionDeverrouillee(req), c.originesApprouvees);
          await cameras.reprendreApresImport(ajouts);
          diagnostic.evenement('coffre_import_applique');
          return repondreJson(res, 200, { ajouts: ajouts.length, identiques: identiques.length }, entetes);
        } catch (e) {
          diagnostic.evenement('coffre_operation_refusee');
          return repondreJson(res, e.statutCoffre || 503, { erreur: e.statutCoffre ? e.message : 'Opération du coffre impossible.' }, entetes);
        }
      } finally { requeteCoffreEnCours = false; }
    }
    // Afficher une clé de service exige une session authentifiée et son jeton CSRF.
    // Le journal conserve le nom du service, sans la valeur de la clé.
    const revelerAcces = /^\/admin\/api\/prive\/acces\/([a-z]+)\/reveler$/.exec(chemin);
    if (revelerAcces && req.method === 'POST') {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (!acces || !Object.hasOwn(ACCES, revelerAcces[1])) return repondreErreur(res, 404);
      if (revelerAcces[1] === 'airvpn' && !modules.has('airvpn')) return repondreErreur(res, 404);
      const valeurs = Object.fromEntries(ACCES[revelerAcces[1]].filter((d) => d.secret && d.revelable !== false)
        .map((d) => [d.id, acces.reveler(revelerAcces[1], d.id)]).filter(([, v]) => v));
      if (Object.keys(valeurs).length) journal('[admin] clés du service « ' + revelerAcces[1] + ' » affichées depuis ' + ipComplete);
      return repondreJson(res, 200, { valeurs }, { 'Cache-Control': 'no-store' });
    }
    const accesService = /^\/admin\/api\/prive\/acces\/([a-z]+)$/.exec(chemin);
    if (accesService && req.method === 'POST') {
      if (!acces) return repondreErreur(res, 404);
      if (accesService[1] === 'cloudflared') {
        if (!sessionReelle) return repondreErreur(res, 401);
        if (req.headers.origin !== origineAdmin(req)) return repondreErreur(res, 403);
      }
      if (accesService[1] === 'airvpn') {
        if (!modules.has('airvpn')) return repondreErreur(res, 404);
        if (!sessionReelle) return repondreErreur(res, 401);
      }
      const lim = limiteurConnexion.verifier('k:' + ip);
      if (!lim.ok) return repondreErreur(res, 429);
      const c = await lireJson(req, accesService[1] === 'xbox' ? 20 * 1024 : 8192);
      // Modifier ou effacer une CLÉ redemande le mot de passe (26/11/2026) ; adresses et réglages non secrets : la session suffit.
      const secrets = new Set((ACCES[accesService[1]] ?? []).filter((d) => d.secret).map((d) => d.id));
      const touches = [...Object.keys(c?.champs && typeof c.champs === 'object' ? c.champs : {}), ...(Array.isArray(c?.supprimer) ? c.supprimer : [])];
      if (!sessionReelle && accesService[1] === 'freebox' && ACCES.freebox.some(d => d.cablage && touches.includes(d.id))) {
        return repondreErreur(res, 401);
      }
      if (!sansAuth && auth.configure() && touches.some((id) => secrets.has(id))) {
        const ok = await surCalcul(res, () => auth.verifierMotDePasse(c?.motDePasse));
        if (ok === undefined || res.writableEnded) return;
        if (!ok) { limiteurConnexion.echec('k:' + ip); return repondreJson(res, 400, { erreur: 'Mot de passe administrateur incorrect.' }); }
      }
      try {
        const champs = acces.ecrire(accesService[1], c?.champs && typeof c.champs === 'object' && !Array.isArray(c.champs) ? c.champs : {}, c?.supprimer);
        journal('[admin] accès au service « ' + accesService[1] + ' » mis à jour');   // jamais de valeur dans le journal
        return repondreJson(res, 200, { ok: true, champs: sessionReelle ? champs : champs.filter(c => !c.cablage) }, { 'Cache-Control': 'no-store' });
      } catch (e) {
        limiteurConnexion.echec('k:' + ip);                    // seules les demandes refusées comptent (5 par quart d'heure)
        return repondreJson(res, e.statut === 404 ? 404 : 400, { erreur: e.statut ? e.message : 'Valeur invalide.' });
      }
    }
    if (chemin === '/admin/api/prive/appareils-detectes' && req.method === 'GET')
      return repondreJson(res, 200, { appareils: annoncesLan.lire() }, { 'Cache-Control': 'no-store' });
    if (chemin === '/admin/api/prive/securite/nouveautes' && req.method === 'GET') {
      if (!sessionReelle || !connexions) return repondreErreur(res, 401);
      // Un appareil sans repère (session ouverte avant cette version, cookies effacés) en reçoit un et voit les 7 derniers jours.
      const repere = lireRepere(req), nouveau = repere ? '' : randomBytes(32).toString('hex');
      try {
        const vue = connexions.nouveautes(connexions.empreinteAppareil(repere || nouveau));
        return repondreJson(res, 200, vue, { 'Cache-Control': 'private, no-store', ...(nouveau && { 'Set-Cookie': cookieRepere(nouveau) }) });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/securite/nouveautes/vu' && req.method === 'POST') {
      if (!sessionReelle || !connexions) return repondreErreur(res, 401);
      const repere = lireRepere(req);
      let corps;
      try { corps = await lireJson(req, 128); } catch { return repondreErreur(res, 400); }
      if (!repere || !Number.isSafeInteger(corps?.id) || corps.id < 0) return repondreErreur(res, 400);
      try { connexions.marquerVu(connexions.empreinteAppareil(repere), corps.id); }
      catch { return repondreErreur(res, 503); }
      return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/prive/journal-connexions') {
      if (req.method !== 'GET') return repondreErreur(res, 405);
      const jours = Number(parametres.get('jours') ?? 7), type = parametres.get('type') ?? '';
      const recherche = (parametres.get('q') ?? '').trim(), avant = Number(parametres.get('avant') ?? 0);
      const limite = Number(parametres.get('limite') ?? 50);
      if (![1,7].includes(jours) || !(type === '' || EVENEMENTS_JOURNAL.includes(type)) ||
          recherche.length > 80 || !Number.isSafeInteger(avant) || avant < 0 ||
          !Number.isInteger(limite) || limite < 1 || limite > 50) return repondreErreur(res, 400);
      try {
        const atelier3d = modules.get('atelier3d')?.diagnosticMigrationMqtt?.();
        return repondreJson(res, 200, { ...connexions.lire({ jours, type, recherche, avant, limite }),
          sessionsOuvertes: auth.nombreSessions(), sessionDepuis: sessionReelle?.depuis ?? null,
          compteProtegeJusqua: verrouCompte.jusqua('compte'),
          ...(atelier3d && { diagnostics: { atelier3d } }),
        }, { 'Cache-Control': 'private, no-store' });
      }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/journal-acces' && req.method === 'GET')
      return repondreJson(res, 200, { secoursRestants: auth.secoursRestants() }, { 'Cache-Control': 'no-store' });
    if (chemin === '/admin/api/ressources' && req.method === 'GET') {
      const lister = (sous, ext) => readdirSync(join(RACINE, 'assets', sous)).filter((f) => ext.test(f) && !f.startsWith('.')).sort();
      return repondreJson(res, 200, { icones: lister('icons', /\.(svg|png|webp)$/i), fonds: lister('fond', /\.(webp|jpg|png|svg)$/i) }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/securite/mot-de-passe-requis' && req.method === 'POST') {
      if (sansAuth || !essaiLocal(req)) return repondreJson(res, 403, { erreur: 'Réglage indisponible sur ce serveur.' });
      if (!auth.configure()) return repondreJson(res, 400, { erreur: 'Définissez d’abord un mot de passe.' });
      const c = await lireJson(req, 4096);
      if (typeof c?.requis !== 'boolean') return repondreJson(res, 400, { erreur: 'Demande invalide.' });
      const ecrire = (actif) => { writeFileSync(fichierOuvert, JSON.stringify({ actif }), { mode: 0o600 }); ouvertPersistant = actif; };
      if (c.requis === false) {
        const lim = limiteurConnexion.verifier('m:' + ip);
        if (!lim.ok) return repondreErreur(res, 429);
        const ok = await surCalcul(res, () => auth.verifierMotDePasse(c.motDePasse));
        if (ok === undefined || res.writableEnded) return;
        if (!ok) { limiteurConnexion.echec('m:' + ip); return repondreJson(res, 400, { erreur: 'Mot de passe incorrect.' }); }
        ecrire(true); journal('[admin] ⚠ Mot de passe DÉSACTIVÉ depuis ' + ipComplete);
        const depuis = texteDetailConnexion(detailConnexion(decrireConnexion(req, { proxyFiable, autorises }), 'mot-de-passe'));
        notifieur.envoyer(`Serveur : le mot de passe de l’administration a été désactivé (poste local)${depuis ? ' · ' + depuis : ''}.`, { priorite: 'refus' });
        return repondreJson(res, 200, { ok: true, sansAuth: true });
      }
      ecrire(false); journal('[admin] Mot de passe réactivé.');
      return repondreJson(res, 200, { ok: true, sansAuth: false, reconnexion: !sessionReelle });
    }
    if (chemin === '/admin/api/mot-de-passe' && req.method === 'POST') {
      const lim = limiteurConnexion.verifier('m:' + ip);
      if (!lim.ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 4096);
      const r = await surCalcul(res, () => auth.changer(c?.actuel, c?.nouveau));
      if (!r || res.writableEnded) return;
      if (!r.ok) { limiteurConnexion.echec('m:' + ip); return repondreJson(res, 400, { erreur: r.erreur }); }
      const nouvelle = auth.creerSession(decrireConnexion(req, { proxyFiable, autorises }));
      return repondreJson(res, 200, { ok: true, csrf: nouvelle.csrf }, { 'Set-Cookie': cookieSession(auth.nomCookie, nouvelle.jeton, { maxAgeS: nouvelle.maxAgeS, secure: cookieSecurise }) });
    }
    if (chemin === '/admin/api/disposition' && req.method === 'GET') {
      const disposition = stockage.lire();
      const etats = acces?.etat() ?? {};
      const servicesImportes = new Set(Object.values(disposition.widgets)
        .filter(w => w.type === 'prive-catalogue').map(w => w.config?.service).filter(Boolean));
      for (const id of servicesImportes) if (!Object.hasOwn(etats, id) && boutique) {
        try { etats[id] = (await boutique.fiche(id)).acces ?? []; }
        catch { /* Un service retiré du catalogue ne bloque pas la bibliothèque. */ }
      }
      return repondreJson(res, 200, {
        ...avecAppsServices(sansAppStore(disposition, sessionReelle), etats, id => iconesPortail.get(id) ?? '/assets/icons/portail.png'),
        modulesActifs: modulesAccessibles(sessionReelle),
      }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/disposition' && req.method === 'PUT') {
      // Réduire les alertes de sécurité est un événement de sécurité : il entre au journal et l’alerte part par
      // les canaux ENCORE en vigueur, avant l’enregistrement, pour qu’un intrus ne coupe pas les alertes en silence.
      const r = stockage.ecrire(await lireJson(req, 256 * 1024), { avantEcriture(avant, apres) {
        const reductions = reductionsAlertesSecurite(avant.reglages, apres.reglages);
        if (!reductions.length) return;
        supervision?.alerterSecurite('alertes-reduites', reductions.join(','));
        // Qui a agi : vraie session (compte) ou mode local sans mot de passe (méthode « local »).
        noterConnexion('reglage', req, Boolean(sessionReelle), 'Alertes de sécurité réduites : ' + texteReductions(reductions), sessionReelle ? '' : 'local');
        journal('[admin] alertes de sécurité réduites');
      } });
      if (r.ok) { journal('[admin] disposition enregistrée (rev ' + r.disposition.rev + ')'); return repondreJson(res, 200, sansAppStore(r.disposition, sessionReelle)); }
      return repondreJson(res, r.conflit ? 409 : 400, { erreur: r.erreurs[0], details: r.erreurs.slice(0, 20) });
    }
    return null;
  }

  // Le lecteur du direct construit une URL MSE locale dans ces seuls documents.
  const cspCamera = { csp: CSP.replace("media-src 'self'", "media-src 'self' blob:") };
  const cspAccueilEditeur = { csp: cspCamera.csp + "; frame-src 'self'" };

  // ---------- Routage commun ----------
  function gestionnaire(admin, depotsLongs) {
    // Chaque requête a son propre relevé des sources servies (âge, échec), lu par `repondreJson`.
    return (req, res) => avecReleves(() => traiter(req, res));
    async function traiter(req, res) {
      const reception = depotsLongs ? bornerReceptionCorps(req, res) : undefined;
      try {
        if (admin && hotesAdmin.length && !hotesAdmin.includes((req.headers.host || '').toLowerCase())) {
          diagnostic.evenement('proxy_requete_refusee');
          return repondreErreur(res, 403);
        }
        if (admin && relaisAdminRequis) {
          const pair = String(req.socket.remoteAddress || '').toLowerCase().replace(/^::ffff:/, '');
          const sondeLocale = req.method === 'GET' && req.url === '/health' && boucleLocale(pair);
          if (!sondeLocale && !relaisAdmin.has(pair)) {
            diagnostic.evenement('proxy_requete_refusee');
            return repondreErreur(res, 403);
          }
        }
        // Une cible HTTP invalide reçoit une erreur client bornée.
        let url;
        try { url = new URL(req.url, 'http://x'); }
        catch { return repondreErreur(res, 400); }
        const chemin = url.pathname;
        const proprietaire = proprietaireRoute(chemin);
        if (proprietaire && !modules.has(proprietaire)) return repondreErreur(res, 404);
        const ressource = /^\/app\/modules\/([a-z][a-z0-9-]*)\/([a-zA-Z0-9_.-]+\.(?:js|css))$/.exec(chemin)
          ?? /^\/app\/modules\/(airvpn)\/(airvpn-logo\.png)$/.exec(chemin);
        if (ressource) {
          const module = modules.get(ressource[1]);
          if (!module?.servirInterface || !['HEAD', 'GET'].includes(req.method)) return repondreErreur(res, 404);
          if (module.portee === 'privee' && !admin) return repondreErreur(res, 404);
          if (module.portee === 'privee' && !auth.session(req, { passif: true }) && (module.sessionReelle || !accesLocalSansMotDePasse(req))) return repondreErreur(res, 401);
          return module.servirInterface(req, res, ressource[2], ressource[1] === 'airvpn'
            ? { cacheReponse: 'private, no-store' } : undefined);
        }
        if (admin) {
          // Voie publique d’un module (écoute Musique, #704) : sans session, lecture seule, seulement en rôle unique ou
          // privé. L’écoute publique séparée (rôle public) ne charge aucun module.mjs et ne passe jamais ici.
          const modulePublic = [...modules.values()].find(m => m.acceptePublic?.(chemin));
          if (modulePublic) {
            enTetesSecurite(res);
            if (!['HEAD', 'GET'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD'); return repondreErreur(res, 405); }
            return await modulePublic.servirPublic(req, res, url, { adresse: cleAdresse(ipClient(req, { proxyFiable, autorises })) });
          }
          const module = [...modules.values()].find(m => m.accepte?.(chemin));
          if (module) {
            enTetesSecurite(res);
            const session = auth.session(req, { passif: true });
            if (!session) return repondreErreur(res, 401);
            if (session.verrouillee) return refuserSessionVerrouillee(res);
            if (!['HEAD', 'GET'].includes(req.method)) {
              const origine = origineAdmin(req);
              if (!['POST', 'DELETE', 'PUT', 'PATCH'].includes(req.method) || req.headers.origin !== origine) return repondreErreur(res, 403);
              if (!egalSansFuite(req.headers['x-csrf'] || '', session.csrf)) return repondreErreur(res, 403);
            }
            suivreReponsePrivee(req, res, session);
            return await module.servir(req, res, url, {
              sessionId: createHash('sha256').update(session.jeton).digest('hex'),
              ...(module === modules.get('atelier3d') && { prolongerReception: reception, calendrierPortail }),
            });
          }
        }
        const estAdmin = admin && (chemin === '/admin' || chemin.startsWith('/admin/'));
        const ecritureAdmin = estAdmin && chemin.startsWith('/admin/api/');
        if (!['GET', 'HEAD'].includes(req.method) && !ecritureAdmin) { res.setHeader('Allow', 'GET, HEAD'); return repondreErreur(res, 405); }

        // Compter aussi une arrivée directe sur une autre adresse, sans conserver son chemin ni ses paramètres.
        const documentNavigue = req.headers['sec-fetch-dest'] === 'document' ||
          (!req.headers['sec-fetch-dest'] && /\btext\/html\b/i.test(req.headers.accept || ''));
        const accueilPartage = /^\/partage\/[A-Za-z0-9_-]{22}$/.test(chemin) && partages;
        if (documentNavigue && chemin !== '/' && !accueilPartage && !(estAdmin && ['/admin', '/admin/'].includes(chemin))) {
          noterVisite(req, 'Autre page', admin);
        }
        if (estAdmin) {
          enTetesSecurite(res);
          if (chemin === '/admin') { res.writeHead(308, { Location: '/admin/' }); return res.end(); }
          if (chemin.startsWith('/admin/api/')) { const r = await apiAdmin(req, res, chemin, url.searchParams); return r === null ? repondreErreur(res, 404) : undefined; }
          const session = auth.session(req, { passif: true });
          const ouvert = accesLocalSansMotDePasse(req);
          const installation = !session && !ouvert && !auth.configure();
          if (chemin === '/admin/') {
            if (installation || session || ouvert) noterVisite(req, 'Administration', admin);
            if (installation) return servirAdminWeb(req, res,
              cookieSecurise && !installationSurHttps(req) ? 'installation-https.html' : 'installation.html');
            if (session || ouvert) return servirAdminWeb(req, res, 'index.html', session ? cspAccueilEditeur : cspCamera);
            res.writeHead(303, { Location: '/' });
            return res.end();
          }
          if (chemin.startsWith('/admin/app/')) {
            const relatif = chemin.slice('/admin/app/'.length);
            let nom;
            try { nom = decodeURIComponent(relatif).split('/').filter(Boolean).join('/'); }
            catch { return repondreErreur(res, 400); }
            // Le statique décode aussi les URL et accepte les séparateurs répétés.
            if (/^atelier\.(html|js|css)$/i.test(nom)) {
              if (!essaiLocal(req)) return repondreErreur(res, 404);
              if ((!sansAuth || !ouvert) && !session) return repondreErreur(res, 401);
              return servirAdminWeb(req, res, nom, nom === 'atelier.html' ? cspCamera : undefined);
            }
            if (installation && ['installation.js', 'admin.css'].includes(nom)) return servirAdminWeb(req, res, relatif);
            if (!session && !ouvert) return repondreErreur(res, 401);
            return servirAdminWeb(req, res, relatif);
          }
          return repondreErreur(res, 404);
        }

        enTetesSecurite(res);
        if (chemin === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end(req.method === 'HEAD' ? undefined : ROBOTS); }
        if (chemin === '/') {
          noterVisite(req, 'Accueil', admin);
          return servirWeb(req, res, 'index.html', { ...(admin && cspAccueilEditeur), cacheReponse: 'private, no-store' });
        }
        if (chemin === '/manifest.webmanifest') return servirWeb(req, res, 'manifest.webmanifest');   // « Ajouter à l'écran d'accueil » : nom, plein écran, icône
        if (accueilPartage) {
          noterVisite(req, 'Partage', admin);
          return servirWeb(req, res, 'partage.html', { cacheReponse: 'private, no-store' });
        }
        // Ancien chemin de FileBrowser (« /share/<identifiant> ») : message clair, code 410, l'identifiant n'est ni lu, ni affiché, ni transmis.
        if (/^\/share(\/|$)/.test(chemin) && partages) {
          res.writeHead(410, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': pageAncienLien.length });
          return res.end(req.method === 'HEAD' ? undefined : pageAncienLien);
        }
        if (chemin.startsWith('/app/')) {
          // Seules les adresses exactes des scripts et styles du socle portent cette empreinte.
          const versionne = url.search === '?v=' + versionWeb && /\.(?:js|css)$/.test(chemin);
          return servirWeb(req, res, chemin.slice('/app/'.length),
            versionne ? { cacheReponse: 'public, max-age=86400, immutable' } : undefined);
        }
        if (chemin.startsWith('/icones-boutique/')) {
          const nom = chemin.slice('/icones-boutique/'.length);
          if (!NOM_ICONE_BOUTIQUE.test(nom)) return repondreErreur(res, 404);
          const publiee = Object.values(projectionPublique(stockage.lire()).apps).some((a) => a.icone === chemin);
          if (!publiee) {
            const session = admin && auth && auth.session(req, { passif: true });
            if (session?.verrouillee) return refuserSessionVerrouillee(res);
            if (!session && !(admin && accesLocalSansMotDePasse(req))) return repondreErreur(res, 404);
            if (session) suivreReponsePrivee(req, res, session);
          }
          let servir;
          try { servir = creerStatique(role === 'public' ? cheminsDonnees(dossierDonnees).iconesBoutique : chemins.iconesBoutique, { cache: 'private, no-store' }); }
          catch { return repondreErreur(res, 404); }
          return servir(req, res, nom);
        }
        if (chemin.startsWith('/fonds/')) return servirFonds(req, res, chemin.slice('/fonds/'.length));
        if (chemin.startsWith('/assets/')) {
          const fichier = iconeRemplacee(chemin);   // logo retiré : un ancien raccourci reçoit le dessin générique
          const empreinte = iconesLivrees.empreinte(fichier);
          const cacheReponse = url.search === '?v=' + empreinte ? 'public, max-age=31536000, immutable' : 'no-cache';
          return servirAssets(req, res, fichier.slice('/assets/'.length),
            empreinte ? { cacheReponse, etagContenu: empreinte } : undefined);
        }
        const r = await apiPublique(req, res, chemin, url.searchParams);
        if (r === null) return repondreErreur(res, 404);
      } catch (e) {
        if (res.destroyed) return;
        if (res.headersSent) return res.destroy();
        const statut = e && Number.isInteger(e.statut) ? e.statut : 500;
        if (statut === 500) diagnostic.evenement('requete_echec');
        repondreErreur(res, statut);
      }
    }
  }

  function creer(admin) {
    const depotsLongs = admin && env.ATELIER3D_COMMANDES === '1';
    const headersTimeout = 10_000;
    const requestTimeout = depotsLongs ? headersTimeout + DELAI_CORPS_TRANSFERT : DELAI_CORPS_REQUETE;
    const s = createServer({ maxHeaderSize: 16 * 1024, headersTimeout, requestTimeout }, gestionnaire(admin, depotsLongs));
    s.keepAliveTimeout = 5_000; s.maxRequestsPerSocket = 200;
    return s;
  }
  const admin = role === 'public' ? null : creer(true);
  const publique = role === 'prive' ? null : creer(false);
  // L'adresse LAN réservée à HomeKit (macvlan) ne sert jamais le portail : toute connexion web qui y arrive est coupée.
  const adresseHomekit = env.HOMEKIT_ADRESSE?.trim();
  if (adresseHomekit) {
    for (const serveur of [admin, publique]) serveur?.on('connection', (socket) => {
      if (socket.localAddress?.replace(/^::ffff:/, '') === adresseHomekit) socket.destroy();
    });
  }
  const controlePrechauffage = env.PRECHAUFFAGE_WIDGETS === '1' ? new AbortController() : null;
  if (controlePrechauffage) {
    const ecoute = admin ?? publique;
    ecoute.once('listening', () => setImmediate(() => {
      const { signal } = controlePrechauffage;
      if (signal.aborted || !ecoute.listening) return;
      const disposition = stockage.lire();
      void prechaufferWidgets({
        publique: dispositionPublique(disposition), privee: admin ? disposition : null, privees, signal,
        sources: { cacheWidget: (nom, arg) => role === 'public' && arg === 'synology' ? null : (sourcesWidgetsPrives ?? sources).cacheWidget?.(nom, arg) },
      }).catch(() => journal('[widgets] Préchauffage interrompu.'));
    }).unref());
    ecoute.once('close', () => controlePrechauffage.abort());
  }
  const arreterModules = () => Promise.all([...modules.values()].map(m => m.arreter?.()));
  if (admin) {
    const suivreReseau = env.DEV !== '1' && privees.reseauConfigure;
    let arreterVigilance;
    admin.once('listening', () => {
      modules.get('atelier3d')?.demarrer?.();
      if (env.NODE_ENV === 'production' && env.DEV !== '1') annoncesLan.demarrer();
      cameras.demarrer();
      if (modules.has('maison')) void homekit?.demarrer();
      if (modules.has('actualites')) {
        void ouvrirActualites().then(service => { if (admin.listening) service?.moteur.demarrer(); });
      }
      supervision.demarrer();
      if (suivreReseau) reseau.demarrer(privees.reseauConfigure);
      echeances.demarrer();
      suiviServices.demarrer();
      void privees.demarrerDocker?.();
      void privees.demarrerEnedis?.();
      if (modules.has('maison')) privees.energieMaison?.demarrer();
      if (vigilance) {
        arreterVigilance = surveillerVigilance({ lire: vigilance, fichier: chemins.supervision,
          reglages: () => stockage.lire().reglages, horloge: opts.horlogeSupervision, journal, noterDiscord });
      }
    });
    admin.once('close', () => {
      annoncesLan.arreter();
      connexions.fermer();
      void cameras.arreter().catch(() => journal('[camera] Arrêt du relais indisponible.'));
      void homekit?.arreter();
      void actualites?.then(service => service?.moteur.arreter());
      if (suivreReseau) reseau.arreter();
      void suiviServices.arreter()?.catch(() => {});
      echeances.arreter();
      privees.arreterDocker?.();
      void privees.arreterEnedis?.();
      privees.energieMaison?.arreter();
      arreterVigilance?.();
      void supervision.arreter().catch(() => journal('[supervision] arrêt indisponible'))
        .finally(() => { try { activite?.fermer(); } catch { journal('[activite] arrêt indisponible'); } });
      void arreterModules();
    });
  }
  // Fermeture ordonnée, partagée avec l'arrêt du processus (SIGTERM) et bornée à ~5 s, sous les 10 s
  // de `docker stop` avant SIGKILL :
  // 1. plus aucune collecte ne démarre (un relevé encore valable reste servi) et la supervision s'arrête
  //    aussitôt, sans attendre les collectes : elle ne relance plus de cycle ni d'alerte ;
  // 2. les collectes en vol ont `ATTENTE_COLLECTES` pour finir, puis celles qui restent sont annulées ;
  // 3. caméra et modules s'arrêtent ; 4. les écoutes HTTP ferment en dernier.
  // Aucune écriture d'une source ne suit le retour de cette fonction.
  const fermer = async ({ ecoutes = [], attente = ATTENTE_COLLECTES } = {}) => {
    controlePrechauffage?.abort();
    suspendreSources();
    const arretSupervision = Promise.resolve().then(() => supervision?.arreter?.())
      .catch(() => journal('[supervision] arrêt indisponible'));
    await Promise.race([Promise.allSettled([arretSupervision, attendreSources(attente)]), pause(attente)]);
    annulerSources();
    await Promise.race([Promise.allSettled([arretSupervision, attendreSources(1_000)]), pause(1_000)]);
    await Promise.allSettled([
      Promise.resolve().then(() => cameras?.arreter?.()).catch(() => journal('[camera] Arrêt du relais indisponible.')),
      Promise.resolve().then(() => homekit?.arreter()),
      arreterModules(),
    ]);
    await Promise.allSettled(ecoutes.filter(Boolean).map((serveur) => new Promise((resoudre) => serveur.close(() => resoudre()))));
  };
  return { fermer, arreterModules, role, publique, admin, stockage, auth, supervision, arreterCamera: cameras?.arreter };
}

// Démarrage direct : `node server/index.js`
function demarrerDirectement(env, diagnostic) {
  let repriseMentionsTentee = false;
  const role = env.ROLE || 'tout';
  if (!['public', 'prive', 'unique', 'tout'].includes(role)) throw new Error('ROLE invalide.');
  diagnostic.evenement('demarrage');
  diagnostic.phase('ecoute');
  const hotePublic = env.HOTE_PUBLIC || (env.DEV ? '127.0.0.1' : '0.0.0.0'), hoteAdmin = env.HOTE_ADMIN || (env.DEV ? '127.0.0.1' : '0.0.0.0');
  const portPublic = Number(env.PORT_PUBLIC || 8080), portAdmin = Number(env.PORT_ADMIN || 8081);
  const portsActifs = role === 'tout' ? [portPublic, portAdmin] : [role === 'public' ? portPublic : portAdmin];
  if (portsActifs.some(port => !Number.isInteger(port) || port < 0 || port > 65_535)) {
    throw new RangeError('Port hors plage.');
  }
  diagnostic.phase('volume');
  diagnostic.evenement('volume_verification');
  const volume = dossierDonneesConfigure(env);
  verifierRangementDemarrage(env, role, volume);
  if (role !== 'public') {
    const { reserverVolume } = charger('./stockage/verrou-volume.js');
    const { auth: fichierCompte, maisonAlias, catalogueModules, fichiersReglages, fichiersPartages, atelierCompte, disposition, sauvegardes, mentions, catalogueSources } = cheminsDonnees(volume);
    const compteAncien = existsSync(fichierCompte);
    diagnostic.phase('migration');
    diagnostic.evenement('migration_verification');
    let migrationDegradee = false;
    const signalerMigration = () => { migrationDegradee = true; };
    const reprises = [
      { fichiers: [maisonAlias], module: './prive/sources/maison-alias.js', migrer: 'migrerAliasLumieres' },
      { fichiers: [catalogueModules], module: './prive/catalogue-coffre.js', migrer: 'migrerCatalogueApps',
        options: { hpDeplace: existsSync(join(RACINE, 'distribution', 'hp', 'manifest.json')) &&
          !existsSync(join(RACINE, 'modules', 'hp', 'manifest.json')) } },
      { fichiers: [fichiersReglages, fichiersPartages], module: './prive/fichiers-coffre.js', migrer: 'migrerFichiersDansCoffre' },
      { fichiers: [atelierCompte], module: './prive/coffre-compte-atelier3d.js', migrer: 'migrerCompteAtelier3d' },
    ].filter(({ fichiers }) => fichiers.some(fichier => existsSync(fichier)));
    const { repriseDispositionNecessaire } = charger('./prive/disposition-coffre.js');
    const reprendreDisposition = repriseDispositionNecessaire(volume, disposition, sauvegardes);
    if (reprendreDisposition || compteAncien || reprises.length || existsSync(catalogueSources) || existsSync(mentions)) {
      diagnostic.evenement('migration_application');
    }
    if (reprendreDisposition) {
      const exclusif = reserverVolume(volume, true);
      try {
        const { creerCoffre } = charger('./prive/coffre.js');
        creerStockage({ dossierDonnees: volume, fichierDefaut: join(RACINE, 'data', 'disposition.defaut.json'),
          coffre: creerCoffre({ dossier: volume, env, lectureStricte: true }) });
      } finally { exclusif.close(); }
    }
    if (existsSync(catalogueSources)) {
      try {
        const exclusif = reserverVolume(volume, true);
        try {
          const { reprendreConnecteurs } = charger('./prive/coffre-connecteurs.js');
          const { creerCoffre } = charger('./prive/coffre.js');
          const nombre = reprendreConnecteurs(volume, creerCoffre({ dossier: volume, env, lectureStricte: true }));
          diagnostic.evenement(nombre ? 'migration_connecteurs_verifies' : 'migration_connecteurs_absents');
        } finally { exclusif.close(); }
      } catch {
        signalerMigration();
      }
    }
    if (existsSync(mentions)) {
      repriseMentionsTentee = true;
      try {
        const exclusif = reserverVolume(volume, true);
        try {
          const { creerCoffre } = charger('./prive/coffre.js');
          creerMentions(volume, { coffre: creerCoffre({ dossier: volume, env, lectureStricte: true }), journal: signalerMigration });
        } finally { exclusif.close(); }
      } catch {
        signalerMigration();
      }
    }
    if (compteAncien || reprises.length) {
      let exclusif;
      try {
        exclusif = reserverVolume(volume, true);
        const { creerCoffre } = charger('./prive/coffre.js');
        const ouvrir = () => creerCoffre({ dossier: volume, env, lectureStricte: true });
        if (compteAncien) {
          const repris = charger('./prive/compte-coffre.js').migrerCompteAdmin(volume, ouvrir);
          diagnostic.evenement(repris ? 'migration_reprise_verifiee' : 'migration_reprise_ignoree');
        }
        for (const reprise of reprises) {
          try {
            const repris = charger(reprise.module)[reprise.migrer](volume, ouvrir, reprise.options);
            diagnostic.evenement(repris ? 'migration_reprise_verifiee' :
              reprise.migrer === 'migrerCompteAtelier3d' ? 'migration_atelier_ignoree' : 'migration_reprise_ignoree');
          } catch { signalerMigration(); }
        }
      } catch {
        if (compteAncien) throw new Error('Reprise du compte interrompue. Vérifiez le coffre et le volume.');
        signalerMigration();
      } finally { exclusif?.close(); }
    }
    diagnostic.evenement(migrationDegradee ? 'migration_degradee' : 'migration_terminee');
    diagnostic.phase('volume');
    const verrou = reserverVolume(volume);
    process.once('exit', () => verrou.close());
    diagnostic.evenement('volume_verrouille');
  }
  if (role === 'public') diagnostic.evenement('volume_lecture_seule');
  diagnostic.phase('application');
  const app = creerApplication({ env, reprendreMentions: !repriseMentionsTentee, reprendreConnecteurs: false,
    diagnosticDemarrage: diagnostic });
  if (app.auth) diagnostic.evenement(app.auth.configure() ? 'administrateur_configure' : 'installation_attendue');
  let arretEnCours = false;
  const arret = async (statut = 0) => {
    if (arretEnCours) return;
    arretEnCours = true;
    // Même ordre que `fermer()` ; filet de sécurité avant le SIGKILL de Docker (10 s).
    diagnostic.evenement('arret_demande');
    const limite = setTimeout(() => {
      diagnostic.evenement('arret_delai');
      process.exit(statut || 1);
    }, 9_000);
    limite.unref();
    try {
      await app.fermer({ ecoutes: [app.publique, app.admin] });
      diagnostic.evenement('arret_termine');
    } catch {
      diagnostic.evenement('arret_echec');
      statut ||= 1;
    } finally { clearTimeout(limite); }
    process.exit(statut);
  };
  const ecouter = (serveur, port, hote, evenement) => {
    serveur?.once('error', () => {
      if (arretEnCours) return;
      diagnostic.phase('ecoute');
      diagnostic.echec();
      void arret(1);
    });
    serveur?.listen(port, hote, () => diagnostic.evenement(evenement));
  };
  diagnostic.phase('ecoute');
  diagnostic.evenement('ecoute_attendue');
  ecouter(app.publique, portPublic, hotePublic, 'public_disponible');
  ecouter(app.admin, portAdmin, hoteAdmin, 'admin_disponible');
  process.on('SIGTERM', () => arret()); process.on('SIGINT', () => arret());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const diagnostic = creerJournalDemarrage(process.env, undefined, { version: paquet.version });
  // Une erreur non rattrapée (ou une promesse rejetée sans traitement) devient un événement structuré et expurgé,
  // au lieu de la pile brute de Node ; le processus s'arrête comme avant et Docker le relance.
  process.on('uncaughtException', (erreur) => {
    diagnostic.inattendue(erreur);
    process.exit(1);
  });
  try { demarrerDirectement(process.env, diagnostic); void surveillerMemoire(diagnostic); }
  catch (erreur) {
    diagnostic.echec(erreur);
    process.exitCode = 1;
  }
}
