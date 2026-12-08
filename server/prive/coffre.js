// Coffre de clés du portail : les adresses et clés saisies dans l'interface (nouveau widget, nouveau service)
// sont rangées ici, chiffrées (AES-256-GCM), dans le dossier de données du portail. Le .env du serveur reste lisible
// en lecture seule : le coffre le complète ou le remplace pour une valeur donnée, il ne l'écrit jamais.
// Règles : une valeur n'est JAMAIS renvoyée au navigateur (seulement « enregistrée »), jamais journalisée.
import { cheminsDonnees, GENERATION } from '../chemins-donnees.js';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, existsSync, lstatSync, openSync, readFileSync, readSync, writeFileSync, renameSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { SERVICES_RETIRES_DU_PORTAIL } from '../../web/public/services-modele.js';
import { cleCoffreBoutique } from '../catalogue/services-retires.js';
import { CLE_MATERIEL_ATELIER3D, importMaterielBloque, materielsAtelier3dIdentiques, validerMaterielAtelier3d } from './coffre-materiel-atelier3d.js';
import { CLE_ALIAS_LUMIERES, LIMITE_ALIAS_LUMIERES, aliasEncodesValides } from './sources/maison-alias.js';
import { CLE_COMPTE_ADMIN, LIMITE_COMPTE, lireCompteEncode } from './compte-coffre.js';
import { REGLAGES_COFFRE_FICHIERS } from './fichiers-coffre.js';
import { ABONNEMENTS_COFFRE, CLE_ABONNEMENTS } from './actualites-coffre.js';
import { CATALOGUE_COFFRE, CLE_CATALOGUE } from './catalogue-coffre.js';
import { CLE_COMPTE_ATELIER3D, COMPTE_ATELIER3D_COFFRE, lireCompteAtelier3dHistorique } from './coffre-compte-atelier3d.js';
import { synchroniserDossier } from '../stockage/reprise-coffre.js';
import { CLE_DISPOSITION, decoderDisposition, LIMITE_DISPOSITION, lireDispositionHistorique } from './disposition-coffre.js';
import { valider } from '../disposition.js';
import { CLE_DECOUVERTE, LIMITE_REFUS_ENCODEE, refusEncodesValides } from './decouverte-conteneurs.js';
import { CLE_MENTIONS, LIMITE_MENTIONS_ENCODEES, lireMentionsLocales, mentionsEncodeesValides } from '../mentions.js';
import { CLE_CONNECTEURS, LIMITE_CONNECTEURS_ENCODES, connecteursValides, lireConnecteursLocaux } from './coffre-connecteurs.js';
import { CLE_FICHES_FILAMENT, LIMITE_FICHES_ENCODEES, fichesFilamentValides } from './coffre-filaments.js';

import { origineService } from './sources/destinations.js';

const CLE_ORIGINES_IMPORTEES = 'ORIGINES_COFFRE_INTERNES';
const NOM = /^[A-Z][A-Z0-9_]{2,63}$/;
const FLUX_CAMERA = /^CAMERA_(?!LISTE_RTSP$|FLUX_RTSP$)[A-Z][A-Z0-9_]{0,23}_RTSP$/;
const SUFFIXES = /_(URL|API_KEY|KEY|TOKEN|USERNAME|PASSWORD|ACCOUNT_ID|TUNNEL_ID)$/;
const ACCES_BOUTIQUE_RETIRES = new Set(SERVICES_RETIRES_DU_PORTAIL.map(cleCoffreBoutique));
const PREFIXES_RETIRES = ['BESZEL_AGENT_', ...SERVICES_RETIRES_DU_PORTAIL.flatMap((id) => {
  const prefixe = id.toUpperCase() + '_';
  return [prefixe, 'BOUTIQUE_' + prefixe];
})];
const variableRetiree = (nom) => ACCES_BOUTIQUE_RETIRES.has(nom) ||
  PREFIXES_RETIRES.some((prefixe) => nom.startsWith(prefixe));
export const MAX_VALEURS_HORS_COMPTE = 200;
function verifierPlace(valeurs, nom) {
  const placeCompte = Number(nom === CLE_COMPTE_ADMIN || valeurs.has(CLE_COMPTE_ADMIN));
  const placeDisposition = Number(nom === CLE_DISPOSITION || valeurs.has(CLE_DISPOSITION));
  if (!valeurs.has(nom) && valeurs.size - Number(valeurs.has(CLE_ORIGINES_IMPORTEES)) >= MAX_VALEURS_HORS_COMPTE + placeCompte + placeDisposition) {
    throw new Error('Coffre plein');
  }
}

