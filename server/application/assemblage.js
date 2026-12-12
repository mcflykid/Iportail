import { creerContributionsModules } from '../contributions-modules.js';
// Assemblage (#811) : construction des services privés et publics, une seule fois, puis remise aux briques par l’objet `app`.
import { creerJournalDemarrage, creerJournalWidgets } from '../journal-technique.js';
import { cheminsDonnees, dossierDonneesConfigure, verifierRangementDemarrage } from '../chemins-donnees.js';
import { creerModules, creerModule, creerProprietaireRoute, dossiersInterfaces, interfacesDesModules, lireManifestesModules, manifestesReserves, widgetsDesModules } from '../prive/modules.js';
import { creerCatalogueApps, empreinteDossierSync, lireDistribution, lireEtatCatalogue, versionAuMoins } from '../prive/catalogue-apps.js';
import { creerJournalConnexions, decrireConnexion } from '../prive/journal-connexions.js';
import { detailConnexion } from '../prive/alertes-securite.js';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { etatSmartProcessus } from '../smart/routes.js';
import { repondreJson, repondreErreur, creerLimiteur } from '../securite.js';
import { creerStatique, empreinteDossiers } from '../statique.js';
import { creerVersionsIcones } from '../versions-icones.js';
import { ICONES_APPS, cheminSecoursApp, ICONES_RETIREES } from '../../web/public/icones-apps.js';
import { creerStockage, projectionPublique, conteneursAttendus } from '../disposition.js';
import { creerAuth } from '../auth.js';
import { creerSuiviServices } from '../supervision/services.js';
import { choixNotification, entreeAuCentre } from '../supervision/centre-notifications.js';
import { creerEcheances } from '../supervision/echeances.js';
import { creerLecteurMediasPrives, creerMedias } from '../medias/index.js';
import { creerSources } from '../sources/index.js';
import { reprendreSources } from '../sources/commun.js';
import { fuseauRegional, jourCivil } from '../../web/public/region.js';
import { creerMentions } from '../mentions.js';
import { creerDecouverteConteneurs } from '../prive/decouverte-conteneurs.js';
import { creerSalonsDiscord } from '../supervision/webhooks.js';
import { mesurerAvecFreebox } from '../supervision/freebox.js';
import { creerLecteurActiviteBilan } from '../supervision/bilan.js';
import paquet from '../../package.json' with { type: 'json' };
import { creerReponseRecherche } from '../recherche-routes.js';
import { creerSourcesVisiteur } from '../vitrine.js';
import { creerAccesLocal } from './acces-local.js';

const charger = createRequire(import.meta.url);
const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const iconesLivrees = creerVersionsIcones(join(RACINE, 'assets'));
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

