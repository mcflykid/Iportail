import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DOSSIER_LOCAL = fileURLToPath(new URL('../data/runtime', import.meta.url));

export function dossierDonneesConfigure(env, defaut = DOSSIER_LOCAL) {
  return env.DATA_DIR || defaut;
}

export const DOSSIER_MIGRATION = '.migration';
export const MARQUEUR_STOCKAGE = 'stockage.json';
export const VERSION_STOCKAGE = 1;

export function activationRangement(env) {
  const choix = env.IPORTAIL_RANGEMENT;
  if (choix === undefined || choix === '') return false;
  if (choix === 'v' + VERSION_STOCKAGE) return true;
  throw Object.assign(new Error('IPORTAIL_RANGEMENT invalide. Utilisez v1 ou laissez le réglage vide.'), { code: 'IPORTAIL_VOLUME_RANGEMENT' });
}

export function verifierRangementDemarrage(env, role, volume) {
  if (activationRangement(env) && role !== 'public' && !lireRangement(volume)) {
    throw Object.assign(new Error('Démarrage suspendu : terminez la préparation du rangement v1.'), { code: 'IPORTAIL_VOLUME_PREPARATION' });
  }
}

export const DOSSIER_V1 = 'v1';
export const GENERATION = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

const CARTOGRAPHIE = Object.freeze({
  'disposition.json': 'reglages/disposition.json',
  'sauvegardes': 'sauvegardes/disposition',
  'auth.json': 'secrets/auth.json',
  'sessions.json': 'secrets/sessions.json',
  'code-installation': 'secrets/code-installation',
  'appareils-confiance.cle': 'secrets/appareils-confiance.cle',
  'sans-mot-de-passe.json': 'reglages/sans-mot-de-passe.json',
  'coffre.json': 'secrets/coffre.json',
  'coffre.cle': 'secrets/coffre.cle',
  'meteo-public.cle': 'etat/meteo/meteo-public.cle',
  'catalogue': 'catalogue',
  'modules-catalogue.json': 'reglages/modules-catalogue.json',
  'modules': 'reglages/modules',
  'mentions-legales.json': 'reglages/mentions-legales.json',
  'fonds': 'contenu/fonds',
  'icones-boutique': 'contenu/icones-boutique',
  'supervision.sqlite': 'bases/supervision.sqlite',
  'supervision.heartbeat.json': 'etat/supervision/supervision.heartbeat.json',
  'supervision.envoi.json': 'etat/supervision/supervision.envoi.json',
  'supervision.compteurs.json': 'etat/supervision/supervision.compteurs.json',
  'journal-connexions.sqlite': 'journaux/journal-connexions.sqlite',
  'actualites': 'modules/actualites/bases',
  'maison': 'modules/maison',
  'maison/allumage.json': 'modules/maison/bases/allumage.json',
  'maison/alias-lumieres.json': 'modules/maison/reglages/alias-lumieres.json',
  'enedis.json': 'modules/enedis/releves/enedis.json',
  'imprimante-encre.json': 'modules/hp/cache/imprimante-encre.json',
  'fichiers-reglages.json': 'modules/fichiers/reglages/reglages.json',
  'fichiers-partages.json': 'modules/fichiers/secrets/partages.json',
  'atelier3d': 'modules/atelier3d',
});

export function emplacementVersionne(nom) {
  if (Object.hasOwn(CARTOGRAPHIE, nom)) return CARTOGRAPHIE[nom];
  if (/^coffre\.illisible-[0-9TZ-]+\.json$/.test(nom)) return 'secrets/' + nom;
  return undefined;
}

// Racines attribuées à l’app, sans compter deux fois les sous-dossiers déjà couverts.
export function racinesDonneesModule(racine, id) {
  const dossier = lireRangement(racine);
  const prefixe = 'modules/' + id;
  if (dossier) return [join(dossier, 'reglages', prefixe), join(dossier, prefixe)];
  const historiques = Object.keys(CARTOGRAPHIE).filter(nom => !nom.includes('/') &&
    (CARTOGRAPHIE[nom] === prefixe || CARTOGRAPHIE[nom].startsWith(prefixe + '/')));
  return [join(racine, prefixe), ...historiques.map(nom => join(racine, nom))];
}

