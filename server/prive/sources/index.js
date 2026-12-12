import { diagnosticPanneWidget } from '../../journal-technique.js';
import { creerEnvironnementPrive } from '../acces.js';
import { creerActualites, DEMO_ACTUALITES } from './actualites.js';
import { APPAREILS_ACTIVITE } from './activite-tableaux.js';
import { creerAvatars } from './avatars.js';
import { creerTransportConsoles } from './consoles-transport.js';
import { creerScenes } from './scenes.js';
import { APPAREILS_RICHES, presenterAppareil, texteAppareil } from './appareils-riches.js';
import { creerEnedis, creerPlanificateurEnedis, demoEnedis } from './enedis.js';
import { construireReseau, lireCommutateurNetgear, profilsReseau } from './reseau-topologie.js';
import { creerLecteurDsm, creerLecteurInterfacesDsm } from './synology-native.js';
import { presenterReseau, DEMO_RESEAU } from './reseau-natif.js';
import { creerCarteNexus, lireCarteSynology, lireCarteFreebox, demoServeur } from './serveurs.js';
import { creerCamera, nomsCameras } from './camera.js';
import { creerAutorisationFreebox, creerLecteurFreeboxNatif } from './freebox-native.js';
import { creerAppleTvNative } from './appletv-native.js';
import { creerPlayStationNative } from './playstation-native.js';
import { persistanceEncre } from '../outils-modules.js';
import { creerLecteurPython, creerPlayStationPsnawp } from './playstation-psnawp.js';
import { creerAutorisationXbox, creerXboxNatif, ErreurSessionXbox } from './xbox-native.js';
import { creerImprimanteIPP } from './ipp.js';
import { creerHue, appairerHue } from './hue.js';
import { creerEnergieMaison, identifiantMaison } from './energie-maison.js';
import { creerAiDot } from './aidot.js';
import { configurationAiDot } from './aidot-reglages.js';
import { creerLumieres, commanderLumiere, DEMO_LUMIERES, lampesPourEnergie } from './lumieres.js';
import { nomsEtatsDocker, creerFichesConteneurs, creerConteneurs, creerInventaireSupervision, creerListeDocker, creerProxyDockerPartage } from './docker.js';
import { sonderSmbSynology } from '../../supervision/synology.js';
import { creerLecteurInfrastructure, creerLecteurSynologySupervision, creerLecteurDockhandSupervision, DEMO_INFRASTRUCTURE } from './infrastructure.js';
import { comparerSorties, creerLecteurServiceRiche, demoServiceRiche, sonarrRadarrDemo } from './services-riches.js';
import { CADENCES, cadenceService } from '../../../web/public/cadences-sources.js';
import { cacheSource, decalerJour, jourParis, reprendreSources } from '../../sources/commun.js';
import { SERVICES_RICHES } from '../../../web/public/services-modele.js';
import { creerLecteurService } from './services.js';
import { creerSondesAppareils } from './appareils.js';
import { DEMO_FREEBOX } from './freebox.js';

export const DEMO_CONTENEURS = [
  ['plex', 8.2, 2.1, 1_200_000, 80_000],
  ['kavita', 0.4, 0.3, 6_400, 2_100],
  ['tautulli', 0.2, 0.2, 1_400, 800],
  ['gluetun', 0.6, 0.1, 930_000, 170_000],
  ['qbittorrent', 3.5, 0.9, 900_000, 150_000],
  ['cross-seed', 0.1, 0.2, 3_200, 1_100],
  ['prowlarr', 0.3, 0.2, 2_100, 1_400],
  ['sonarr', 1.1, 0.4, 9_600, 3_200],
  ['radarr', 0.9, 0.4, 7_800, 2_500],
  ['seerr', 0.3, 0.3, 1_800, 1_100],
  ['profilarr', 0.2, 0.2, 900, 400],
  ['agregarr', 0.3, 0.3, 5_600, 1_800],
  ['posterizarr', null, null, null, null],
  ['portail', 0.1, 0.1, 2_200, 5_000],
].map(([nom, cpu, memGo, rx, tx]) => ({
  nom,
  etat: cpu === null ? 'exited' : 'running',
  sante: cpu === null ? 'aucune' : 'healthy',
  cpu,
  memoire: memGo === null ? null : Math.round(memGo * 1024 ** 3),
  limiteMemoire: Math.round(4 * 1024 ** 3),
  rx, tx, rxTotal: rx === null ? null : rx * 18_500, txTotal: tx === null ? null : tx * 23_000,
}));

