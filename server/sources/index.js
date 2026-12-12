import { CADENCES } from '../../web/public/cadences-sources.js';
import { jourCivil } from '../../web/public/region.js';
import { FUSEAU_DEFAUT } from '../../web/public/widgets-variantes.js';
import { diagnosticPanneWidget } from '../journal-technique.js';
import { noterReleve } from '../releve.js';
import { cacheSource, decalerJour, jourParis, reprendreSources } from './commun.js';
import { creerDisques } from './disques.js';
import { creerImages } from './images.js';
import { creerPlex } from './plex.js';
import { creerSorties } from './sorties.js';
import { creerTautulli, periodeClassement } from './tautulli.js';

const CHAMPS_LECTURE_PUBLICS = new Set([
  'titre', 'sousTitre', 'annee', 'progression', 'restant', 'etat', 'resolution', 'mode', 'debit', 'imageId', 'fond',
]);

export function versPublic({ demo, flux, debitTotal, lectures }) {
  return {
    demo, flux, debitTotal,
    lectures: lectures.map((lecture) => Object.fromEntries(
      Object.entries(lecture).filter(([cle]) => CHAMPS_LECTURE_PUBLICS.has(cle)),
    )),
  };
}

function demoHistorique() {
  // Activité des 52 dernières semaines (12 mois glissants) (valeurs fictives, reproductibles).
  const jours = []; let graine = 7;
  const alea = () => { graine = (graine * 1103515245 + 12345) % 2147483648; return graine / 2147483648; };
  const fin = jourParis();
  for (let i = 363; i >= 0; i--) {
    const minutes = alea() < 0.35 ? 0 : Math.round(alea() * 240);
    jours.push({ date: decalerJour(fin, -i), minutes, lectures: minutes === 0 ? 0 : 1 + Math.floor(minutes / 70) });
  }
  return jours;
}

const DEMO = {
  lecture: () => ({ demo: true, flux: 1, debitTotal: 12_000, lectures: [{
    titre: 'Film d’exemple', sousTitre: '', annee: 2026, progression: 68, restant: 39,
    etat: 'lecture', resolution: '1080p', mode: 'direct', debit: 12_000, imageId: null,
  }] }),
  sorties: () => ({ demo: true, elements: [
    { date: '2026-11-25', heure: '', titre: 'Film d’exemple', detail: 'Au cinéma', type: 'film' },
    { date: '2026-12-03', heure: '21 h', titre: 'Série d’exemple', detail: 'S1 · É1–8 · Première', type: 'serie' },
    { date: '2026-12-09', heure: '09 h', titre: 'Autre série d’exemple', detail: 'S3 · É7', type: 'serie' },
  ] }),
  disques: (source) => ({ demo: true, nom: source === 'synology' ? 'Synology' : 'Serveur',
    baies: Array.from({ length: source === 'synology' ? 8 : 10 }, (_, i) => ({ numero: i + 1, etat: i < (source === 'synology' ? 8 : 7) ? 'ok' : 'vide', temperature: i < 7 ? 33 + (i % 4) : null })) }),
  classement: (periode) => ({ demo: true, ...periode, elements: [
    { rang: 1, titre: 'Série d’exemple A', detail: 'Série · 95 h 25 min', imageId: null },
    { rang: 2, titre: 'Série d’exemple B', detail: 'Série · 63 h 28 min', imageId: null },
    { rang: 3, titre: 'Série d’exemple C', detail: 'Série · 45 h 30 min', imageId: null },
    { rang: 4, titre: 'Série d’exemple D', detail: 'Série · 45 h 27 min', imageId: null },
  ] }),
  historique: () => { const jours = demoHistorique(); return { demo: true, total: 1343, jours }; },
};

// Âge maximal de l'agrégat de la veille servi pendant la collecte du jour (#529) : au-delà, on attend la nouvelle collecte.
const AGE_MAX_PRECEDENT = 26 * 3_600_000;