export function lireMarqueurStockage(racine) {
  let fd;
  try {
    fd = openSync(join(racine, MARQUEUR_STOCKAGE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error('Marqueur de stockage inaccessible.');
  }
  let marqueur;
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.size > 256) throw new Error();
    const tampon = Buffer.alloc(257);
    const lus = readSync(fd, tampon, 0, tampon.length);
    if (lus !== info.size) throw new Error();
    marqueur = JSON.parse(tampon.subarray(0, lus).toString('utf8'));
  } catch {
    throw new Error('Marqueur de stockage illisible.');
  } finally { closeSync(fd); }
  if (marqueur?.version !== VERSION_STOCKAGE) throw new Error('Version de stockage non prise en charge.');
  if (typeof marqueur.generation !== 'string' || !GENERATION.test(marqueur.generation)) throw new Error('Dossier de stockage invalide.');
  const parent = join(racine, DOSSIER_V1);
  const dossier = join(parent, marqueur.generation);
  try {
    const dev = statSync(racine).dev;
    if (![parent, dossier].every(p => {
      const info = lstatSync(p);
      return info.isDirectory() && info.dev === dev && !(info.mode & 0o022);
    })) throw new Error();
  } catch { throw new Error('Dossier de stockage actif inaccessible.'); }
  return { ...marqueur, dossier };
}

export function lireRangement(racine) {
  return lireMarqueurStockage(racine)?.dossier ?? null;
}

export function cheminsDonnees(racine) {
  const dossier = lireRangement(racine);
  const chemin = nom => join(dossier ?? racine, dossier ? emplacementVersionne(nom) : nom);
  const actualites = chemin('actualites');
  const modules = chemin('modules');
  const dossierHomekit = base => join(base, 'maison', 'homekit');
  const atelier = chemin('atelier3d');
  const atelierVendor = join(atelier, 'private', 'vendor');
  return {
    disposition: chemin('disposition.json'),
    sauvegardes: chemin('sauvegardes'),
    auth: chemin('auth.json'),
    sessions: chemin('sessions.json'),
    codeInstallation: chemin('code-installation'),
    appareilsConfiance: chemin('appareils-confiance.cle'),
    modeLocal: chemin('sans-mot-de-passe.json'),
    coffre: chemin('coffre.json'),
    coffreCle: chemin('coffre.cle'),
    meteoPublicCle: chemin('meteo-public.cle'),
    coffreIllisible: date => chemin(`coffre.illisible-${date.toISOString().replace(/[:.]/g, '-')}.json`),
    catalogueSources: chemin('catalogue'),
    catalogueModules: chemin('modules-catalogue.json'),
    modules,
    homekit: dossierHomekit(modules),
    homekitHistorique: dossier ? dossierHomekit(join(racine, 'modules')) : null,
    mentions: chemin('mentions-legales.json'),
    fonds: chemin('fonds'),
    iconesBoutique: chemin('icones-boutique'),
    supervision: chemin('supervision.sqlite'),
    supervisionBattement: chemin('supervision.heartbeat.json'),
    supervisionEnvoi: chemin('supervision.envoi.json'),
    supervisionCompteurs: chemin('supervision.compteurs.json'),
    journalConnexions: chemin('journal-connexions.sqlite'),
    actualites,
    actualitesBase: join(actualites, 'actualites.sqlite'),
    maison: dirname(chemin('maison/allumage.json')),
    maisonAllumage: chemin('maison/allumage.json'),
    maisonAlias: chemin('maison/alias-lumieres.json'),
    enedis: chemin('enedis.json'),
    imprimanteEncre: chemin('imprimante-encre.json'),
    fichiersReglages: chemin('fichiers-reglages.json'),
    fichiersPartages: chemin('fichiers-partages.json'),
    atelier,
    atelierCompte: join(atelier, 'private', 'anycubic-account'),
    atelierClient: join(atelierVendor, 'client.json'),
    atelierMqtt: join(atelierVendor, 'mqtt'),
  };
}