const DEMO_SERVICES = {
  freebox: DEMO_FREEBOX,
  imprimante: [['État', 'Au repos'], ['Encre N.', 50, '%'], ['Encre coul', 40, '%'], ['Connexion', 'En ligne']],
  playstation: [['Niveau', 309], ['Or', 184], ['Argent', 537], ['Bronze', 2320], ['Statut', 'En ligne'], ['En cours', 'Course de démonstration'],
    ['Pseudo', 'Joueur de démo'], ['Dern. conn', '2026-11-24T17:30:00Z']],
  xbox: [['Gamerscore', 50880], ['Amis', 12], ['Abonnés', 18], ['Abonnem.', 9], ['Statut', 'En jeu'], ['En cours', 'Exploration de démonstration'], ['Pseudo', 'Joueur de démo']],
  appletv: [['Lecture', '—'], ['État', 'Allumée'], ['App', 'Vidéo de démonstration']],
  plex: [['Albums', 1240], ['Films', 862], ['Séries', 214]],
  kavita: [['Séries', 318], ['Fichiers', 4120]],
  tautulli: [['En lecture', 2], ['Direct', 1], ['Transcodage', 1], ['Débit', 2_900_000, 'o/s']],
  gluetun: [['IP publique', '203.0.113.11'], ['Région', 'Hollande-Septentrionale'], ['Pays', 'Pays-Bas'], ['Port ouvert', 42001]],
  qbittorrent: [['En téléchargement', 5], ['Réception', 12_400_000, 'o/s'], ['En partage', 18], ['Envoi', 1_800_000, 'o/s']],
  prowlarr: [['Captures', 1149], ['Requêtes', 1850], ['Captures échouées', 21], ['Demandes échouées', 6]],
  ...sonarrRadarrDemo,
  seerr: [['En attente', 2], ['Validées', 41], ['Complétées', 38]],
  posterizarr: [['Affiches', 1072], ['Saisons', 640]],
  ...DEMO_INFRASTRUCTURE,
};

// Téléchargements d'exemple (mode démonstration) : de quoi voir les barres et la pagination du grand widget.
const DEMO_TELECHARGEMENTS = Array.from({ length: 14 }, (_, i) => ({
  nom: ['Film.Exemple.2026.1080p.WEB.x265', 'Serie.Exemple.S02E05.720p', 'Album.Exemple.FLAC', 'Documentaire.Nature.4K.HDR', 'Serie.Exemple.S02E06.720p', 'Concert.Live.2025.1080p', 'Film.Classique.1964.REMASTERED',
    'Saison.Complete.Exemple.S01', 'Livre.Audio.Exemple', 'Film.Animation.2026.1080p', 'Serie.Exemple.S03E01.1080p', 'Jeu.Exemple.Edition.Collector', 'Album.Exemple.2.FLAC', 'Documentaire.Espace.1080p'][i],
  progression: Math.max(2, 96 - i * 7), debit: i < 5 ? 3_500_000 - i * 600_000 : 0, etat: i < 5 ? 'telechargement' : i < 9 ? 'attente' : 'pause',
}));

const DEMO_LECTURES = [
  { titre: 'Film Exemple (2026)', serie: '', progression: 68, etat: 'lecture', mode: 'direct', resolution: '1080p', utilisateur: 'Moi' },
  { titre: 'Épisode 5 · Le retour', serie: 'Série Exemple', progression: 23, etat: 'lecture', mode: 'transcodage', resolution: '720p', utilisateur: 'Invité' },
  { titre: 'Documentaire Nature', serie: '', progression: 91, etat: 'pause', mode: 'direct', resolution: '4K', utilisateur: 'Moi' },
  ...Array.from({ length: 9 }, (_, i) => ({ titre: `Épisode ${i + 1} · Exemple`, serie: 'Autre série', progression: 10 + i * 9, etat: 'lecture', mode: 'direct', resolution: '1080p', utilisateur: 'Famille' })),
];

function presenterService(nom, mesures, demo, avatarDemo = null) {
  const { valeurs: lignes, telechargementsActifs, liste, sessions, transfert, historique } = Array.isArray(mesures) ? { valeurs: mesures } : mesures;
  const consoleJeu = nom === 'xbox' || nom === 'playstation';
  const image = (champ) => {
    const id = lignes.find(([libelle]) => libelle === champ)?.[1];
    return typeof id === 'string' && /^[a-f0-9]{24}$/.test(id) ? id : null;
  };
  const imageId = consoleJeu ? avatarDemo ?? image('Avatar') : null;
  const pochetteId = consoleJeu ? image('Pochette') : null;
  const pseudo = consoleJeu ? texteAppareil(lignes.find(([libelle]) => libelle === 'Pseudo')?.[1]) : null;
  const appareil = APPAREILS_RICHES.includes(nom)
    ? presenterAppareil(nom, lignes.filter(([libelle]) => !['Avatar', 'Pochette', 'Pseudo'].includes(libelle))) : null;
  const valeurs = (appareil?.valeurs ?? lignes).map(([libelle, valeur, unite]) => ({ libelle, valeur, ...(unite ? { unite } : {}) }));
  const torrents = nom === 'qbittorrent' ? (demo ? DEMO_TELECHARGEMENTS : liste) : undefined;
  return { demo, nom, etat: 'ok', valeurs, ...(nom === 'freebox' && historique ? { historique } : {}), ...(imageId ? { imageId } : {}),
    ...(pochetteId ? { pochetteId } : {}), ...(pseudo ? { pseudo } : {}), ...(appareil ? { limites: appareil.limites } : {}),
    ...(telechargementsActifs === undefined ? {} : { telechargementsActifs }), ...(torrents ? { torrents } : {}),
    ...(nom === 'qbittorrent' && (demo || transfert) ? { transfert: demo ? { ratio: 1.35, restant: 245 } : transfert } : {}),
    ...(nom === 'tautulli' ? { sessions: demo ? DEMO_LECTURES : (sessions || []) } : {}) };
}