const VARIABLES_SOURCES = [
  'PLEX_URL', 'PLEX_TOKEN', 'TAUTULLI_URL', 'TAUTULLI_API_KEY',
  'SONARR_URL', 'SONARR_API_KEY', 'RADARR_URL', 'RADARR_API_KEY',
  'SYNOLOGY_URL', 'SYNOLOGY_NOM_TLS', 'SYNOLOGY_USERNAME', 'SYNOLOGY_PASSWORD', 'SYNOLOGY_CERT_SHA256',
  'SECRETS_PRIVE_DIR', 'DISQUES_SYS', 'BESZEL_DB',
].flatMap(nom => [nom, nom + '_FILE']);

export function creerSources({ env = process.env, ...options } = {}) {
  reprendreSources();
  let valeurs, lecteurs;
  function courants() {
    const configuration = VARIABLES_SOURCES.map(nom => env[nom]);
    // Les accès du coffre peuvent changer après le démarrage. Toute référence d'image
    // et toute mesure du lecteur précédent expirent alors avec ce lecteur.
    if (!valeurs || configuration.some((valeur, i) => valeur !== valeurs[i])) {
      const acces = Object.fromEntries(VARIABLES_SOURCES.map((nom, i) => [nom, configuration[i]]));
      lecteurs = creerLecteursSources({ ...options, env: acces });
      valeurs = configuration;
    }
    return lecteurs;
  }
  return {
    lire: (nom, arg, options) => courants().lire(nom, arg, options),
    lireLecturePrivee: () => courants().lireLecturePrivee(),
    cacheWidget: (nom, arg) => courants().cacheWidget(nom, arg),
    prechauffer: (choix) => courants().prechauffer(choix),
    image: (id, options) => courants().image(id, options),
  };
}