export function assembler(opts = {}) {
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
  } = role === 'public' ? {} : charger('../prive/demarrage.js');
  const diagnostic = opts.diagnosticDemarrage ?? creerJournalDemarrage({ ...env, ROLE: roleDemande }, opts.journal, { version: versionExecution });
  // Les messages libres d'Iportail passent par le journal technique : identifiant stable, niveau et valeurs expurgées.
  const journal = opts.journal || ((message) => diagnostic.message(message));
  const tracerWidget = creerJournalWidgets({ detail: env.IPORTAIL_LOG_DETAIL === '1', journal,
    diagnostic: opts.diagnosticDemarrage ? diagnostic : null });
  const chemins = cheminsDonnees(dossierDonnees);
  if (role !== 'public') mkdirSync(dossierDonnees, { recursive: true, mode: 0o700 });
  const suiviQuotas = role === 'public' ? null : charger('../prive/quota-module.js').creerSuiviQuotas(dossierDonnees, {
    env, journal, producteursControles: ['actualites', 'atelier3d'],
  });

  const racineModules = opts.racineModules ?? join(RACINE, 'modules');
  const smart = opts.smart ?? etatSmartProcessus(env);
  // Collection immuable de l’image : les modules optionnels n’y sont chargés qu’une fois installés (état dans le volume de données).
  const racineDistribution = opts.racineDistribution ?? join(RACINE, 'distribution');
  const empreinteWeb = empreinteDossiers([join(RACINE, 'web', 'public'), join(RACINE, 'web', 'admin'), ...dossiersInterfaces(racineModules)]);
  // Coffre de clés : adresses et clés saisies dans l'interface, chiffrées dans le dossier de données (jamais dans le rôle public).
  const camerasEmbarquees = ['prive', 'tout'].includes(role);
  const camerasConfigurees = camerasEmbarquees ? nomsCameras(env, { inclureReserves: true }) : [];
  const portabiliteCoffre = role !== 'public' && charger('../prive/coffre-portable.js');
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
  // Chemins réservés par le champ « routes » des manifestes, y compris ceux livrés avec l’image dont le dossier a été retiré.
  const proprietaireRoute = creerProprietaireRoute(manifestesReserves(), lireManifestesModules(join(RACINE, 'modules')), manifestes, manifestesDistribues);
  const envSources = coffre ? creerEnvironnementPrive(env, coffre) : env;
  let modeCompteAtelier3d;
  if (coffre) {
    try {
      const { etatDissociation } = charger('../stockage/dissociation-atelier3d.js');
      modeCompteAtelier3d = etatDissociation(dossierDonnees);
    } catch { modeCompteAtelier3d = 'invalide'; }
  }
  const compteDansCoffre = coffre && (modeCompteAtelier3d === 'associe-coffre' ||
    (!['associe-fichier', 'invalide'].includes(modeCompteAtelier3d) && !existsSync(chemins.atelierCompte)));
  // Outils remis aux apps selon leurs permissions (server/prive/outils-modules.js). Les accès propres à une app que le socle
  // garde encore (étape 6 de l’étude) passent par `services`, chacun réservé à son app.
  const lireJeuConsole = (nom, cle) => privees?.lireJeuConsole?.(nom, cle) ?? null;
  const ficheJeu = () => charger('../prive/consoles-route.js').creerRouteJeuConsole('xbox', lireJeuConsole);
  const secretMonte = cle => new Map([[cle, () => charger('../medias/secret.js').lireSecret(envSources[cle], env[cle + '_FILE'])]]);
  const contexteModules = { racine: racineModules, coffre, env, dossierDonnees, journal, versionWeb, versionPortail: paquet.version,
    instanceActive: (id, instance) => modules.get(id) === instance,
    notifier: ({ module, type, detail }) => supervision?.notifierModule(module, type, detail) ?? false,
    lireValeurPrivee: (cle) => envSources[cle],
    secretsMontes: new Map([['airvpn', secretMonte('GLUETUN_API_KEY')], ['musique', secretMonte('PLEX_TOKEN')]]),
    pilotesLecture: new Map([['xbox', ficheJeu]]),
    lectures: { meteo: async (choix) => (await ouvrirMeteo())?.lire(choix),
      ...(role !== 'public' && { serveur: () => suiviServices?.lire().services }) },
    services: {
      meteo: { demarrerVigilance: () => charger('../supervision/vigilance.js').surveillerVigilance({
        lire: async () => (await ouvrirMeteo())?.lireVigilance(), fichier: chemins.supervision,
        reglages: () => stockage.lire().reglages, horloge: opts.horlogeSupervision, journal, noterDiscord,
      }) },
      hp: { adresseImprimante: () => env.HP_DESKJET_URL || env.IMPRIMANTE_URL,
        lireHistorique: () => charger('../prive/sources/ipp.js').lireHistoriqueEncre(chemins.imprimanteEncre) },
      synology: { adresseDsm: env.SYNOLOGY_DSM_URL, adresseNas: env.SYNOLOGY_URL },
      actualites: { preparerMoteur: async () => {
        const { persistanceActualites } = charger('../prive/persistance-actualites.js');
        const quota = suiviQuotas.pour('actualites');
        await quota.actualiser();
        return { ...opts.actualites, persistance: persistanceActualites(dossierDonnees, coffre, quota), journal };
      } },
      airvpn: { accesAirvpn: {
        lireCle: () => coffre?.lire('AIRVPN_API_KEY'),
        etatCle: () => ({ presente: coffre?.existe('AIRVPN_API_KEY') === true, revision: coffre?.version('AIRVPN_API_KEY') ?? 0 }),
        lireAppareil: () => coffre?.lire('AIRVPN_APPAREIL'),
        autoriserOrigineGluetun: origine => charger('../prive/sources/destinations.js').origineAutorisee(
          env, 'GLUETUN_URL', origine, undefined, coffre?.origineImportee?.('GLUETUN_URL')),
      } },
      // App Notifications : accès au centre, résolu à la requête (la supervision est créée après le registre).
      notifications: { accesNotifications: {
        lireHistorique: () => supervision.lireHistorique(),
        marquerLues: (ids) => supervision.marquerLues(ids),
        effacerHistorique: (ids) => supervision.effacerHistorique(ids),
        mettreEnPause: (source, duree) => supervision.mettreEnPause(source, duree),
        reprendre: (source) => supervision.reprendre(source),
      } },
      atelier3d: { journalAtelier: diagnostic.atelier, optionsAtelier: {
        cheminExecutables: process.env.PATH, python: env.ATELIER3D_PYTHON, commandesActives: env.ATELIER3D_COMMANDES === '1',
        detail: env.IPORTAIL_LOG_DETAIL === '1',
      },
        quotaAtelier: suiviQuotas?.pour('atelier3d'),
        importerNotificationsAtelier: (evenements) => supervision.importerNotificationsAtelier(evenements),
        installationLocale: role === 'public' ? undefined : charger('../prive/installation-modules.js').creerInstallationAtelier(dossierDonnees, env, coffre),
        coffreAtelier3d: coffre?.materielAtelier3d,
        coffreCompteAtelier3d: compteDansCoffre ? coffre?.compteAtelier3d : null,
        coffreFilaments: coffre?.fichesFilament },
      // Consoles : fiche d’un jeu par les sources privées, créées plus bas.
      xbox: { lireJeuConsole }, playstation: { lireJeuConsole },
    } };
  const modules = creerModules({ ...contexteModules, manifestes, publicSeulement: role === 'public',
    desactives: new Set(etatCatalogue.desactives) });
  const catalogueApps = role === 'public' ? null : creerCatalogueApps({ dossierDonnees, racineModules, racineDistribution, env, journal,
    versionPortail: paquet.version, modules, coffre, manifestes, etatInitial: etatCatalogue, distribution: distribues, manifestesDistribues,
    lireEtatStockage: suiviQuotas.lireEtat,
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
  // Accès local : modes sans mot de passe, proxy de confiance, HTTPS (server/application/acces-local.js).
  const accesLocal = creerAccesLocal({ env, role, roleDemande, journal, chemins, diagnostic, opts });
  const { cookieSecurise, hotesAdmin, relaisAdminRequis, relaisAdmin, sansAuth, boucleLocale, connexionDirecteLocale,
    connexionLocale, fichierOuvert, essaiLocal, modeLocalPermis, choixVisiteurLocal, accesLocalSansMotDePasse, proxyFiable,
    autorises, installationSurHttps, production, codeDansFichier } = accesLocal;
  const auth = role === 'public' ? null : creerAuth({ dossierDonnees, coffre, journal,
    diagnosticInstallation: opts.diagnosticDemarrage ? etat => etat === 'code_retrait_echec' && diagnostic.evenement('installation_code_retrait_echec') : null,
    annoncerCode: diagnostic.codeInstallation ? (code, expire) => diagnostic.codeInstallation(code, expire) : null,
    exiger2fa: production || env.EXIGER_2FA !== '0', secure: cookieSecurise, codeDansFichier });
  const sourcesMeteo = new WeakMap();
  function ouvrirMeteo() {
    const module = modules.get('meteo');
    if (!module?.chargerSources || !module.permissions.includes('internet')) return null;
    if (!sourcesMeteo.has(module)) {
      const sources = module.chargerSources().then(({ creerSources }) => {
        const { transport } = charger('../prive/outils-modules.js').creerOutils('meteo', module, contexteModules);
        const appeler = opts.appelerMeteo || opts.appelerHttp || ((url, options) => transport(url)(url, options));
        let lecteurAir;
        const lireAir = async (position) => {
          lecteurAir ??= import('../sources/qualite-air.js')
            .then(({ creerQualiteAir }) => creerQualiteAir({ appeler: opts.appelerMeteo || opts.appelerHttp }));
          return (await lecteurAir)(position);
        };
        return creerSources({ lireDisposition: () => stockage.lire(), journal, appeler, lireAir,
          vigilance: role === 'public' ? null : { cle: env.METEO_FRANCE_VIGILANCE_API_KEY, jeton: env.METEO_FRANCE_VIGILANCE_TOKEN,
            departement: env.VIGILANCE_DEPARTEMENT, zone: env.VIGILANCE_ZONE, nuts: env.VIGILANCE_NUTS, horloge: opts.horlogeSupervision } });
      });
      sourcesMeteo.set(module, sources);
    }
    return sourcesMeteo.get(module);
  }
  const lireMentions = creerMentions(dossierDonnees, { journalActif: Boolean(auth), journal,
    coffre: opts.reprendreMentions === false ? null : coffre,
  });
  const licencePolices = readFileSync(join(RACINE, 'assets', 'polices', 'LICENSE'), 'utf8');
  const medias = opts.medias || creerMedias({ env, journal });
  const lireMediasPrives = coffre && creerLecteurMediasPrives(envSources, journal);
  // Données privées : instanciées seulement hors du rôle public (le public n'a ni clés ni accès aux services).
  const acces = coffre ? creerAcces({ coffre, env }) : null;
  if (coffre) {
    const { reprendreAccesServeur } = charger('../prive/reprendre-acces.js');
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
  const sourcesWidgetsPrives = coffre && (opts.sources || creerSources({ env: envSources, journal, lireFuseau,
    fichierImagesClassement: join(dirname(chemins.coffre), 'widget-images.json'), observerIntegration: diagnostic.integration }));
  const visiteur = creerSourcesVisiteur({ lireDisposition: () => stockage.lire(), projeter: dispositionPublique, medias, mediasCoffre: lireMediasPrives, sources, sourcesCoffre: sourcesWidgetsPrives });
  if (!opts.sources) (sourcesWidgetsPrives ?? sources).prechauffer({ synology: role !== 'public' });
  let activite = null;
  const privees = role === 'public' ? null : (opts.sourcesPrivees || creerSourcesPrivees({
    env, journal, coffre, dossierDonnees, appelerHttp: opts.appelerSourcesPrivees, observerIntegration: diagnostic.integration, diagnosticDemarrage: diagnostic, releverLampes: (lampes, date) => activite?.releverTableaux({ lampes }, date),
    lireFriseLampes: (fin) => activite?.lireFriseLampes(fin), lireDisposition: () => stockage.lire(),
  }));
  // Le rôle public ne charge ni le moteur de flux ni son stockage.
  const ouvrirActualites = () => modules.get('actualites')?.ouvrirActualites?.() ?? Promise.resolve(null);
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
  let fichiers = null;
  const explorateur = modules.get('fichiers');
  if (explorateur?.creerFichiers) {
    const { creerEspaceDocuments, etatsDocuments } = charger('../prive/espace-documents.js');
    const documents = creerEspaceDocuments({ racine: env.FICHIERS_RACINE, dossierDonnees, journal,
      limiteEnvoi: Number(env.FICHIERS_ENVOI_MAX) || undefined,
      quotaOctets: env.FICHIERS_QUOTA_OCTETS === undefined ? undefined : Number(env.FICHIERS_QUOTA_OCTETS),
      reserveOctets: env.FICHIERS_RESERVE_OCTETS === undefined ? undefined : Number(env.FICHIERS_RESERVE_OCTETS) });
    if (documents) {
      const etats = etatsDocuments(dossierDonnees, { reglages: existsSync(chemins.fichiersReglages) ? null : coffre,
        partages: existsSync(chemins.fichiersPartages) ? null : coffre });
      fichiers = explorateur.creerFichiers({ documents, reglages: etats.reglages, surChemin: (a, n) => partages?.suivre(a, n) });
      partages = explorateur.creerPartages({ etat: etats.partages, fichiers, journal });
    }
  }
  // Adresse publique du portail (pour afficher le lien complet à envoyer). Facultatif ; jamais utilisée pour appeler quoi que ce soit.
  const urlPubliquePartage = (() => { try { const u = new URL(env.PARTAGE_URL_PUBLIQUE ?? ''); return ['https:', 'http:'].includes(u.protocol) ? u.origin : ''; } catch { return ''; } })();
  if (role !== 'public') {
    try { activite = creerActivite({ env: envSources, fichierSupervision: chemins.supervision, fichierAllumage: chemins.maisonAllumage, journal }); }
    catch { journal('[activite] configuration indisponible'); }
  }
  const supervision = role === 'public' ? null : creerCycleSupervision({
    contributionsModules: () => creerContributionsModules(modules, [...modules.keys()]),
    env, envSources, cameras, dossierDonnees, destinations, journal, appeler: opts.appelerSupervision,
    horloge: opts.horlogeSupervision,
    complementBilan: () => [...modules.values()].find(m => typeof m.complementBilan === 'function')?.complementBilan(),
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
  const reseau = privees && creerInventaireReseau({
    fichier: chemins.supervision, coffre,
    lireSources: () => privees.lireTopologieNatif?.(), reglages: () => stockage.lire().reglages, noterDiscord,
    horloge: opts.horlogeSupervision, journal,
  });
  const annoncesLan = auth && (opts.annoncesLan || creerEcouteAnnonces());
  // Journal des connexions : non effaçable, chaîné, ancré dans le coffre (voir server/prive/journal-connexions.js).
  const connexions = auth && creerJournalConnexions(chemins.journalConnexions, { ancre: coffre.journalConnexions });

  const pageAncienLien = Buffer.from(iconesLivrees.reecrire(readFileSync(join(RACINE, 'web', 'public', 'ancien-lien.html'), 'utf8'), '.html', 'ancien-lien.html'));
  const hoteNonce = (env.CLOUDFLARE_JSD_HOST || '').trim().toLowerCase();
  const servirWeb = creerStatique(join(RACINE, 'web', 'public'), { version: versionWeb, hoteNonce, compression: true, transformer: iconesLivrees.reecrire });
  const servirAdminWeb = creerStatique(join(RACINE, 'web', 'admin'), { version: versionWeb, cache: 'no-store', hoteNonce, transformer: iconesLivrees.reecrire });
  // Fonds d'écran ajoutés par le propriétaire : dossier `fonds/` des données (créé par l'administration, lu aussi par le rôle public).
  const dossierFonds = chemins.fonds;
  if (role !== 'public') mkdirSync(dossierFonds, { recursive: true, mode: 0o700 });
  const servirFonds = (req, res, rel) => { let s; try { s = creerStatique(role === 'public' ? cheminsDonnees(dossierDonnees).fonds : dossierFonds, { cache: 'public, max-age=86400' }); } catch { return repondreErreur(res, 404); } return s(req, res, rel); };
  const servirAssets = creerStatique(join(RACINE, 'assets'), { cache: 'public, max-age=86400' });

  function dispositionPublique(disposition) {
    const modulesActifs = applicationsPubliques();
    return { ...projectionPublique(disposition, new Set(modulesActifs), manifestes), modulesActifs, contributionsModules: creerContributionsModules(modules, modulesActifs, { role: 'public' }), interfacesModules: interfacesDesModules(modules, modulesActifs), widgetsModules: widgetsDesModules(manifestes, modulesActifs) };
  }

  const repondreRecherche = creerReponseRecherche({ modules, journal, repondreJson, repondreErreur,
    lireAppsMasquees: () => stockage.lire().reglages.recherche?.appsMasquees });

  // Dépendances remises aux briques (#811). Les valeurs paresseuses sont lues à chaque accès.
  return {
    ACCES, ErreurSessionXbox, LIBELLES_CAUSES, TYPE_NOTIFICATION_RESEAU, acces, accesLocalSansMotDePasse, alerter, annoncesLan,
      appleTv, applicationsPubliques, auth, autorises, avecAppsServices, boucleLocale, boutique, calendrierPortail, cameras,
      canalVersion, catalogueApps, causeLumiere, chemins, choixVisiteurLocal, coffrePortable, compterEchec,
      connexionDirecteLocale, connexionLocale, connexions, cookieSecurise, decouverteConteneurs, diagnostic,
      dispositionPublique, dossierDonnees, echeances, env, essaiLocal, etatLumiereActuel, fichierOuvert, fichiers,
      freeboxPlayer, homekit, hotesAdmin, iconesLivrees, iconesPortail, identifiantMaison, installationSurHttps, journal,
      licencePolices, limiteurBoutique, lireMachines, lireMediasPrives, lireMentions, manifestes, modeLocalPermis,
      modules, modulesAccessibles, nomConteneurDetailValide, noterDiscord, notifieur, opts, ouvrirActualites, pageAncienLien,
      periodeCalendrier, portabiliteCoffre, presenterAppleTvCompanion, privees, production, proprietaireRoute, proxyFiable,
      reglagesAiDot, relaisAdmin, relaisAdminRequis, repondreRecherche, reseau, role, roleDemande, salonsDiscord, sansAppStore,
      sansAuth, servirAdminWeb, servirAssets, servirFonds, servirWeb, smart, sources, sourcesWidgetsPrives, spectateursCamera,
      stockage, suiviQuotas, suiviServices, supervision, texteAppareil, texteAppleTvValide, toucheAppleTvValide, tracerWidget,
      urlPubliquePartage, versionExecution, versionWeb, visiteur,
    get activite() { return activite; },
    get partages() { return partages; },
    get ouvertPersistant() { return accesLocal.ouvertPersistant; },
    set ouvertPersistant(valeur) { accesLocal.ouvertPersistant = valeur; },
  };
}