const ENTETE_DISPOSITION = Buffer.from('{"disposition":true,');
export const REGLAGES_PRIVES_COFFRE = Object.freeze({
  [CLE_COMPTE_ADMIN]: { limite: Math.ceil(LIMITE_COMPTE / 3) * 4, valider: lireCompteEncode },
  ...REGLAGES_COFFRE_FICHIERS,
  [CLE_ABONNEMENTS]: ABONNEMENTS_COFFRE,
  [CLE_CATALOGUE]: CATALOGUE_COFFRE,
  [CLE_COMPTE_ATELIER3D]: COMPTE_ATELIER3D_COFFRE,
  [CLE_ALIAS_LUMIERES]: { limite: Math.ceil(LIMITE_ALIAS_LUMIERES / 3) * 4, valider: aliasEncodesValides },
  [CLE_DISPOSITION]: { limite: Math.ceil(LIMITE_DISPOSITION / 3) * 4, valider(valeur) {
    try { return valider(JSON.parse(decoderDisposition(valeur)), { lectureHistorique: true }).ok; }
    catch { return false; }
  } },
  [CLE_MENTIONS]: { limite: LIMITE_MENTIONS_ENCODEES, valider: mentionsEncodeesValides },
  [CLE_DECOUVERTE]: { limite: LIMITE_REFUS_ENCODEE, valider: refusEncodesValides },
  [CLE_CONNECTEURS]: { limite: LIMITE_CONNECTEURS_ENCODES, valider: connecteursValides },
  [CLE_FICHES_FILAMENT]: { limite: LIMITE_FICHES_ENCODEES, valider: fichesFilamentValides },
});
export const LIMITE_JETON_LIAISON_XBOX = 8192;
const LIMITES_ACCES = Object.freeze({
  AIDOT_ADRESSES: 16_384, PSN_CLIENT_SECRET: 4096, PSN_REFRESH_TOKEN: 4096,
  XBOX_REFRESH_TOKEN: 8192, XBOX_LIAISON_REFRESH_TOKEN: LIMITE_JETON_LIAISON_XBOX,
});
export const limiteValeurCoffre = nom => Object.hasOwn(REGLAGES_PRIVES_COFFRE, nom) ? REGLAGES_PRIVES_COFFRE[nom].limite
  : Object.hasOwn(LIMITES_ACCES, nom) ? LIMITES_ACCES[nom] : 2048;

// Les proxys d'environnement privés partagent ce contexte sans publier de champ d'accès.
export const CONTEXTE_AIDOT = 'AIDOT_CONTEXTE_INTERNE';
const STOCKAGE_AIDOT = new Map([
  ['AIDOT_TERMINAL_ID', 32], ['AIDOT_SESSION_INTERNE', 16_384], ['AIDOT_CACHE_LAN', 131_072],
]);
// Clé et ancrage glissant de la chaîne du journal des connexions : jamais listés, exportés, importés ni modifiables
// par les routes d’accès. Seul le journal y accède (voir server/prive/journal-connexions.js).
const CLE_JOURNAL_CONNEXIONS = 'JOURNAL_CONNEXIONS_CHAINE';
const STOCKAGE_JOURNAL = new Map([[CLE_JOURNAL_CONNEXIONS, 4096]]);
const limiteInterne = nom => STOCKAGE_AIDOT.get(nom) ?? STOCKAGE_JOURNAL.get(nom);