// « appelerDsm », « delaisDsm », « delaisTautulli » et « horloge » ne servent qu'aux tests
// (transport simulé, délais courts, temps maîtrisé).
function creerLecteursSources({ env, journal = console.log, appelerDsm, delaisDsm, delaisTautulli, observerIntegration,
  fichierImagesClassement, horloge = () => Date.now(), lireFuseau = () => FUSEAU_DEFAUT } = {}) {
  const plex = creerPlex(env);
  const images = creerImages(plex, { fichier: fichierImagesClassement,
    configuration: Object.entries(env).filter(([nom]) => /^(?:PLEX|TAUTULLI)_/.test(nom)) });
  const disques = creerDisques(env, appelerDsm, delaisDsm);
  const tautulli = creerTautulli(env, delaisTautulli);
  const cacher = (nom, charger, options = {}) => charger && cacheSource(charger,
    cause => journal(`[AVERTISSEMENT] [sources] ${nom} · ${diagnosticPanneWidget(cause)}`), {
      // Même contrat que les sources privées : dernier relevé servi pendant le renouvellement en arrière-plan.
      observer: (etat, cause) => observerIntegration?.(nom, etat, cause),
      ...options,
    });
  let cacheTautulli;
  let cleTautulli;
  // Dernière collecte réussie, avec son contexte. Au changement de jour, la clé change et le cache repart à vide :
  // sans ce relais, le premier visiteur après minuit attendait toute la relecture de l'historique (#529).
  let dernier;
  function lireTautulli(instant, fuseau, jourPortail, accepterPrecedent = () => false) {
    const jourHistorique = jourParis(instant);
    const cle = JSON.stringify([jourHistorique, jourPortail, fuseau]);
    if (cle !== cleTautulli) {
      cleTautulli = cle;
      cacheTautulli = cacheSource(() => tautulli(jourHistorique, jourPortail, fuseau),
        cause => journal(`[AVERTISSEMENT] [sources] Tautulli · ${diagnosticPanneWidget(cause)}`), { enFond: true, duree: CADENCES.historique, horloge,
          observer: (etat, cause) => observerIntegration?.('Tautulli', etat, cause) });
    }
    const cache = cacheTautulli;
    const lecture = cache().then((valeur) => {
      // Une collecte d'une clé déjà remplacée ne doit pas écraser le relais de la clé courante.
      if (cache === cacheTautulli && dernier?.valeur !== valeur) dernier = { cle, fuseau, jourPortail, valeur, mesure: horloge() };
      return valeur;
    });
    const precedent = dernier;
    if (precedent && precedent.cle !== cle && horloge() - precedent.mesure < AGE_MAX_PRECEDENT
        && accepterPrecedent(precedent)) {
      lecture.catch(() => {});   // la collecte du jour continue en arrière-plan ; son échec éventuel est journalisé par le cache
      noterReleve({ mesure: precedent.mesure, cycle: CADENCES.historique, echec: cache.echec() }, horloge());
      return Promise.resolve(precedent.valeur);
    }
    return lecture;
  }

  function contexteTautulli() {
    const instant = horloge(), fuseau = lireFuseau();
    return [instant, fuseau, jourCivil(instant, fuseau)];
  }
  const lirePlex = cacher('Plex', plex && (() => plex.lecture(images.referencer)), { duree: CADENCES.lecture });
  const lireLecturePrivee = async () => lirePlex ? { demo: false, ...await lirePlex() } : DEMO.lecture();
  const sources = {
    sorties: cacher('calendriers', creerSorties(env), { duree: CADENCES.sorties }),
  };
  const sourcesDisques = {
    nexus: cacher('disques Serveur', disques.nexus, { duree: CADENCES.disques }),
    // Baies du Synology : lecture lente (connexion DSM). Dernier relevé gardé 10 minutes au plus et renouvelé en arrière-plan ;
    // au-delà, ou sans relevé, la route publique répond 503 (jamais d'état périmé).
    synology: cacher('Synology', disques.synology, { enFond: true, duree: CADENCES.disques, ageMax: CADENCES.historique, horloge }),
  };

  return {
    async lire(nom, arg, { prive = false } = {}) {
      if (nom === 'lecture') return versPublic(await lireLecturePrivee());
      if (nom === 'disques' && arg === undefined) arg = 'nexus';
      if (!Object.hasOwn(DEMO, nom) || (nom === 'disques' && !Object.hasOwn(sourcesDisques, arg))) {
        throw Object.assign(new Error('Source inconnue'), { statut: 404 });
      }
      if (nom === 'classement') {
        const [instant, fuseau, jourPortail] = contexteTautulli();
        const periode = periodeClassement(arg, jourPortail);
        if (!tautulli) return DEMO.classement(periode);
        // Le classement de la veille reste juste tant que le mois et le fuseau régionaux n'ont pas changé.
        const collecte = await lireTautulli(instant, fuseau, jourPortail,
          (precedent) => precedent.fuseau === fuseau && precedent.jourPortail.slice(0, 7) === jourPortail.slice(0, 7));
        const elements = collecte.classement(periode.numero, prive ? images.referencerClassement : images.referencer);
        if (prive) await images.sauvegarderClassement();
        return { demo: false, ...periode, elements };
      }
      if (nom === 'historique' && tautulli) {
        // L'activité passée change peu : l'agrégat de la veille est servi pendant la collecte du jour.
        return { demo: false, ...(await lireTautulli(...contexteTautulli(), () => true)).historique };
      }
      const charger = nom === 'disques' ? sourcesDisques[arg] : sources[nom];
      if (!charger) return DEMO[nom](arg);
      return { demo: false, ...await charger() };
    },
    lireLecturePrivee,
    cacheWidget(nom, arg) {
      if (nom === 'lecture') return lirePlex;
      if (nom === 'disques' && Object.hasOwn(sourcesDisques, arg)) return sourcesDisques[arg];
      return null;
    },
    // Préchauffage : le premier visiteur n'attend pas les 12 mois d'historique Tautulli.
    prechauffer({ synology = true } = {}) {
      if (tautulli) lireTautulli(...contexteTautulli()).catch(() => {});
      // En rôle public, le lecteur DSM est chargé lors de la première demande de baies.
      if (synology) sourcesDisques.synology?.().catch(() => {});
    },
    image: images.image,
  };
}