function memoriser(charger, duree, journaliser, { ageMax, observer, delaiPartiel,
  projeterErreur = (erreur) => erreur instanceof ErreurSessionXbox ? erreur : null } = {}) {
  return charger && cacheSource(charger, journaliser, {
    duree, ageMax, observer, delaiPartiel,
    erreurPublique: (erreur) => projeterErreur(erreur) ?? Object.assign(new Error('Source privée indisponible'), { statut: 503 }),
  });
}

export function creerSourcesPrivees({ env: envBrut = process.env, journal = console.log, observerIntegration,
  diagnosticDemarrage, appelerHttp, appelerDocker, coffre = null, releverLampes, lireFriseLampes, dossierDonnees,
  executerPlayStation, horlogeDsm = Date.now, lireDisposition } = {}) {
  reprendreSources();
  const observer = nom => (etat, cause) => observerIntegration?.(nom, etat, cause);
  // Les valeurs du coffre (saisies dans l'interface) passent avant le .env ; elles sont relues à chaque changement, sans redémarrage.
  const env = creerEnvironnementPrive(envBrut, coffre);
  const proxyDocker = !appelerDocker && env.DOCKER_SOCKET && env.DOCKER_PROXY_PARTAGE === '1'
    ? creerProxyDockerPartage(env.DOCKER_SOCKET, journal) : null;
  appelerDocker ??= proxyDocker?.appeler;
  const inventaire = creerInventaireSupervision(env.DOCKER_SOCKET, appelerDocker);
  const listeDocker = creerListeDocker(env.DOCKER_SOCKET, appelerDocker);
  const fichesConteneurs = creerFichesConteneurs(env.DOCKER_SOCKET, appelerDocker, Date.now, listeDocker, { journal });
  const resumeConteneurs = memoriser(fichesConteneurs.resume, CADENCES.docker, () => journal('Résumé Docker indisponible'), { observer: observer('docker') });
  const conteneurs = memoriser(creerConteneurs(env.DOCKER_SOCKET, appelerDocker, listeDocker), CADENCES.docker,
    () => journal('Source privée Docker indisponible'));
  const appelerNatif = appelerHttp ?? fetch;
  // Consoles : hôtes Sony et Microsoft prévus, adresses publiques vérifiées, aucune redirection suivie (#877).
  const appelerConsoles = appelerHttp ?? creerTransportConsoles();
  const avatars = creerAvatars(appelerConsoles, Date.now, journal);
  let actualites;
  function lireActualites() {
    const version = coffre?.version() ?? 0;
    if (actualites?.version !== version) {
      actualites = { version, lire: creerActualites(env, appelerNatif) };
    }
    return actualites.lire ? actualites.lire() : structuredClone(DEMO_ACTUALITES);
  }
  const autoriserFreebox = creerAutorisationFreebox(env, coffre, appelerHttp);
  const autoriserXbox = creerAutorisationXbox(env, coffre, appelerConsoles);
  let freeboxVersion = -1, freeboxNative;
  let enedisVersion = -1, lecteurEnedis = null;
  function obtenirFreebox() {
    const version = coffre?.version() ?? 0;
    if (version !== freeboxVersion) {
      freeboxNative = creerLecteurFreeboxNatif(env, appelerHttp);
      freeboxVersion = version;
    }
    return freeboxNative;
  }
  let topologieNatif;
  async function releverTopologie(freebox, lireInterfaces) {
    const [donnees, interfacesNas, releveSwitch] = await Promise.all([
      freebox.lireTopologie(), lireInterfaces?.().catch(() => null), lireCommutateurNetgear(env.NETGEAR_PORTS_URL, appelerHttp),
    ]);
    const disposition = lireDisposition?.();
    const idSuivi = disposition?.reglages?.pastillesAppareils?.netgear;
    const appareilSuivi = idSuivi && Object.hasOwn(disposition.apps ?? {}, idSuivi) ? disposition.apps[idSuivi] : null;
    return { ...donnees, interfacesNas, portsSwitch: releveSwitch?.ports, portAmontNetgear: env.NETGEAR_PORT_AMONT_FREEBOX, alias: env.RESEAU_ALIAS,
      filairesViaNetgear: env.RESEAU_FILAIRES_VIA_NETGEAR === '1', portsAgregationNas: env.RESEAU_PORTS_AGREGATION_NAS,
      profils: profilsReseau(env, nomsCameras(env), configurationAiDot(coffre)?.adresses ?? adressesAiDot(),
        { appareilSuivi, releveSwitch, sensibles: donnees.sensibles }) };
  }
  async function lireTopologieNatif() {
    const freebox = obtenirFreebox();
    if (!freebox) return null;
    if (topologieNatif?.freebox !== freebox) {
      let lire = null;
      try { lire = creerLecteurInterfacesDsm(env, appelerHttp); } catch { /* DSM optionnel. */ }
      const lireInterfaces = memoriser(lire, CADENCES.dsmReseau, () => {});
      topologieNatif = { freebox, lire: memoriser(() => releverTopologie(freebox, lireInterfaces), CADENCES.reseau, () => {}, {
        // Le journal distingue ces cas sans reprendre le texte de la réponse distante.
        projeterErreur: (e) => {
          const droitRefuse = e?.droitRefuse === true, sessionRefusee = e?.sessionRefusee === true, expire = e?.expire === true;
          return droitRefuse || sessionRefusee || expire
            ? Object.assign(new Error('Freebox indisponible'), { statut: 503, droitRefuse, sessionRefusee, expire }) : null;
        },
      }) };
    }
    return topologieNatif.lire();
  }
  async function lireAppareilsFreebox() {
    if (!env.SYNOLOGY_URL && env.RESEAU_FILAIRES_VIA_NETGEAR !== '1' && !env.NETGEAR_PORT_AMONT_FREEBOX) return null;
    try {
      const donnees = await lireTopologieNatif();
      return donnees && construireReseau(donnees).appareils.filter(a => !a.infrastructure && a.etat === 'en-ligne');
    } catch { return null; }
  }
  function adressesAiDot() {
    try { return env.AIDOT_ADRESSES?.length <= 16_384 ? JSON.parse(env.AIDOT_ADRESSES) : null; }
    catch { return null; }
  }
  const lecteurPython = executerPlayStation ?? creerLecteurPython({ veille: env.PSNAWP_VEILLE !== '0' });
  const appareilsConnectes = {
    freebox: () => {
      const fbx = obtenirFreebox();
      if (!fbx) return null;
      return async () => {
        const [valeurs, appareils] = await Promise.all([fbx.valeurs(), lireAppareilsFreebox()]);
        if (!appareils) return valeurs;
        const mesures = valeurs.filter(([nom]) => nom !== 'Appareils' && nom !== 'Appareils actifs');
        mesures.push(['Appareils', appareils.length]);
        if (appareils.length) mesures.push(['Appareils actifs', appareils.slice(0, 160).map(({ nom, descendant, montant }) => ({
          nom, ...(descendant === null ? {} : { descendant }), ...(montant === null ? {} : { montant }),
        }))]);
        return mesures;
      };
    },
    imprimante: () => creerImprimanteIPP(env, appelerHttp, Date.now,
      dossierDonnees ? persistanceEncre(dossierDonnees, { env, journal }) : undefined),
    playstation: () => creerPlayStationNative(env, coffre, appelerConsoles, Date.now, avatars.inscrire, journal)
      ?? creerPlayStationPsnawp(env, lecteurPython, avatars.inscrire),
    xbox: () => creerXboxNatif(env, coffre, appelerConsoles, Date.now, avatars.inscrire),
    appletv: () => creerAppleTvNative(env),
  };
  const lecteurs = new Map();
  function obtenirService(nom) {
    const version = coffre?.version() ?? 0;
    const precedent = lecteurs.get(nom);
    if (precedent?.version === version) return precedent;
    let lecture, natif = false;
    if (Object.hasOwn(appareilsConnectes, nom)) {
      const creerNatif = appareilsConnectes[nom];
      // La rotation Xbox écrit au coffre. Le lecteur conserve ses jetons tant que sa configuration est active.
      if (precedent?.lecture?.configurationLiaisonActuelle?.()) {
        precedent.version = version;
        return precedent;
      }
      lecture = creerNatif();
      natif = Boolean(lecture);
    } else {
      const creer = Object.hasOwn(DEMO_INFRASTRUCTURE, nom) ? creerLecteurInfrastructure : creerLecteurService;
      lecture = creer(nom, env, appelerHttp);
    }
    const courant = { version, natif, lecture,
      charger: memoriser(lecture, cadenceService(nom), () => journal('Source privée ' + nom + ' indisponible'),
        { observer: observer(nom), delaiPartiel: nom === 'imprimante' && natif ? 9_000 : undefined }) };
    lecteurs.set(nom, courant);
    return courant;
  }
  const lecteursRiches = new Map();
  function obtenirServiceRiche(nom, config) {
    const version = coffre?.version() ?? 0;
    const precedent = lecteursRiches.get(nom);
    if (precedent?.version === version && precedent.url === config?.url && precedent.cle === config?.cle) return precedent;
    const lecture = creerLecteurServiceRiche(nom, env, appelerHttp, config);
    const charger = Object.fromEntries(['resume', 'compact', 'file', 'sorties'].map((section) => [section,
      memoriser(lecture && (() => lecture(section)), CADENCES.service, () => journal('Source privée ' + nom + ' indisponible'))]));
    const cacheCalendrier = new Map();
    function calendrier(fenetre) {
      if (!lecture) return null;
      const cle = fenetre.debut + '/' + fenetre.fin;
      let lire = cacheCalendrier.get(cle);
      if (!lire) lire = memoriser(() => lecture('calendrier', fenetre), CADENCES.historique,
        () => journal('Calendrier privé ' + nom + ' indisponible'), { ageMax: CADENCES.historique + 6 * 3_600_000 });
      cacheCalendrier.delete(cle);
      cacheCalendrier.set(cle, lire);
      if (cacheCalendrier.size > 32) cacheCalendrier.delete(cacheCalendrier.keys().next().value);
      return lire();
    }
    const courant = { version, url: config?.url, cle: config?.cle, charger, calendrier, demo: !lecture };
    lecteursRiches.set(nom, courant);
    return courant;
  }

  async function lireServiceRiche(nom, { format = 'complet', config } = {}) {
    if (!SERVICES_RICHES.includes(nom)) throw Object.assign(new Error('Source inconnue'), { statut: 404 });
    const { charger, calendrier, demo } = obtenirServiceRiche(nom, config);
    // L’appel interne de la Boutique transmet la fenêtre avec ses accès habituels.
    if (typeof format === 'object' && format !== null) return calendrier(format);
    const lire = (section) => demo ? demoServiceRiche(nom, section) : charger[section]().catch(() => null);
    if (nom === 'seerr') {
      const resultat = await lire(format === 'compact' ? 'compact' : 'resume');
      return { demo, compteurs: resultat?.compteurs ?? null, demandes: resultat?.demandes ?? null };
    }
    const [resume, file, sorties, compteurs] = await Promise.all([
      lire('resume'), format === 'complet' && nom !== 'prowlarr' ? lire('file') : null,
      format === 'complet' && nom !== 'prowlarr' ? lire('sorties') : null,
      // Les cartes et le lecteur simple partagent le même chargement et son cache.
      !demo && !config && nom !== 'prowlarr' ? obtenirService(nom).charger().catch(() => null) : null,
    ]);
    return { demo, sante: resume?.sante ?? null, compteurs: compteurs ?? resume?.compteurs ?? null, file, sorties };
  }

  async function lireSorties(choix, obtenirConfig = () => undefined) {
    const noms = choix ? [choix] : ['sonarr', 'radarr'];
    if (noms.some((nom) => !['sonarr', 'radarr'].includes(nom))) throw Object.assign(new Error('Source inconnue'), { statut: 404 });
    const lecteurs = noms.map((nom) => [nom, obtenirServiceRiche(nom, obtenirConfig(nom))]);
    const demo = lecteurs.every(([, lecteur]) => lecteur.demo);
    const elements = (await Promise.all(lecteurs.map(async ([nom, lecteur]) => {
      if (lecteur.demo) return demo ? demoServiceRiche(nom, 'sorties') : [];
      return lecteur.charger.sorties();
    }))).flat().sort((a, b) => a.date.localeCompare(b.date) || a.heure.localeCompare(b.heure) || a.titre.localeCompare(b.titre, 'fr'));
    return { demo, elements: elements.slice(0, 100) };
  }

  async function lireCalendrier(fenetre, lire = (nom) => lireServiceRiche(nom, { format: fenetre })) {
    const noms = ['sonarr', 'radarr', 'seerr'];
    const resultats = await Promise.allSettled(noms.map(async (nom) => lire(nom)));
    const indisponibles = noms.filter((_, i) => resultats[i].status === 'rejected');
    const listes = resultats.flatMap((r) => r.status === 'fulfilled' && r.value !== null ? [r.value] : []);
    if (!listes.length && indisponibles.length) throw Object.assign(new Error('Calendrier indisponible'), { statut: 503 });
    const demo = listes.length === 0;
    const exemples = demo ? [
      ...['sonarr', 'radarr'].flatMap((nom) => demoServiceRiche(nom, 'sorties').map((e, i) => ({
        ...e, source: nom, etat: ['telecharge', 'en-cours', 'manquant'][i % 3],
      }))),
      { date: decalerJour(jourParis(), -1), heure: '18:30', titre: 'Un film demandé', detail: 'Demande de film',
        type: 'demande', source: 'seerr', etat: 'en-cours' },
    ] : [];
    return { demo, indisponibles, elements: (demo ? exemples : listes.flat())
      .filter(({ date }) => date >= fenetre.debut && date < fenetre.fin).sort(comparerSorties) };
  }
  const lecteursSupervision = new Map();
  function obtenirLecteurSupervision(creer) {
    const version = coffre ? coffre.version() : 0;
    let entree = lecteursSupervision.get(creer);
    if (!entree || entree.version !== version) {
      entree = { version, charger: creer(env, appelerHttp) };
      lecteursSupervision.set(creer, entree);
    }
    return entree.charger;
  }
  const supervision = async (creer, ...parametres) => obtenirLecteurSupervision(creer)?.(...parametres) ?? null;
  const appareils = new Map([...creerSondesAppareils(env, appelerHttp)].map(([nom, sonder]) =>
    [nom, memoriser(sonder, CADENCES.sonde, () => journal('Sonde privée indisponible'))]));

  const cameras = new Map(nomsCameras(env).map((nom) => [nom, creerCamera(env, appelerHttp, nom)]));
  const nexus = creerCarteNexus(env);
  const journalSynology = (cause) => journal(`[AVERTISSEMENT] [sources] Synology · ${diagnosticPanneWidget(cause)}`);
  const fabriqueSynology = (e, appeler) => {
    const charger = creerLecteurDsm(e, lireCarteSynology, appeler, horlogeDsm);
    if (!charger) return null;
    // Ce cache appartient au lecteur DSM et disparaît quand les réglages du coffre changent.
    const baies = cacheSource(() => charger(true), journalSynology, {
      duree: CADENCES.rapide, enFond: true, ageMax: CADENCES.historique, horloge: horlogeDsm,
    });
    return (baiesSeules) => baiesSeules ? baies() : charger();
  };
  const cartesServeurs = new Map([
    ['nexus', memoriser(nexus, CADENCES.serveur, () => {}) ?? (() => demoServeur('nexus'))],
    ['synology', memoriser(async () => await supervision(fabriqueSynology) ?? demoServeur('synology'), CADENCES.serveur, journalSynology)],
    ['synology/baies', async () => await supervision(fabriqueSynology, true) ?? demoServeur('synology')],
    ['freebox', memoriser(async () => {
      const fbx = obtenirFreebox();
      return fbx ? lireCarteFreebox(fbx.lire, Date.now(), async () => {
        const appareils = await lireAppareilsFreebox();
        return appareils ? appareils.map(a => ({
          active: true, access: a.lien === 'netgear' ? 'ethernet' : a.lien,
        })) : fbx.lireHotes();
      }) : demoServeur('freebox');
    }, CADENCES.serveur, () => {})],
  ]);
  let lecturesAppareils;
  function appareilsNatifs() {
    const version = coffre?.version() ?? 0;
    if (lecturesAppareils?.version !== version) {
      lecturesAppareils = { version,
        reseau: memoriser(async () => {
          const fbx = obtenirFreebox();
          if (!fbx) return { demo: true, ...DEMO_RESEAU };
          const h = await fbx.lireHotes();
          return { demo: false, ...presenterReseau(h, env.RESEAU_ALIAS, new URL(env.FREEBOX_URL).hostname) };
        }, CADENCES.reseau, () => {}),
      };
    }
    return lecturesAppareils;
  }
  let sourcesLampes;
  function lampesCourantes() {
    const version = coffre?.version() ?? 0;
    if (sourcesLampes?.version !== version) {
      const hue = creerHue(env, appelerHttp, { journal });
      const enregistree = configurationAiDot(coffre);
      const envLumieres = new Proxy(env, { get(cible, cle) {
        if (cle === 'AIDOT_ADRESSES' && enregistree.adresses) return JSON.stringify(enregistree.adresses);
        if (cle === 'AIDOT_PIECES' && enregistree.pieces) return JSON.stringify(enregistree.pieces);
        if (cle === 'MAISON_GROUPES' && enregistree.groupes) return JSON.stringify(enregistree.groupes);
        return cible[cle];
      } });
      const aidot = creerAiDot(envLumieres, { appelerHttp: appelerHttp });
      const lire = creerLumieres(envLumieres, hue, aidot, { dossierDonnees, coffre });
      sourcesLampes = { version, hue, aidot, lire,
        cache: memoriser(lire, CADENCES.lumieres, () => journal('Source privée lumières indisponible')) };
    }
    return sourcesLampes;
  }
  // Lecteur Enedis recréé quand le coffre change (PDL ou jeton saisi dans Réglages), sans redémarrage.
  function lecteurEnedisCourant() {
    const version = coffre?.version() ?? 0;
    if (version !== enedisVersion) { enedisVersion = version; lecteurEnedis = creerEnedis(env, { appeler: appelerNatif, dossier: dossierDonnees, journal,
      diagnosticCourbe: diagnosticDemarrage?.enedisCourbe, rafraichirSurLecture: false }); }
    return lecteurEnedis;
  }
  const planificateurEnedis = creerPlanificateurEnedis({
    configuree: () => Boolean(lecteurEnedisCourant()),
    initialiser: () => lecteurEnedisCourant()?.initialiser(),
    actualiser: () => lecteurEnedisCourant()?.actualiser(),
  });
  const energieMaison = dossierDonnees && creerEnergieMaison({ dossier: dossierDonnees, coffre,
    // Consommation de la maison par Linky, quand l’accès natif est configuré.
    lireConsoMaison: async () => {
      const d = await lecteurEnedisCourant()?.();
      return d && !d.demo ? { jours: d.jours, repartition: d.repartition, cout: d.cout,
        contrat: d.contrat, puissanceMax: d.puissanceMax } : null;
    },
    lireLampes: async () => lampesPourEnergie(await lampesCourantes().cache?.() ?? []),
    lirePuissances: async () => await lampesCourantes().aidot?.puissances() ?? new Map(),
    configuree: () => Boolean(lampesCourantes().lire || lecteurEnedisCourant()),
  });
  const scenes = creerScenes(env.MAISON_SCENES, lampesCourantes);
  // Une seule lecture native active et, après commande, au plus une relecture en attente.
  // biome-ignore lint/correctness/noUnusedVariables: relectureLampes sert de verrou (`??=`), que Biome ne compte pas comme une lecture.
  let lectureLampes, relectureLampes;
  function lireLampesNatives(source = lampesCourantes()) {
    if (!lectureLampes) {
      const { hue, aidot } = source;
      const date = Date.now();
      lectureLampes = Promise.allSettled([hue?.lampes(), aidot?.lampes()])
        .then((reponses) => ({ date, lampes: reponses.flatMap((r) => r.value ?? []) }))
        .finally(() => { lectureLampes = null; });
    }
    return lectureLampes;
  }
  function apresCommandeLumiere(source) {
    source.cache = memoriser(source.lire, CADENCES.lumieres, () => journal('Source privée lumières indisponible'));
    if (!releverLampes || (!source.hue && !source.aidot)) return;
    // La confirmation du pilote suffit à répondre. La supervision collecte ensuite, en arrière-plan.
    relectureLampes ??= Promise.resolve(lectureLampes).then(async () => {
      relectureLampes = null;
      const { date, lampes } = await lireLampesNatives();
      if (lampes.length) await releverLampes(lampes, date);
    }).catch(() => {
      try { journal('[supervision] relevé des lampes indisponible'); } catch { /* Journal facultatif. */ }
    });
  }
  async function lireHistoriqueLampes() {
    const fin = Date.now();
    const native = lireFriseLampes?.(fin);
    return native ?? { debut: fin - 86_400_000, fin, lampes: [] };
  }
  const codesEtat = { 'Au repos': 'idle', Impression: 'printing', Arrêtée: 'off', 'En ligne': 'online',
    'Hors ligne': 'offline', 'En jeu': 'playing', Allumée: 'on', Veille: 'off', Joignable: 'available', Injoignable: 'unavailable', 'Veille ou injoignable': 'unavailable',
    'En impression': 'printing', Inactive: 'idle', Prête: 'idle', 'En pause': 'paused', 'En erreur': 'error' };
  async function lireEtatNatif(source) {
    if (source.startsWith('hue:')) {
      const { hue, cache } = lampesCourantes();
      return hue ? (await cache())?.find((lampe) => lampe.id === source)?.etat ?? null : null;
    }
    if (!Object.hasOwn(appareilsConnectes, source)) return null;
    const { natif, charger } = obtenirService(source);
    if (!natif) return null;
    const valeurs = await charger();
    const libelle = ['imprimante', 'appletv', 'freebox'].includes(source) ? 'État' : 'Statut';
    return codesEtat[valeurs?.find?.(([nom]) => nom === libelle)?.[1]] ?? null;
  }
  lireEtatNatif.lireTableaux = async () => {
    const lecture = lireLampesNatives();
    const appareils = Object.fromEntries(await Promise.all(Object.keys(APPAREILS_ACTIVITE).map(async (id) => {
      const etat = await lireEtatNatif(id).catch(() => null);
      return [id, etat === 'on' ? ({ ace: 'drying', appletv: 'available' }[id] ?? etat) : etat];
    })));
    const { lampes, date: dateLampes } = await lecture;
    return { appareils, lampes, dateLampes };
  };
  // Cache réellement utilisé par le diagnostic : il peut attendre le renouvellement déjà lancé et
  // signaler un échec, sans ajouter de collecte. Les sources sans cache partagé renvoient null.
  function dernierEtat(nom, arg) {
    if (nom === 'conteneurs') return conteneurs;
    if (nom === 'conteneurs-resume') return resumeConteneurs;
    if (nom === 'serveur') return cartesServeurs.get(arg);
    if (nom === 'appareil') return appareils.get(arg);
    if (nom === 'service') return obtenirService(arg)?.charger;
    if (nom === 'reseau') return appareilsNatifs().reseau;
    if (nom === 'lumieres') return lampesCourantes().cache;
    return null;
  }
  return {
    dernierEtat,
    cacheWidget(nom, arg) {
      if (nom === 'service' && ['freebox', 'imprimante'].includes(arg)) return obtenirService(arg).charger;
      if (nom === 'serveur' && (arg === 'freebox' && obtenirFreebox()
        || arg === 'synology' && obtenirLecteurSupervision(fabriqueSynology))) return cartesServeurs.get(arg);
      return null;
    },
    lireSuggestionsDocker: proxyDocker?.lireSuggestions,
    async lireNomsDocker() {
      if (!listeDocker) return null;
      await proxyDocker?.verifier();
      return nomsEtatsDocker(await listeDocker());
    },
    demarrerDocker: proxyDocker?.demarrer,
    arreterDocker: proxyDocker?.arreter,
    fermerLecteurConsole: () => lecteurPython.fermer?.(),
    demarrerEnedis: () => planificateurEnedis.demarrer(),
    arreterEnedis: () => planificateurEnedis.arreter(),
    lireEtatNatif, lireServiceRiche, lireSorties, lireCalendrier,
    imageAvatar: avatars.image,
    // Fiche d’un jeu de console (trophées ou succès), seulement pour un jeu de la dernière liste lue (#877).
    async lireJeuConsole(nom, cle) {
      if (nom !== 'playstation' && nom !== 'xbox') return null;
      return await obtenirService(nom).lecture?.lireJeu?.(cle) ?? null;
    },
    lireStatistiquesDirectes: nexus?.direct,
    lireCarteSynology: () => cartesServeurs.get('synology')(),
    verifierAccesNatif(nom) {
      if (nom === 'freebox') return obtenirFreebox()?.verifierAcces();
      const lecteur = obtenirService(nom);
      return lecteur.natif ? lecteur.lecture.verifierAcces?.() : null;
    },
    lireTopologieNatif,
    reseauConfigure: () => Boolean(env.FREEBOX_URL && env.FREEBOX_APP_TOKEN),
    lireFreeboxNative: (cle, options) => obtenirFreebox()?.lire(cle, options) ?? Promise.resolve(null),
    lireInventaireSupervision: (options) => inventaire?.(options) ?? Promise.resolve(null),
    lireSmbSynology: () => sonderSmbSynology(env.SYNOLOGY_URL),
    lireSupervisionSynology: () => supervision(creerLecteurSynologySupervision),
    lireMisesAJourSupervision: () => supervision(creerLecteurDockhandSupervision),
    energieMaison,
    async lire(nom, arg) {
      if (nom === 'sorties') return lireSorties(arg);
      if (nom === 'actualites') return lireActualites();
      if (nom === 'conteneur-detail') { await proxyDocker?.verifier(); return fichesConteneurs.detail(arg); }
      if (nom === 'conteneurs-resume') { await proxyDocker?.verifier(); return resumeConteneurs(); }
      if (nom === 'conteneurs') {
        if (!conteneurs) return { demo: true, elements: DEMO_CONTENEURS };
        await proxyDocker?.verifier();
        return { demo: false, ...await conteneurs() };
      }
      if (nom === 'service' && Object.hasOwn(DEMO_SERVICES, arg)) {
        const { charger, lecture } = obtenirService(arg);
        lecture?.presence?.();
        if (!charger) return presenterService(arg, DEMO_SERVICES[arg], true, avatars.demo(arg));
        const mesures = await charger();
        if (['sonarr', 'radarr'].includes(arg) && mesures.every(([, valeur]) => valeur == null)) {
          throw Object.assign(new Error('Source privée indisponible'), { statut: 503 });
        }
        return presenterService(arg, mesures, false);
      }
      if (nom === 'serveur' && cartesServeurs.has(arg)) return cartesServeurs.get(arg)();
      if (nom === 'reseau') return appareilsNatifs().reseau();
      if (nom === 'enedis') {
        // Lecteur recréé quand le coffre change (PDL ou jeton saisi dans Réglages), sans redémarrage.
        return lecteurEnedisCourant()?.() ?? demoEnedis();
      }
      if (nom === 'autoriser-freebox') return autoriserFreebox();
      if (nom === 'autoriser-xbox') return autoriserXbox();
      if (nom === 'appairer-hue') return { etat: await appairerHue(env, coffre, undefined, { journal }) };
      if (nom === 'camera') {
        const camera = cameras.get(arg ?? 'chambre');
        if (!camera) throw Object.assign(new Error('Caméra non configurée'), { statut: 404 });
        return camera();
      }
      if (nom === 'scenes') return { elements: await scenes.lister() };
      if (nom === 'scenes-activer') {
        const resultat = await scenes.lancer(arg);
        apresCommandeLumiere(lampesCourantes());
        return resultat;
      }
      // État du compte AiDot (cause du blocage, prochaine reprise automatique) et reprise manuelle limitée.
      if (nom === 'aidot-etat') return lampesCourantes().aidot?.etatCompte() ?? null;
      if (nom === 'aidot-reessayer') {
        const aidot = lampesCourantes().aidot;
        if (!aidot) throw Object.assign(new Error('AiDot non configuré'), { statut: 404 });
        aidot.reessayer();
        return aidot.etatCompte();
      }
      if (nom === 'aidot-inventaire') return await lampesCourantes().aidot?.decouvrir() ?? [];
      if (nom === 'historique-lumieres') return lireHistoriqueLampes();
      if (nom === 'commande-lumiere') {
        const source = lampesCourantes();
        const { lire, hue, aidot } = source;
        if (!lire) throw Object.assign(new Error('Lumières indisponibles'), { statut: 503 });
        const c = arg;
        const lampes = await lire();
        const id = /^[a-f0-9]{24}$/.test(c?.id ?? '') ? lampes.find((l) => identifiantMaison(l.id) === c.id)?.id : c?.id;
        await commanderLumiere(env, id, c?.action, c?.valeur, lampes, appelerHttp ?? fetch, hue, aidot);
        apresCommandeLumiere(source);
        return { ok: true };
      }
      if (nom === 'lumieres') {
        const { cache: lumieres } = lampesCourantes();
        if (!lumieres) return { demo: true, elements: DEMO_LUMIERES };
        const elements = await lumieres();
        return { demo: false, elements, problemes: elements.problemes ?? [] };
      }
      if (nom === 'appareil' && appareils.has(arg)) {
        if (arg === 'hp') {
          const { charger } = obtenirService('imprimante');
          const mesures = charger ? await charger().catch(() => null) : null;
          if (mesures?.some(([libelle, valeur]) => libelle === 'Connexion' && valeur === 'En ligne')) {
            return { etat: 'ok', ms: null };
          }
        }
        return appareils.get(arg)();
      }
      throw Object.assign(new Error('Source inconnue'), { statut: 404 });
    },
  };
}