function lireCle(dossier, env, exigerCleExistante) {
  const hex = env.COFFRE_CLE;
  if (typeof hex === 'string' && /^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  const fichier = env.COFFRE_CLE_FICHIER || cheminsDonnees(dossier).coffreCle;
  if (existsSync(fichier)) {
    const brut = readFileSync(fichier, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(brut)) return Buffer.from(brut, 'hex');
    throw new Error('Clé du coffre invalide');
  }
  if (exigerCleExistante) throw new Error('Clé du coffre indisponible');
  const cle = randomBytes(32);                                   // première utilisation : clé aléatoire, droits 600
  mkdirSync(dossier, { recursive: true, mode: 0o700 });
  writeFileSync(fichier, cle.toString('hex') + '\n', { mode: 0o600, flag: 'wx', flush: true });
  return cle;
}

function contientDisposition(fichier) {
  const octets = Buffer.alloc(ENTETE_DISPOSITION.length);
  let fd;
  try {
    fd = openSync(fichier, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    return readSync(fd, octets) === octets.length && octets.equals(ENTETE_DISPOSITION);
  } catch { return false; }
  finally { if (fd !== undefined) closeSync(fd); }
}

// `variablesAutorisees` : noms de variables DÉCLARÉS par le portail pour les accès des services (par exemple XBOX_SOURCE, PSN_NPSSO) qui ne finissent pas par un suffixe ci-dessus.
export function creerCoffre({ dossier, env = process.env, journal = () => {}, variablesAutorisees = [], variablesVersionnees = [],
  lectureStricte = false, notifierAiDot }) {
  const autorisees = new Set(variablesAutorisees);
  const revisions = new Map(variablesVersionnees.map(nom => [nom, 0]));
  const valide = (nom) => typeof nom === 'string' && NOM.test(nom) && !variableRetiree(nom) &&
    nom !== CONTEXTE_AIDOT && nom !== CLE_MATERIEL_ATELIER3D && nom !== CLE_ORIGINES_IMPORTEES && !STOCKAGE_AIDOT.has(nom) && !STOCKAGE_JOURNAL.has(nom) &&
    (SUFFIXES.test(nom) || FLUX_CAMERA.test(nom) || Object.hasOwn(REGLAGES_PRIVES_COFFRE, nom) || autorisees.has(nom));
  const chemins = cheminsDonnees(dossier);
  const { coffre: fichier, coffreIllisible, atelierCompte, disposition, atelier } = chemins;
  // Un coffre illisible (clé disparue, autre clé, fichier abîmé) n'est plus jamais écrasé : il est mis de côté sous
  // « coffre.illisible-<date>.json », récupérable si l'on retrouve la bonne clé (amélioration du 26 novembre 2026 ;
  // avant, une nouvelle clé était créée en silence et la première écriture effaçait tous les jetons saisis).
  const mettreDeCote = (raison) => {
    const copie = coffreIllisible(new Date());
    try { renameSync(fichier, copie); journal(`[coffre] ⚠ ${raison} : ancien coffre mis de côté (${copie.split('/').pop()}). Ressaisissez les accès ou remettez la bonne clé.`); }
    catch { journal(`[coffre] ⚠ ${raison} : impossible de mettre l'ancien coffre de côté.`); }
  };
  let cle;
  try { cle = lireCle(dossier, env, existsSync(fichier)); }
  catch (e) {
    if (lectureStricte || contientDisposition(fichier) || e?.message !== 'Clé du coffre indisponible') throw e;
    mettreDeCote('Clé du coffre introuvable');
    cle = lireCle(dossier, env, false);
  }
  let valeurs = new Map();
  let version = 0;

  function lireValeurs() {
    if (!existsSync(fichier)) return new Map();
    const { iv, tag, data } = JSON.parse(readFileSync(fichier, 'utf8'));
    const d = createDecipheriv('aes-256-gcm', cle, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    const clair = Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
    // Les anciennes valeurs restent chiffrées sur disque jusqu’à la prochaine écriture.
    return new Map(Object.entries(JSON.parse(clair)).filter(([nom]) => !variableRetiree(nom)));
  }
  function sauver(prochaines) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', cle, iv);
    const data = Buffer.concat([c.update(JSON.stringify(Object.fromEntries(prochaines)), 'utf8'), c.final()]);
    const tmp = fichier + '.' + randomBytes(8).toString('hex') + '.tmp';
    // L’en-tête signale la dépendance même si la clé manque avant la première publication.
    writeFileSync(tmp, JSON.stringify({ ...(prochaines.has(CLE_DISPOSITION) && { disposition: true }),
      v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') }),
      { mode: 0o600, flag: 'wx', flush: true });
    try { renameSync(tmp, fichier); }
    catch (erreur) {
      try { rmSync(tmp, { force: true }); } catch { /* Préserver l’erreur d’écriture. */ }
      throw erreur;
    }
  }
  try { valeurs = lireValeurs(); } catch {
    if (lectureStricte || contientDisposition(fichier)) throw new Error('Coffre illisible');
    mettreDeCote('Coffre illisible avec la clé actuelle');
    journal('[coffre] Les valeurs du .env restent utilisées.');
    valeurs = new Map();
  }

  function ecrireLot(entrees, { interne = false, materiel, origines = [] } = {}) {
    const prochaines = new Map(valeurs);
    let aEcrire = false;
    const fusion = new Map(Object.entries(valeurs.get(CLE_ORIGINES_IMPORTEES) ?? {}));
    let originesModifiees = false;
    for (const [nom, valeur] of entrees) {
      if (interne ? limiteInterne(nom) === undefined : !valide(nom)) throw new Error('Nom de valeur invalide');
      // Les jetons OAuth de liaison Xbox peuvent dépasser la limite des autres champs.
      const reglage = Object.hasOwn(REGLAGES_PRIVES_COFFRE, nom) ? REGLAGES_PRIVES_COFFRE[nom] : undefined;
      const limite = interne ? limiteInterne(nom)
        : limiteValeurCoffre(nom);
      if (typeof valeur !== 'string' || valeur.length > limite || /[\u0000-\u001f\u007f]/.test(valeur)) throw new Error('Valeur invalide');
      const v = valeur.trim();
      if (v && reglage && !reglage.valider(v)) throw new Error('Réglage privé invalide');
      if (v) {
        verifierPlace(prochaines, nom);
        if (!interne || prochaines.get(nom) !== v) {
          prochaines.set(nom, v);
          aEcrire = true;
        }
      } else {
        if (prochaines.delete(nom)) aEcrire = true;
        if (fusion.delete(nom)) originesModifiees = true;
      }
    }
    for (const { variable, origine } of origines) {
      const camera = FLUX_CAMERA.test(variable);
      const protocoles = camera ? ['rtsp:', 'rtsps:'] : undefined;
      if (!valide(variable) || (!camera && !variable.endsWith('_URL')) || typeof origine !== 'string' ||
          origineService(origine, protocoles) !== origine || origineService(prochaines.get(variable), protocoles) !== origine) {
        throw new Error('Origine importée invalide');
      }
      if (fusion.has(variable) && fusion.get(variable) !== origine) throw new Error('Origine déjà approuvée');
      fusion.set(variable, origine);
      originesModifiees = true;
    }
    if (originesModifiees) {
      if (fusion.size > MAX_VALEURS_HORS_COMPTE) throw new Error('Trop d’origines importées');
      if (fusion.size) prochaines.set(CLE_ORIGINES_IMPORTEES, Object.fromEntries(fusion));
      else prochaines.delete(CLE_ORIGINES_IMPORTEES);
      aEcrire = true;
    }
    if (materiel !== undefined) {
      validerMaterielAtelier3d(materiel);
      if (JSON.stringify(prochaines.get(CLE_MATERIEL_ATELIER3D)) !== JSON.stringify(materiel)) {
        verifierPlace(prochaines, CLE_MATERIEL_ATELIER3D);
        prochaines.set(CLE_MATERIEL_ATELIER3D, structuredClone(materiel));
        aEcrire = true;
      }
    }
    if (aEcrire) {
      sauver(prochaines);
      for (const [nom, revision] of revisions) {
        if (valeurs.get(nom) !== prochaines.get(nom)) revisions.set(nom, revision + 1);
      }
      valeurs = prochaines;
      if (!interne) version++;
    }
  }

  const contexteAiDot = Object.freeze({
    dossier, notifier: notifierAiDot,
    lire: (nom) => STOCKAGE_AIDOT.has(nom) ? valeurs.get(nom) : undefined,
    ecrire(nom, valeur) {
      if (!STOCKAGE_AIDOT.has(nom)) throw new Error('Nom de valeur invalide');
      ecrireLot([[nom, valeur]], { interne: true });
    },
  });
  const lireMateriel = source => {
    const item = source.get(CLE_MATERIEL_ATELIER3D);
    return item === undefined ? null : structuredClone(validerMaterielAtelier3d(item));
  };
  function etatImportMateriel(item) {
    if (importMaterielBloque(dossier, chemins, env)) return 'conflits';
    const actuel = lireMateriel(valeurs);
    if (actuel === null) return 'ajouts';
    return materielsAtelier3dIdentiques(actuel, item) ? 'identiques' : 'conflits';
  }
  const materielAtelier3d = Object.freeze({
    lire: () => lireMateriel(valeurs),
    relire: () => lireMateriel(lireValeurs()),
    ecrire(materiel) {
      validerMaterielAtelier3d(materiel);
      ecrireLot([], { materiel });
    },
    etatImport: etatImportMateriel,
    importer(entrees, materiel, origines) {
      validerMaterielAtelier3d(materiel);
      if (etatImportMateriel(materiel) !== 'ajouts') throw new Error('Matériel client déjà configuré');
      ecrireLot(entrees, { materiel, origines });
    },
  });
  const contexteHistorique = nom => {
    const generation = /^disposition-v1-([a-f0-9-]{36})(?:-\d{6,16})?\.json$/.exec(nom);
    if (!/^disposition-(?:\d{6,16}|origine(?:-\d{6,16})?)\.json$/.test(nom) &&
      !(generation && GENERATION.test(generation[1]))) throw new Error('Nom de copie invalide.');
    return Buffer.from('iportail-disposition-historique:v1:' + nom);
  };
  const historiqueDisposition = Object.freeze({
    relire: () => lireValeurs().get(CLE_DISPOSITION),
    chiffrer(nom, contenu) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', cle, iv);
      c.setAAD(contexteHistorique(nom));
      const data = Buffer.concat([c.update(contenu), c.final()]);
      return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') });
    },
    dechiffrer(nom, contenu) {
      try {
        const { v, iv, tag, data } = JSON.parse(contenu);
        const nonce = Buffer.from(iv, 'base64'), marque = Buffer.from(tag, 'base64');
        if (v !== 1 || nonce.length !== 12 || marque.length !== 16) throw new Error();
        const d = createDecipheriv('aes-256-gcm', cle, nonce);
        d.setAAD(contexteHistorique(nom));
        d.setAuthTag(marque);
        return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]);
      } catch {
        throw new Error('Copie de disposition chiffrée illisible.');
      }
    },
  });

  const empreinteFiches = valeur => valeur === undefined ? null : createHash('sha256').update(valeur).digest('hex');
  const fichesFilament = Object.freeze({
    lire() {
      const valeur = valeurs.get(CLE_FICHES_FILAMENT);
      return { valeur: valeur ?? null, empreinte: empreinteFiches(valeur) };
    },
    ecrire(valeur, empreinte) {
      const actuelle = valeurs.get(CLE_FICHES_FILAMENT);
      if (!fichesFilamentValides(valeur) || empreinte !== empreinteFiches(actuelle) ||
        lireValeurs().get(CLE_FICHES_FILAMENT) !== actuelle) throw new Error('État des fiches modifié.');
      if (actuelle !== valeur) ecrireLot([[CLE_FICHES_FILAMENT, valeur]]);
      if (lireValeurs().get(CLE_FICHES_FILAMENT) !== valeur) throw new Error('Relecture des fiches impossible.');
      synchroniserDossier(fichier);
    },
  });
  const interne = nom => nom === CLE_MATERIEL_ATELIER3D || nom === CLE_ORIGINES_IMPORTEES || STOCKAGE_AIDOT.has(nom) || STOCKAGE_JOURNAL.has(nom);
  return {
    nomValide: valide,
    relireReglage: (nom) => Object.hasOwn(REGLAGES_PRIVES_COFFRE, nom) ? lireValeurs().get(nom) : undefined,
    lireReglageHistorique(nom) {
      if (nom === CLE_COMPTE_ATELIER3D) return lireCompteAtelier3dHistorique(dossier, atelierCompte);
      if (nom === CLE_DISPOSITION) return lireDispositionHistorique(dossier, disposition);
      if (nom === CLE_MENTIONS) return lireMentionsLocales(dossier);
      if (nom === CLE_FICHES_FILAMENT && lstatSync(join(atelier, 'private', 'fiches-filament.json'), { throwIfNoEntry: false })) return '';
      return undefined;
    },
    lireConnecteursLocaux: () => lireConnecteursLocaux(dossier),
    lire: (nom) => nom === CONTEXTE_AIDOT ? contexteAiDot : interne(nom) ? undefined : valeurs.get(nom),
    relireValeur: nom => valide(nom) ? lireValeurs().get(nom) : undefined,
    noms: () => [...valeurs.keys()].filter(nom => !interne(nom)),
    existe: (nom) => !interne(nom) && valeurs.has(nom),
    materielAtelier3d,
    journalConnexions: Object.freeze({
      lire: () => valeurs.get(CLE_JOURNAL_CONNEXIONS),
      ecrire: texte => ecrireLot([[CLE_JOURNAL_CONNEXIONS, texte]], { interne: true }),
    }),
    compteAtelier3d: Object.freeze({
      effacer() {
        ecrireLot([[CLE_COMPTE_ATELIER3D, '']]);
        synchroniserDossier(fichier);
        if (lireValeurs().has(CLE_COMPTE_ATELIER3D)) throw new Error('Le compte Anycubic est encore présent.');
      },
      lire: () => valeurs.get(CLE_COMPTE_ATELIER3D),
      ecrire(valeur) {
        ecrireLot([[CLE_COMPTE_ATELIER3D, valeur]]);
        synchroniserDossier(fichier);
      },
    }),
    historiqueDisposition,
    fichesFilament,
    version: nom => nom === undefined ? version : revisions.get(nom),
    ecrire(nom, valeur) {
      ecrireLot([[nom, valeur]]);
    },
    ecrireLot: (entrees) => ecrireLot(entrees),
    importerLot: (entrees, origines) => ecrireLot(entrees, { origines }),
    origineImportee: nom => {
      const origines = valeurs.get(CLE_ORIGINES_IMPORTEES);
      return origines && Object.hasOwn(origines, nom) ? origines[nom] : undefined;
    },
  };
}
