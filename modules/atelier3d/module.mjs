import { reunirSignaux } from '../../server/sources/annulation.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { confirmerAssociation, dissocierCompte, etatDissociation } from '../../server/stockage/dissociation-atelier3d.js';
import { cheminsDonnees } from '../../server/chemins-donnees.js';
import { spawn } from 'node:child_process';
import { access, mkdtemp, rm, stat } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { repondreJson, repondreErreur, lireJson, surFermetureReponse } from '../../server/securite.js';
import { ACTIONS_CONSIGNE, ACTIONS_FILAMENT, ACTIONS_REGLAGE_ACE, choixBobineAdmis, consigneAdmise,
  ControleCommandes, emplacementAdmis, LANCEMENTS, SAISIES } from './commandes.mjs';
import { projeterEtapesCamera, projeterEchec, SDK_AGORA, servirCameraAgora, VISIONNEUSE_AGORA } from './camera-agora.mjs';
import { decrireReleve, FRAICHEUR_S } from './qualite.mjs';
import { projeterDiagnostic } from './diagnostic-rapports.mjs';
import { projeterMicrologiciel } from './micrologiciel.mjs';
import { cheminsMateriel, DROITS_MATERIEL_HISTORIQUE, materialiserPourLecteur, migrerMateriel,
  telechargerMateriel } from './materiel-client.mjs';
import { creerJournalAtelier } from './journal-technique.mjs';
import { ouvrirInstallationLocale } from './installation-locale.mjs';
import { CERTIFICATS_MQTT } from '../../server/prive/coffre-materiel-atelier3d.js';
import { connecterCompteLecteur } from './serveur/canal-compte.mjs';
import { DESCRIPTEUR_FILAMENTS, ouvrirCanalFilaments } from './serveur/canal-filaments.mjs';

const PRE = '/admin/api/prive/atelier3d/';
const APERCUS = new Set(['apercu-impression', 'fichiers-cloud/apercu']);
const FICHIERS_IMPRIMANTE = 'fichiers-imprimante';
const APERCU_IMPRIMANTE = FICHIERS_IMPRIMANTE + '/apercu';
const SOURCES_IMPRIMANTE = new Set(['interne', 'usb']);
const PREPARER_SUPPRESSION_IMPRIMANTE = FICHIERS_IMPRIMANTE + '/supprimer/preparer';
const CONFIRMER_SUPPRESSION_IMPRIMANTE = FICHIERS_IMPRIMANTE + '/supprimer/confirmer';
// Renommage de l’imprimante dans le compte : préparation relue côté lecteur, puis saisie RENOMMER.
const PREPARER_RENOMMAGE = 'imprimante/renommer/preparer';
const CONFIRMER_RENOMMAGE = 'imprimante/renommer';
const TELECHARGER = 'fichiers-cloud/telechargement';
const ENVOYER = 'fichiers-cloud/envoi';
const ORIGINAUX = 'historique/originaux';
const LIRE_ORIGINAL = ORIGINAUX + '/telechargement';
const DEPOSER_ORIGINAL = ORIGINAUX + '/depot';
const RETIRER_ORIGINAL = ORIGINAUX + '/retirer';
const FILE_ATTENTE = 'file-attente';
const MODIFIER_FILE_ATTENTE = FILE_ATTENTE + '/modifier';
// Diagnostic en lecture seule ; démarrer la capture ne touche qu’à la mémoire du lecteur, jamais à l’imprimante.
const DIAGNOSTIC = 'diagnostic';
const CAPTURE_DIAGNOSTIC = DIAGNOSTIC + '/capture';
// Notes de version du micrologiciel : lecture seule, jamais d'installation ni d'écriture vers la machine.
const MICROLOGICIEL = 'micrologiciel';
const ENTRETIEN = 'entretien';
const MODIFIER_ENTRETIEN = ENTRETIEN + '/modifier';
const TAILLE_CARNET = 2 * 1024 * 1024 + 32 * 1024;
const ACTIONS_FILE_ATTENTE = new Set(['ajouter', 'retirer', 'monter', 'descendre']);
const ACTIONS_CAMERA = new Set(['camera/ouvrir', 'camera/presence', 'camera/fermer', 'camera/diagnostic', 'camera/echec']);
// Échecs du direct signalés par le navigateur : un code fixe part au journal, sans adresse ni jeton (#875).
const ECHECS_CAMERA = new Set(['injoignable', 'sans_image', 'ouverture_impossible', 'interrompue', 'indisponible']);
const ETATS_CAMERA = new Set(['ouverte', 'fermee', 'occupee', 'indisponible', 'arret_en_cours', 'journal_indisponible']);
const GESTION_FICHIERS = new Map([
  ['fichiers-cloud/gestion/preparer', new Map([['renommer', 'nom'], ['deplacer', 'destination'], ['supprimer', null]])],
  ['fichiers-cloud/gestion/confirmer', null],
]);
const ETATS_GESTION = new Set(['acceptee', 'rejetee', 'occupee', 'incertaine', 'journal_indisponible']);
const ETATS_FICHIER_LOT = new Set([...ETATS_GESTION, 'non_envoyee']);
const TAILLE_LOT_FICHIERS = 4;
function referenceFichier(valeur) {
  return typeof valeur === 'string' && /^[a-f0-9]{32}$/.test(valeur);
}
function selectionFichiersAdmise(references) {
  return Array.isArray(references) && references.length >= 2 && references.length <= TAILLE_LOT_FICHIERS &&
    references.every(referenceFichier) && new Set(references).size === references.length;
}
// Boîte de notifications du compte (#227) : lecture privée, écritures soumises à l’interrupteur des commandes.
const NOTIFICATIONS = 'notifications';
const ECRITURES_NOTIFICATIONS = new Set(['notifications/lire', 'notifications/effacer/preparer', 'notifications/effacer']);
const ETATS_NOTIFICATIONS = new Set(['acceptee', 'rejetee', 'occupee', 'incertaine', 'partielle', 'journal_indisponible']);
const MAX_CLES_NOTIFICATIONS = 100;
function clesNotificationsAdmises(cles) {
  return Array.isArray(cles) && cles.length >= 1 && cles.length <= MAX_CLES_NOTIFICATIONS &&
    cles.every(referenceFichier) && new Set(cles).size === cles.length;
}
const LIMITE_ENVOI = 100 * 1024 * 1024;
const RESULTATS_ENVOI = new Set(['indexe', 'refuse', 'incertain', 'quota_indisponible']);
const LIMITE_TELECHARGEMENT = 128 * 1024 * 1024;
const LECTURES = new Set(['etat', 'historique', 'historique/detail', 'tendances', 'filaments', 'fichiers-cloud', FILE_ATTENTE,
  FICHIERS_IMPRIMANTE, APERCU_IMPRIMANTE, ...APERCUS, TELECHARGER, VISIONNEUSE_AGORA, SDK_AGORA,
  ENTRETIEN, ORIGINAUX, LIRE_ORIGINAL, 'commandes/journal', NOTIFICATIONS, DIAGNOSTIC, MICROLOGICIEL].map(action => PRE + action));
const PREPARATIONS = new Map([
  ['commandes/pause/preparer', 'pause'],
  ['commandes/reprise/preparer', 'reprise'],
  ['commandes/arreter/preparer', 'arreter'],
  ...[...LANCEMENTS].map(action => ['commandes/' + action + '/preparer', action]),
  ...[...ACTIONS_REGLAGE_ACE, ...ACTIONS_FILAMENT, ...ACTIONS_CONSIGNE].map(action => ['commandes/' + action + '/preparer', action]),
]);
const ECRITURES = new Set(['compte', 'reconnexion', 'imprimante', 'certificats', 'filaments/modifier', ENVOYER,
  PREPARER_SUPPRESSION_IMPRIMANTE, CONFIRMER_SUPPRESSION_IMPRIMANTE, PREPARER_RENOMMAGE, CONFIRMER_RENOMMAGE, ...ACTIONS_CAMERA, ...GESTION_FICHIERS.keys(), 'commandes/confirmer',
  MODIFIER_FILE_ATTENTE, MODIFIER_ENTRETIEN, DEPOSER_ORIGINAL, RETIRER_ORIGINAL, CAPTURE_DIAGNOSTIC, ...PREPARATIONS.keys(),
  ...ECRITURES_NOTIFICATIONS].map(action => PRE + action));
const lecteur = fileURLToPath(new URL('./serveur/lecteur.py', import.meta.url));
const cache = { 'Cache-Control': 'private, no-store' };
const ACTIONS_COMPTE = new Set(['compte', 'reconnexion', 'dissociation']);
ECRITURES.add(PRE + 'dissociation');

function daterMesures(mesures, maintenant, archive, mqttConnecte) {
  return Object.fromEntries(Object.entries(mesures).map(([nom, { valeur, source, horodatage }]) => {
    const { age_s, fraicheur } = decrireReleve({ horodatage }, { [nom]: valeur }, maintenant);
    return [nom, { valeur, source, horodatage: age_s === null ? null : horodatage, age_s,
      fraicheur: (source === 'cloud_mqtt' ? !mqttConnecte : archive) ? 'archive'
        : source === 'cloud_catalogue' && fraicheur === 'fraiche' ? 'inconnue' : fraicheur }];
  }));
}

export function qualifierEtat(brut, maintenant = Date.now()) {
  const archive = !['disponible', 'detail_indisponible'].includes(brut.etat);
  const mqttConnecte = brut.mqtt === 'mqtt_connecte';
  return { ...brut, source: 'anycubic_cloud', seuil_ancien_s: FRAICHEUR_S,
    machine: daterMesures(brut.machine, maintenant, archive, mqttConnecte),
    ace: { ...brut.ace, boitiers: brut.ace.boitiers.map(box => ({
      ...box, mesures: daterMesures(box.mesures, maintenant, archive, mqttConnecte),
      emplacements: (box.emplacements ?? []).map(slot => ({
        ...slot, mesures: daterMesures(slot.mesures, maintenant, archive, mqttConnecte),
      })),
    })) },
  };
}

function appeler(socketPath, path, corps, limite = 64 * 1024) {
  const donnees = corps === undefined ? null : JSON.stringify(corps);
  return new Promise((ok, echec) => {
    const req = request({ socketPath, path, method: donnees === null ? 'GET' : 'POST',
      headers: donnees === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(donnees) },
      signal: AbortSignal.timeout(55_000),
    }, async res => {
      try {
        const morceaux = [];
        let taille = 0;
        for await (const bloc of res) {
          taille += bloc.length;
          if (taille > limite) throw new Error('Réponse du lecteur trop grande');
          morceaux.push(bloc);
        }
        ok({ statut: res.statusCode, donnees: JSON.parse(Buffer.concat(morceaux)) });
      } catch (err) { echec(err); }
    });
    req.on('error', echec).end(donnees);
  });
}

function transfertIndisponible(res, statut, original = false) {
  const contenu = statut === 409 ? 'Un transfert est déjà en cours. Réessayez dans quelques instants.'
    : original ? 'Original indisponible. Rouvrez la fiche puis réessayez.'
      : 'Téléchargement Cloud indisponible. Actualisez le dossier puis réessayez.';
  res.writeHead(statut, { ...cache, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(contenu);
}

async function relayerFichier(socketPath, path, res, original = false) {
  if (res.destroyed) return;
  const interruption = new AbortController();
  const annuler = () => interruption.abort();
  const retirerAnnulation = surFermetureReponse(res, annuler);
  try {
    const signal = reunirSignaux([interruption.signal, AbortSignal.timeout(95_000)]);
    const transfert = await new Promise((ok, echec) => {
      request({ socketPath, path, method: 'GET', signal }, ok).on('error', echec).end();
    });
    const taille = transfert.headers['content-length'];
    const disposition = transfert.headers['content-disposition'];
    const nomAdmis = /^attachment; filename="(fichier-cloud|original)"; filename\*=UTF-8''[a-zA-Z0-9%._~-]{1,4096}$/;
    if (transfert.statusCode !== 200 || transfert.headers['content-type'] !== 'application/octet-stream' ||
        !/^[1-9]\d{0,8}$/.test(taille ?? '') || Number(taille) > LIMITE_TELECHARGEMENT ||
        nomAdmis.exec(disposition ?? '')?.[1] !== (original ? 'original' : 'fichier-cloud')) {
      transfert.destroy();
      return transfertIndisponible(res, transfert.statusCode === 409 ? 409 : 404, original);
    }
    res.writeHead(200, { ...cache, 'Content-Type': 'application/octet-stream', 'Content-Length': taille,
      'Content-Disposition': disposition, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    await pipeline(transfert, res, { signal });
  } catch {
    if (res.destroyed || res.req?.socket?.destroyed) return;
    if (res.headersSent) res.destroy();
    else transfertIndisponible(res, 503, original);
  } finally { retirerAnnulation(); }
}

function nomEnvoi(entete, original = false) {
  if (typeof entete !== 'string' || entete.length > 2160) return null;
  try {
    const nom = decodeURIComponent(entete);
    const format = original ? /^.+\.gcode(?:\.3mf)?$/i : /\.gcode$/i;
    return nom.length <= 180 && nom.trim().length > '.gcode'.length && format.test(nom) && (!original || nom === nom.trim())
      && !/[\/\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(nom) ? nom : null;
  } catch { return null; }
}

async function relayerEnvoi(socketPath, req, res, nom, taille, chemin = '/' + ENVOYER) {
  if (res.destroyed) return;
  const interruption = new AbortController();
  const annuler = () => interruption.abort();
  const retirerAnnulation = surFermetureReponse(res, annuler);
  try {
    const signal = reunirSignaux([interruption.signal, AbortSignal.timeout(185_000)]);
    const envoi = request({ socketPath, path: chemin, method: 'POST', signal, headers: {
      'Content-Length': taille, 'Content-Type': 'application/octet-stream',
      'X-Atelier-Fichier': encodeURIComponent(nom),
    } });
    const retour = new Promise((ok, echec) => envoi.once('response', ok).once('error', echec));
    const [, reponse] = await Promise.all([pipeline(req, envoi, { signal }), retour]);
    if (reponse.statusCode !== 200) {
      reponse.resume();
      return repondreErreur(res, [400, 403, 404, 409, 429].includes(reponse.statusCode) ? reponse.statusCode : 503);
    }
    const morceaux = [];
    let recus = 0;
    for await (const bloc of reponse) {
      recus += bloc.length;
      if (recus > 1024) throw new Error('Résultat invalide');
      morceaux.push(bloc);
    }
    const resultat = JSON.parse(Buffer.concat(morceaux).toString('utf8'));
    if (chemin.startsWith('/' + DEPOSER_ORIGINAL + '?')) {
      if (resultat.etat !== 'archive') throw new Error('Dépôt incomplet');
      return repondreJson(res, 200, { etat: 'archive' }, cache);
    }
    if (!RESULTATS_ENVOI.has(resultat.etat)) throw new Error('Résultat invalide');
    const reference = resultat.etat === 'indexe' && typeof resultat.reference === 'string'
      && /^[a-f0-9]{32}$/.test(resultat.reference) ? resultat.reference : null;
    return repondreJson(res, 200, { etat: resultat.etat,
      reservation_liberee: typeof resultat.reservation_liberee === 'boolean' ? resultat.reservation_liberee : null,
      ...(reference && { reference }) }, cache);
  } catch {
    if (!res.destroyed && !res.headersSent && !res.req?.socket?.destroyed) repondreErreur(res, 503);
  } finally { retirerAnnulation(); }
}

export function creerModule({ env, dossierDonnees, journal, journalAtelier, versionPortail, coffreAtelier3d, coffreCompteAtelier3d, coffreFilaments, effacerCompteCoffreAtelier3d, importerNotificationsAtelier }) {
  const python = env.ATELIER3D_PYTHON || '/opt/atelier3d/bin/python';
  const commandesActives = env.ATELIER3D_COMMANDES === '1';
  const diagnostic = creerJournalAtelier(journal, { detail: env.IPORTAIL_LOG_DETAIL === '1', publier: journalAtelier });
  const volumeAtelier = () => resolve(cheminsDonnees(dossierDonnees).atelier);
  const environnement = volume => ({ PATH: process.env.PATH, LANG: 'C.UTF-8', ATELIER3D_DONNEES: volume,
    PYTHONNOUSERSITE: '1',
  });
  let enfant, fin, demarrage, installation, ferme = false, reessai = 0, ecritures = 0, transfertCloud = false, envoiCloud = false, gestionCloud = false;
  let operationArchive = false;
  let relance, canalInstallation, cameraContactee = false, refusMigration = null;
  const contexteRequete = new AsyncLocalStorage();
  const requetesActives = new Set();
  let generationCompte = 0, operationCompte, minuteurNotifications;

  function verifierContexte() {
    const courante = contexteRequete.getStore();
    if (courante && courante.generation !== generationCompte ||
        operationCompte && (!courante || operationCompte.requete !== courante)) {
      throw new Error('Transition de compte en cours.');
    }
  }

  function changerCompte(traiter) {
    const requete = contexteRequete.getStore();
    const operation = { requete };
    operationCompte = operation;
    generationCompte++;
    commandes.invalider();
    if (requete) requete.generation = generationCompte;
    for (const active of requetesActives) {
      if (active !== requete && !active.res.writableFinished) active.res.destroy();
    }
    operation.fin = Promise.resolve().then(traiter).finally(() => { operationCompte = null; });
    return operation.fin;
  }

  async function purgerCompte() {
    if (!effacerCompteCoffreAtelier3d) throw new Error('Coffre du compte indisponible.');
    await dissocierCompte(dossierDonnees, {
      arreter: arreterLecteur, effacerCoffre: effacerCompteCoffreAtelier3d,
    });
    cameraContactee = false;
    reessai = 0;
  }

  function reprendreDissociation() {
    if (!ferme && !operationCompte && etatDissociation(dossierDonnees) === 'purge') return changerCompte(purgerCompte);
  }

  async function servirCompte(req, res, action) {
    try {
      const estAssociation = action === 'compte';
      const estDissociation = action === 'dissociation';
      const corps = estAssociation || estDissociation ? await lireJson(req, 8192) : undefined;
      if (estDissociation && (corps?.saisie !== 'DISSOCIER' || Object.keys(corps).length !== 1)) {
        return repondreErreur(res, 400);
      }
      if (estAssociation && (typeof corps?.email !== 'string' || corps.email.length > 320 ||
          typeof corps.password !== 'string' || !corps.password || corps.password.length > 512)) {
        return repondreErreur(res, 400);
      }
      verifierContexte();
      if (operationCompte || installation || ferme) return repondreErreur(res, 409);
      const statut = await changerCompte(async () => {
        if (estDissociation) {
          await purgerCompte();
          return 200;
        }
        let etat = etatDissociation(dossierDonnees);
        if (etat === 'purge' || estAssociation && etat === 'dissocie') {
          // Un arrêt après l’écriture des nouveaux identifiants a pu laisser une association non confirmée.
          await purgerCompte();
          etat = 'dissocie';
        }
        if (!estAssociation && etat === 'dissocie') return 422;
        const { statut } = await appeler(await connecter(), '/' + action,
          estAssociation ? { email: corps.email, password: corps.password } : {});
        if (estAssociation && statut === 200) confirmerAssociation(dossierDonnees, Boolean(coffreCompteAtelier3d));
        if (statut !== 200 && statut !== 422) throw new Error('Lecteur indisponible.');
        return statut;
      });
      return repondreJson(res, statut, { ok: statut === 200 }, cache);
    } catch (err) {
      if ([400, 413].includes(err.statut)) return repondreErreur(res, err.statut);
      return repondreJson(res, 503, { etat: 'lecteur_indisponible' }, cache);
    }
  }


  function migrer() {
    try {
      migrerMateriel(cheminsMateriel(dossierDonnees, env), coffreAtelier3d);
      refusMigration = null;
    } catch (e) {
      const droits = e?.code === DROITS_MATERIEL_HISTORIQUE;
      const cause = droits ? DROITS_MATERIEL_HISTORIQUE : 'migration_indisponible';
      if (refusMigration !== cause) {
        journal(droits ? '[atelier3d] Droits du dossier trop ouverts. Matériel MQTT historique non repris.'
          : '[atelier3d] Migration du matériel client indisponible. Les fichiers non vérifiés sont conservés.');
      }
      refusMigration = cause;
    }
  }

  function lireMateriel() {
    try { return coffreAtelier3d?.lire(); }
    catch {
      diagnostic.noter('coffre_materiel_indisponible');
      return null;
    }
  }

  async function dateCertificats() {
    const mqtt = cheminsMateriel(dossierDonnees, env).mqttMonte;
    if (!mqtt) {
      try { return coffreAtelier3d?.lire()?.installeeLe ?? null; }
      catch { return null; }
    }
    const fichiers = await Promise.all(Object.values(CERTIFICATS_MQTT).map(nom => stat(join(mqtt, nom)).catch(() => null)));
    return fichiers.every(fichier => fichier?.isFile())
      ? new Date(Math.max(...fichiers.map(fichier => fichier.mtimeMs))).toISOString() : null;
  }

  async function arreterLecteur() {
    if (!enfant && demarrage) await demarrage.catch(() => {});
    const proc = enfant;
    if (!proc) return;
    proc.kill();
    const delai = setTimeout(() => proc.kill('SIGKILL'), cameraContactee ? 28_000 : 3000);
    try { await fin; } finally { clearTimeout(delai); }
  }

  async function installerCertificats() {
    const volume = volumeAtelier();
    migrer();
    const actuel = coffreAtelier3d.lire();
    const item = await telechargerMateriel(python, environnement(volume), actuel?.profil);
    if (!item.mqtt || !item.profil || ferme) throw new Error('Installation indisponible');
    // Un import a pu écrire dans le coffre pendant le téléchargement.
    if (!isDeepStrictEqual(coffreAtelier3d.lire(), actuel)) return null;
    coffreAtelier3d.ecrire(item);
    if (JSON.stringify(coffreAtelier3d.relire()) !== JSON.stringify(item)) throw new Error('Installation indisponible');

    // Isoler le changement de socket des requêtes qui arrivent pendant le remplacement.
    relance = (async () => {
      await arreterLecteur();
      reessai = 0;
      return connecter();
    })();
    try {
      const socket = await relance;
      // Amorcer la première lecture même si l’interface a été fermée pendant l’installation.
      void appeler(socket, '/etat').catch(() => {});
      return item.installeeLe;
    } finally { relance = null; }
  }

  // Suivre le lecteur actif sans le démarrer pour le Centre seul.
  function programmerNotifications(proc, socket) {
    if (!importerNotificationsAtelier || ferme || enfant !== proc) return;
    minuteurNotifications = setTimeout(async function releverNotificationsAtelier() {
      const generation = generationCompte;
      try {
        if (ferme || enfant !== proc || operationCompte || installation) return;
        const { statut, donnees } = await appeler(socket, '/notifications-centre');
        if (statut === 200 && !ferme && enfant === proc && generation === generationCompte && !operationCompte) {
          importerNotificationsAtelier(donnees);
        }
      } catch {
        // Le prochain relevé reprend après une erreur locale ou du lecteur.
      } finally {
        programmerNotifications(proc, socket);
      }
    }, 60_000);
    minuteurNotifications.unref();
  }

  async function lancer() {
    migrer();
    const prefixe = join(tmpdir(), 'atelier3d-');
    // Sur macOS, sockaddr_un réserve 104 octets, terminateur compris.
    const tmp = await mkdtemp(Buffer.byteLength(prefixe + 'XXXXXX/s') >= 104 ? '/tmp/atelier3d-' : prefixe);
    const socket = join(tmp, 's');
    let proc;
    let canalInterrompu = false;
    try {
      const chemins = cheminsMateriel(dossierDonnees, env);
      const envPython = { ...environnement(volumeAtelier()),
        ...await materialiserPourLecteur(tmp, lireMateriel(), chemins),
        ...(commandesActives && { ATELIER3D_COMMANDES: '1' }),
        ...(coffreCompteAtelier3d && { ATELIER3D_COMPTE_COFFRE: '1' }),
        ...(coffreFilaments && { ATELIER3D_CANAL_FILAMENTS: '1' }),
      };
      if (ferme) throw new Error('Lecteur arrêté');
      proc = spawn(python, ['-B', lecteur, socket], { env: envPython,
        stdio: ['ignore', 'ignore', 'pipe',
          coffreCompteAtelier3d ? 'pipe' : 'ignore',
          coffreFilaments ? 'pipe' : 'ignore'] });
      diagnostic.lire(proc.stderr);
      if (coffreCompteAtelier3d) {
        const canal = proc.stdio[3];
        connecterCompteLecteur(canal, coffreCompteAtelier3d);
        canal.once('close', () => {
          if (ferme || enfant !== proc || proc.killed || proc.exitCode !== null || proc.signalCode !== null) return;
          canalInterrompu = true;
          proc.kill();
        });
      }
      if (coffreFilaments) {
        const canal = proc.stdio[DESCRIPTEUR_FILAMENTS];
        ouvrirCanalFilaments(canal, coffreFilaments);
        canal.once('close', () => {
          if (ferme || enfant !== proc || proc.killed || proc.exitCode !== null || proc.signalCode !== null) return;
          canalInterrompu = true;
          proc.kill();
        });
      }
    } catch (e) {
      proc?.on('error', () => {});
      proc?.kill();
      await rm(tmp, { recursive: true, force: true });
      throw e;
    }
    enfant = proc;
    const fermeture = new Promise(ok => {
      proc.on('error', () => {});
      proc.once('close', ok);
    });
    fin = fermeture.finally(async () => {
      clearTimeout(minuteurNotifications);
      enfant = null;
      demarrage = null;
      reessai = canalInterrompu ? 0 : Date.now() + 10_000;
      await rm(tmp, { recursive: true, force: true });
    });
    for (let i = 0; i < 80 && enfant === proc && !ferme; i++) {
      try {
        await access(socket);
        programmerNotifications(proc, socket);
        return socket;
      }
      catch { await attendre(75); }
    }
    proc.kill();
    throw new Error('Démarrage indisponible');
  }

  async function connecter() {
    verifierContexte();
    if (!ferme && !operationCompte) await reprendreDissociation();
    verifierContexte();
    if (ferme || Date.now() < reessai) throw new Error('Lecteur indisponible');
    demarrage ??= lancer().catch(err => {
      diagnostic.noter('lecteur_indisponible');
      if (!enfant) demarrage = null;
      throw err;
    });
    return demarrage;
  }

  async function appelerCommande(chemin, corps) {
    const { statut, donnees } = await appeler(await connecter(), chemin, corps);
    if (statut !== 200) throw new Error('Lecteur indisponible');
    return donnees;
  }

  function demanderInstallation() {
    const { clientMonte, mqttMonte } = cheminsMateriel(dossierDonnees, env);
    if (clientMonte || mqttMonte || installation || operationCompte || ecritures || transfertCloud || operationArchive || ferme || !coffreAtelier3d) {
      return null;
    }
    installation = installerCertificats().finally(() => { installation = null; });
    return installation;
  }

  const commandes = new ControleCommandes({
    actif: commandesActives,
    lireEtat(action, reference) {
      if (action === 'lancer') return appelerCommande('/pilotage/prevol-cloud', { reference });
      if (LANCEMENTS.has(action)) return appelerCommande('/pilotage/prevol-source', { action, reference });
      if (ACTIONS_REGLAGE_ACE.has(action)) return appelerCommande('/pilotage/prevol-reglage-ace',
        { action, ...(action === 'modifier-bobine' && { choix: reference }) });
      if (ACTIONS_FILAMENT.has(action)) return appelerCommande('/pilotage/prevol-filament', { action, choix: reference ?? null });
      if (ACTIONS_CONSIGNE.has(action)) {
        return appelerCommande('/pilotage/prevol-consigne', { action, cible: reference.cible, valeur: reference.valeur });
      }
      return appelerCommande('/pilotage/etat', { action });
    },
    noter: entree => appelerCommande('/pilotage/journal', entree),
    async transmettre(ordre) {
      let chemin = '/pilotage/commande';
      if (ordre.action === 'lancer') chemin = '/pilotage/lancement-cloud';
      else if (LANCEMENTS.has(ordre.action)) chemin = '/pilotage/lancement-source';
      if (ACTIONS_REGLAGE_ACE.has(ordre.action)) chemin = '/pilotage/reglage-ace';
      if (ACTIONS_FILAMENT.has(ordre.action)) chemin = '/pilotage/filament';
      if (ACTIONS_CONSIGNE.has(ordre.action)) chemin = '/pilotage/consigne';
      return (await appelerCommande(chemin, ordre)).resultat;
    },
  });

  async function servirGestionFichiers(req, res, action, session) {
    if (!commandesActives) return repondreErreur(res, 403);
    if (installation || envoiCloud || transfertCloud || gestionCloud) return repondreErreur(res, 409);
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    const operations = GESTION_FICHIERS.get(action);
    if (!operations) gestionCloud = true;
    ecritures++;
    try {
      const corps = await lireJson(req, 1024);
      const groupe = operations && corps && Object.hasOwn(corps, 'references');
      if (operations) {
        const champ = operations.get(corps?.action);
        const selectionAdmise = groupe
          ? corps.action !== 'renommer' && !Object.hasOwn(corps, 'reference') && selectionFichiersAdmise(corps.references)
          : referenceFichier(corps?.reference);
        if (!selectionAdmise || champ === undefined ||
            Object.keys(corps).length !== (champ ? 3 : 2) ||
            (champ === 'nom' && (typeof corps.nom !== 'string' || corps.nom.length > 200)) ||
            (champ === 'destination' && !referenceFichier(corps.destination))) return repondreErreur(res, 400);
      } else if (!corps || !referenceFichier(corps.jeton) || Object.keys(corps).length !==
          (Object.hasOwn(corps, 'saisie') ? 2 : 1) ||
          (Object.hasOwn(corps, 'saisie') && corps.saisie !== 'SUPPRIMER')) return repondreErreur(res, 400);
      const { statut, donnees } = await appeler(await connecter(), '/' + action, { ...corps, session }, 8192);
      if (statut !== 200) return repondreErreur(res, [400, 409].includes(statut) ? statut : 503);
      if (operations) {
        const { jeton, fichier, fichiers, nouveau_nom, destination } = donnees;
        const noms = groupe ? fichiers : [fichier];
        if (!referenceFichier(jeton) || !Array.isArray(noms) ||
            noms.length !== (groupe ? corps.references.length : 1) ||
            !noms.every(nom => typeof nom === 'string' && nom.length > 0 && nom.length <= 512)) {
          return repondreErreur(res, 503);
        }
        const plan = { jeton, action: corps.action, ...(groupe ? { fichiers } : { fichier }) };
        if (corps.action === 'renommer' && typeof nouveau_nom === 'string' && nouveau_nom.length <= 512) {
          plan.nouveau_nom = nouveau_nom;
        } else if (corps.action === 'deplacer' && typeof destination === 'string' && destination.length <= 4200) {
          plan.destination = destination;
        }
        return repondreJson(res, 200, plan, cache);
      }
      if (donnees.etat === 'lot') {
        const { resultats } = donnees;
        if (!Array.isArray(resultats) || resultats.length < 2 || resultats.length > TAILLE_LOT_FICHIERS ||
            !resultats.every(etat => ETATS_FICHIER_LOT.has(etat))) return repondreErreur(res, 503);
        return repondreJson(res, 200, { etat: 'lot', resultats }, cache);
      }
      if (!ETATS_GESTION.has(donnees.etat)) return repondreErreur(res, 503);
      return repondreJson(res, 200, { etat: donnees.etat }, cache);
    } catch (err) {
      return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
    } finally {
      if (!operations) gestionCloud = false;
      ecritures--;
    }
  }

  async function servirNotifications(req, res, action, session) {
    if (!commandesActives) return repondreErreur(res, 403);
    if (installation) return repondreErreur(res, 409);
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    ecritures++;
    try {
      const corps = await lireJson(req, 8192);
      const confirmation = action === 'notifications/effacer';
      const admis = corps && !Array.isArray(corps) && typeof corps === 'object' && (confirmation
        ? Object.keys(corps).length === 2 && referenceFichier(corps.jeton) && corps.saisie === 'EFFACER'
        : Object.keys(corps).length === 1 && clesNotificationsAdmises(corps.cles));
      if (!admis) return repondreErreur(res, 400);
      const { statut, donnees } = await appeler(await connecter(), '/' + action, { ...corps, session }, 8192);
      if (statut !== 200) return repondreErreur(res, [400, 409].includes(statut) ? statut : 503);
      if (action === 'notifications/effacer/preparer') {
        const { jeton, nombre } = donnees ?? {};
        if (!referenceFichier(jeton) || !Number.isSafeInteger(nombre) || nombre !== corps.cles.length) {
          return repondreErreur(res, 503);
        }
        return repondreJson(res, 200, { jeton, nombre }, cache);
      }
      if (!ETATS_NOTIFICATIONS.has(donnees?.etat)) return repondreErreur(res, 503);
      return repondreJson(res, 200, { etat: donnees.etat }, cache);
    } catch (err) {
      return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
    } finally {
      ecritures--;
    }
  }

  async function servirSuppressionImprimante(req, res, action, session) {
    if (!commandesActives) return repondreErreur(res, 403);
    if (installation || gestionCloud) return repondreErreur(res, 409);
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    const preparation = action === PREPARER_SUPPRESSION_IMPRIMANTE;
    ecritures++;
    try {
      const corps = await lireJson(req, 256);
      if (!corps || Object.keys(corps).length !== 2 || (preparation
        ? !referenceFichier(corps.reference) || !SOURCES_IMPRIMANTE.has(corps.source)
        : !referenceFichier(corps.jeton) || corps.saisie !== 'SUPPRIMER')) return repondreErreur(res, 400);
      const { statut, donnees } = await appeler(await connecter(), '/' + action, { ...corps, session }, 4096);
      if (statut !== 200) return repondreErreur(res, [400, 409].includes(statut) ? statut : 503);
      if (preparation) {
        const { jeton, fichier } = donnees;
        if (!referenceFichier(jeton) || typeof fichier !== 'string' || !fichier || fichier.length > 512) {
          return repondreErreur(res, 503);
        }
        return repondreJson(res, 200, { jeton, fichier }, cache);
      }
      if (!ETATS_GESTION.has(donnees.etat)) return repondreErreur(res, 503);
      return repondreJson(res, 200, { etat: donnees.etat }, cache);
    } catch (err) {
      return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
    } finally { ecritures--; }
  }

  async function servirRenommage(req, res, action, session) {
    if (!commandesActives) return repondreErreur(res, 403);
    if (installation) return repondreErreur(res, 409);
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    const preparation = action === PREPARER_RENOMMAGE;
    ecritures++;
    try {
      const corps = await lireJson(req, 1024);
      if (!corps || Array.isArray(corps) || typeof corps !== 'object' || (preparation
        ? Object.keys(corps).length !== 1 || typeof corps.nom !== 'string' || !corps.nom.trim() || corps.nom.length > 256
        : Object.keys(corps).length !== 2 || !referenceFichier(corps.jeton) || corps.saisie !== 'RENOMMER')) {
        return repondreErreur(res, 400);
      }
      const { statut, donnees } = await appeler(await connecter(), '/' + action, { ...corps, session }, 4096);
      if (statut !== 200) return repondreErreur(res, [400, 409].includes(statut) ? statut : 503);
      if (preparation) {
        const { jeton, ancien, nom } = donnees;
        if (!referenceFichier(jeton) || ![ancien, nom].every(texte => typeof texte === 'string' && texte && texte.length <= 64)) {
          return repondreErreur(res, 503);
        }
        return repondreJson(res, 200, { jeton, ancien, nom }, cache);
      }
      if (!ETATS_GESTION.has(donnees.etat)) return repondreErreur(res, 503);
      return repondreJson(res, 200, { etat: donnees.etat }, cache);
    } catch (err) {
      return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
    } finally { ecritures--; }
  }

  async function servirActionCamera(req, res, action, session) {
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    if (installation && action !== 'camera/fermer') return repondreErreur(res, 409);
    ecritures++;
    try {
      const corps = await lireJson(req, 256);
      if (action === 'camera/echec') {
        if (!corps || Object.keys(corps).length !== 2 || !referenceFichier(corps.lecteur) || !ECHECS_CAMERA.has(corps.raison)) {
          return repondreErreur(res, 400);
        }
        diagnostic.noter('camera_' + corps.raison);
        return repondreJson(res, 200, { etat: 'notee' }, cache);
      }
      const ouvrir = action === 'camera/ouvrir';
      if (!corps || Object.keys(corps).length !== (ouvrir ? 2 : 1) || !referenceFichier(corps.lecteur) ||
          (ouvrir && !referenceFichier(corps.imprimante))) return repondreErreur(res, 400);
      if (ouvrir) cameraContactee = true;
      const { statut, donnees } = await appeler(await connecter(), '/' + action, { ...corps, session }, 8192);
      if (statut !== 200 || !ETATS_CAMERA.has(donnees?.etat)) return repondreErreur(res, 503);
      const reponse = { etat: donnees.etat };
      if (ouvrir && reponse.etat === 'ouverte') {
        const { appid, channel, rtc_token, client_uid, printer_uid,
          encryption_mode, encryption_key, encryption_kdf_salt, duree_s } = donnees.session;
        reponse.session = { appid, channel, rtc_token, client_uid, printer_uid,
          encryption_mode, encryption_key, encryption_kdf_salt, duree_s };
      }
      // Seules la raison d’échec et les étapes de démarrage, d’un jeu fixe d’identifiants, sortent du lecteur.
      if (ouvrir && reponse.etat === 'indisponible') reponse.echec = projeterEchec(donnees.echec);
      if (action === 'camera/diagnostic') reponse.diagnostic = projeterEtapesCamera(donnees.diagnostic);
      return repondreJson(res, 200, reponse, cache);
    } catch (err) {
      return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
    } finally { ecritures--; }
  }

  async function servirDiagnostic(req, res, action) {
    const capture = action === CAPTURE_DIAGNOSTIC;
    if (capture && installation) return repondreErreur(res, 409);
    if (capture) ecritures++;
    try {
      const corps = capture ? await lireJson(req, 64) : undefined;
      if (capture && (!corps || Array.isArray(corps) || typeof corps !== 'object' || Object.keys(corps).length)) {
        return repondreErreur(res, 400);
      }
      const { statut, donnees } = await appeler(await connecter(), '/' + action, corps, 512 * 1024);
      if (capture) {
        if (statut === 409) return repondreErreur(res, 409);
        if (statut !== 200 || donnees?.etat !== 'demarree') return repondreErreur(res, 503);
        return repondreJson(res, 200, { etat: 'demarree' }, cache);
      }
      if (statut !== 200) return repondreErreur(res, 503);
      return repondreJson(res, 200, projeterDiagnostic(donnees), cache);
    } catch (err) {
      return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
    } finally {
      if (capture) ecritures--;
    }
  }

  async function servirMicrologiciel(res) {
    try {
      const { statut, donnees } = await appeler(await connecter(), '/' + MICROLOGICIEL, undefined, 64 * 1024);
      if (statut !== 200) return repondreErreur(res, 503);
      return repondreJson(res, 200, projeterMicrologiciel(donnees), cache);
    } catch { return repondreErreur(res, 503); }
  }

  async function servirFileAttente(req, res, action, chemin, imprimante) {
    const ecriture = action === MODIFIER_FILE_ATTENTE;
    if (ecriture && !commandesActives) return repondreErreur(res, 403);
    if (ecriture && installation) return repondreErreur(res, 409);
    if (ecriture) ecritures++;
    try {
      const corps = ecriture ? await lireJson(req, 192) : undefined;
      if (ecriture && (!corps || Object.keys(corps).length !== 3 || !ACTIONS_FILE_ATTENTE.has(corps.action)
          || !referenceFichier(corps.imprimante) || !referenceFichier(corps.reference))) return repondreErreur(res, 400);
      const { statut, donnees } = await appeler(await connecter(), chemin, corps);
      if (statut !== 200) return repondreErreur(res, [400, 409].includes(statut) ? statut : 503);
      const cible = corps?.imprimante ?? imprimante;
      const entrees = donnees?.entrees;
      if (donnees?.imprimante !== cible || !Array.isArray(entrees) || entrees.length > 30 ||
          !entrees.every(e => referenceFichier(e?.reference) && typeof e.nom === 'string' && e.nom.length >= 1 && e.nom.length <= 512 &&
            (e.a_verifier === undefined || e.a_verifier === true))) {
        return repondreErreur(res, 503);
      }
      return repondreJson(res, 200, { imprimante: cible,
        entrees: entrees.map(({ reference, nom, a_verifier }) => ({ reference, nom, ...(a_verifier && { a_verifier }) })),
      }, cache);
    } catch (e) {
      return repondreErreur(res, [400, 413].includes(e.statut) ? e.statut : 503);
    } finally { if (ecriture) ecritures--; }
  }

  async function servirCommande(req, res, action, sessionId) {
    if (!commandesActives) {
      if (action !== 'commandes/journal') return repondreErreur(res, 403);
      const reponse = await appelerCommande('/pilotage/journal').catch(() => null);
      const journal = Array.isArray(reponse?.journal) ? reponse.journal.filter(
        ligne => ['ouvrir-camera', 'fermer-camera'].includes(ligne?.action)) : [];
      return repondreJson(res, 200, { actives: false, journal }, cache);
    }
    if (installation) return repondreErreur(res, 409);
    if (action === 'commandes/journal') {
      const { journal } = await appelerCommande('/pilotage/journal');
      return repondreJson(res, 200, { actives: true, journal }, cache);
    }
    ecritures++;
    try {
      if (PREPARATIONS.has(action)) {
        const preparation = PREPARATIONS.get(action);
        if (LANCEMENTS.has(preparation)) {
          const corps = await lireJson(req, 128);
          if (!corps || Object.keys(corps).length !== 1 || typeof corps.reference !== 'string'
              || !/^[a-f0-9]{32}$/.test(corps.reference)) return repondreErreur(res, 400);
          return repondreJson(res, 200, await commandes.preparer(preparation, sessionId, corps.reference), cache);
        }
        if (action === 'commandes/modifier-bobine/preparer') {
          const corps = await lireJson(req, 128);
          if (!choixBobineAdmis(corps)) return repondreErreur(res, 400);
          return repondreJson(res, 200, await commandes.preparer('modifier-bobine', sessionId, corps), cache);
        }
        if (action === 'commandes/charger/preparer') {
          const corps = await lireJson(req, 128);
          if (!corps || Object.keys(corps).length !== 1 || !emplacementAdmis(corps.emplacement)) {
            return repondreErreur(res, 400);
          }
          return repondreJson(res, 200, await commandes.preparer('charger', sessionId, corps.emplacement), cache);
        }
        if (ACTIONS_CONSIGNE.has(PREPARATIONS.get(action))) {
          const consigne = PREPARATIONS.get(action);
          const corps = await lireJson(req, 128);
          if (!corps || Object.keys(corps).length !== 1 || !consigneAdmise(consigne, corps.reference)) {
            return repondreErreur(res, 400);
          }
          return repondreJson(res, 200, await commandes.preparer(consigne, sessionId, corps.reference), cache);
        }
        if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) !== 0) {
          return repondreErreur(res, 400);
        }
        return repondreJson(res, 200, await commandes.preparer(PREPARATIONS.get(action), sessionId), cache);
      }
      const corps = await lireJson(req, 128);
      if (!corps || Object.keys(corps).some(cle => cle !== 'jeton' && cle !== 'saisie')
          || typeof corps.jeton !== 'string' || !/^[a-f0-9]{32}$/.test(corps.jeton)
          || (Object.hasOwn(corps, 'saisie') && ![...SAISIES.values()].includes(corps.saisie))) {
        return repondreErreur(res, 400);
      }
      return repondreJson(res, 200, { resultat: await commandes.executer(corps.jeton, sessionId, corps.saisie) }, cache);
    } finally { ecritures--; }
  }

  async function arreter() {
    ferme = true;
    clearTimeout(minuteurNotifications);
    if (installation) await installation.catch(() => {});
    const fermerCanal = await canalInstallation;
    canalInstallation = null;
    await fermerCanal?.();
    await operationCompte?.fin.catch(() => {});
    await arreterLecteur();
  }

  const api = {
    demarrer() {
      if (canalInstallation || !coffreAtelier3d) return canalInstallation;
      ferme = false;
      reessai = 0;
      migrer();
      void Promise.resolve().then(reprendreDissociation)
        .catch(() => journal('[atelier3d] Dissociation du compte incomplète.'));
      canalInstallation = ouvrirInstallationLocale(dossierDonnees, async () => {
        const enCours = demanderInstallation();
        if (!enCours) return 409;
        return (await enCours) === null ? 409 : 200;
      }).catch(() => { journal('[atelier3d] Canal d’installation local indisponible.'); });
      if (coffreFilaments) {
        void access(join(volumeAtelier(), 'private', 'fiches-filament.json'))
          .then(() => connecter()).catch(() => {});
      }
      return canalInstallation;
    },
    suspendre: arreter,
    diagnosticMigrationMqtt: () => refusMigration === DROITS_MATERIEL_HISTORIQUE ? refusMigration : null,
    accepte: chemin => LECTURES.has(chemin) || ECRITURES.has(chemin),
    async servir(req, res, url, contexte) {
      const requete = { res, generation: generationCompte };
      requetesActives.add(requete);
      const retirer = () => requetesActives.delete(requete);
      res.once('finish', retirer);
      surFermetureReponse(res, retirer);
      return contexteRequete.run(requete, () => servirRequete(req, res, url, contexte));
    },
    async servirRequete(req, res, url, contexte) {
      res.setHeader('Cache-Control', cache['Cache-Control']);
      const action = url.pathname.slice(PRE.length);
      const methodes = action === 'certificats' ? ['GET', 'POST'] : [LECTURES.has(url.pathname) ? 'GET' : 'POST'];
      if (!methodes.includes(req.method)) {
        res.setHeader('Allow', methodes.join(', '));
        return repondreErreur(res, 405);
      }
      let chemin = '/' + action;
      if (action === 'historique') {
        const page = url.searchParams.get('page');
        const imprimante = url.searchParams.get('imprimante');
        if (url.searchParams.size !== 2 || !/^(?:[1-9]\d{0,2}|1000)$/.test(page ?? '') ||
            !/^[a-f0-9]{32}$/.test(imprimante ?? '')) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams({ page, imprimante });
      } else if (action === NOTIFICATIONS) {
        const page = url.searchParams.get('page');
        const imprimante = url.searchParams.get('imprimante');
        if (url.searchParams.size !== 2 || !/^(?:[1-9]\d?|1\d\d|2[0-4]\d|250)$/.test(page ?? '') ||
            !/^[a-f0-9]{32}$/.test(imprimante ?? '')) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams({ page, imprimante });
      } else if (action === 'tendances') {
        const jours = url.searchParams.get('jours');
        const imprimante = url.searchParams.get('imprimante');
        if (url.searchParams.size !== 2 || !['7', '30'].includes(jours) ||
            !/^[a-f0-9]{32}$/.test(imprimante ?? '')) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams({ jours, imprimante });
      } else if (action === 'filaments' && url.search) {
        const ref = url.searchParams.get('ref');
        if (url.searchParams.size !== 1 || !/^(?:fab-)?[a-f0-9]{32}$/.test(ref ?? '')) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams({ ref });
      } else if ([FILE_ATTENTE, ENTRETIEN, MODIFIER_ENTRETIEN].includes(action)) {
        const imprimante = url.searchParams.get('imprimante');
        if (url.searchParams.size !== 1 || !referenceFichier(imprimante)) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams({ imprimante });
      } else if (action === 'fichiers-cloud') {
        const page = url.searchParams.get('page');
        const dossier = url.searchParams.get('dossier');
        if (url.searchParams.size !== 2 || !/^(?:[1-9]\d{0,2}|1000)$/.test(page ?? '') ||
            !/^(?:racine|[a-f0-9]{32})$/.test(dossier ?? '')) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams({ page, dossier });
      } else if (action === FICHIERS_IMPRIMANTE || action === APERCU_IMPRIMANTE) {
        const source = url.searchParams.get('source');
        const champ = action === FICHIERS_IMPRIMANTE ? 'dossier' : 'ref';
        const ref = url.searchParams.get(champ);
        const racine = champ === 'dossier' && ref === 'racine';
        if (url.searchParams.size !== 2 || !SOURCES_IMPRIMANTE.has(source) || (!racine && !referenceFichier(ref))) {
          return repondreErreur(res, 400);
        }
        chemin += '?' + new URLSearchParams({ source, [champ]: ref });
      } else if ([ORIGINAUX, LIRE_ORIGINAL, DEPOSER_ORIGINAL, RETIRER_ORIGINAL].includes(action)) {
        const ref = url.searchParams.get('ref');
        const avecOriginal = action === LIRE_ORIGINAL || action === RETIRER_ORIGINAL;
        const original = url.searchParams.get('original');
        if (url.searchParams.size !== (avecOriginal ? 2 : 1) || !referenceFichier(ref) ||
            (avecOriginal && !/^[a-f0-9]{64}$/.test(original ?? ''))) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams(avecOriginal ? { ref, original } : { ref });
      } else if (APERCUS.has(action) || action === TELECHARGER || action === 'historique/detail') {
        const ref = url.searchParams.get('ref');
        if (url.searchParams.size !== 1 || !/^[a-f0-9]{32}$/.test(ref ?? '')) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams({ ref });
      } else if (url.search) return repondreErreur(res, 400);
      if (operationCompte) return repondreErreur(res, 409);
      if (ACTIONS_COMPTE.has(action)) return servirCompte(req, res, action);
      if (action === VISIONNEUSE_AGORA || action === SDK_AGORA) return servirCameraAgora(res, action);
      if (ACTIONS_CAMERA.has(action)) return servirActionCamera(req, res, action, contexte?.sessionId);
      if (action === DIAGNOSTIC || action === CAPTURE_DIAGNOSTIC) return servirDiagnostic(req, res, action);
      if (action === MICROLOGICIEL) return servirMicrologiciel(res);
      if (action === FILE_ATTENTE || action === MODIFIER_FILE_ATTENTE) {
        return servirFileAttente(req, res, action, chemin, url.searchParams.get('imprimante'));
      }
      if (action === ENTRETIEN || action === MODIFIER_ENTRETIEN) {
        const modification = action === MODIFIER_ENTRETIEN;
        if (modification && installation) return repondreErreur(res, 409);
        if (modification) ecritures++;
        try {
          const corps = modification ? await lireJson(req, 4096) : undefined;
          if (modification && (!corps || Array.isArray(corps) || typeof corps !== 'object'))
            return repondreErreur(res, 400);
          const calendrier = contexte?.calendrierPortail?.();
          if (!calendrier) return repondreErreur(res, 503);
          chemin += '&' + new URLSearchParams(calendrier);
          const { statut, donnees } = await appeler(await connecter(), chemin, corps, TAILLE_CARNET);
          if (statut === 200) return repondreJson(res, 200, donnees, cache);
          return repondreErreur(res, [400, 404, 409].includes(statut) ? statut : 503);
        } catch (err) {
          return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
        } finally {
          if (modification) ecritures--;
        }
      }
      if (GESTION_FICHIERS.has(action)) return servirGestionFichiers(req, res, action, contexte?.sessionId);
      if (ECRITURES_NOTIFICATIONS.has(action)) return servirNotifications(req, res, action, contexte?.sessionId);
      if (action === PREPARER_SUPPRESSION_IMPRIMANTE || action === CONFIRMER_SUPPRESSION_IMPRIMANTE) {
        return servirSuppressionImprimante(req, res, action, contexte?.sessionId);
      }
      if (action === PREPARER_RENOMMAGE || action === CONFIRMER_RENOMMAGE) {
        return servirRenommage(req, res, action, contexte?.sessionId);
      }
      if (action === ORIGINAUX || action === RETIRER_ORIGINAL) {
        const retrait = action === RETIRER_ORIGINAL;
        if (retrait && !commandesActives) return repondreErreur(res, 403);
        if (retrait && (operationArchive || installation)) return repondreErreur(res, 409);
        if (retrait) {
          operationArchive = true;
          ecritures++;
        }
        try {
          if (retrait) {
            const corps = await lireJson(req, 64);
            if (!corps || Array.isArray(corps) || typeof corps !== 'object' || Object.keys(corps).length)
              return repondreErreur(res, 400);
          }
          const { statut, donnees } = await appeler(await connecter(), chemin, retrait ? {} : undefined);
          if (statut === 200) return repondreJson(res, 200, donnees, cache);
          return repondreErreur(res, [400, 403, 404, 409].includes(statut) ? statut : 503);
        } catch (err) {
          return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
        } finally {
          if (retrait) {
            operationArchive = false;
            ecritures--;
          }
        }
      }
      if (action === LIRE_ORIGINAL) {
        if (operationArchive || installation) return transfertIndisponible(res, 409, true);
        operationArchive = true;
        try { return await relayerFichier(await connecter(), chemin, res, true); }
        catch { if (!res.destroyed) return transfertIndisponible(res, 503, true); }
        finally { operationArchive = false; }
      }
      if (action === ENVOYER || action === DEPOSER_ORIGINAL) {
        const original = action === DEPOSER_ORIGINAL;
        if (!commandesActives) return repondreErreur(res, 403);
        const nom = nomEnvoi(req.headers['x-atelier-fichier'], original);
        const longueur = req.headers['content-length'];
        const taille = /^[1-9]\d{0,8}$/.test(longueur ?? '') ? Number(longueur) : 0;
        if (taille > LIMITE_ENVOI) return repondreErreur(res, 413);
        if (!taille || !nom || req.headers['content-type'] !== 'application/octet-stream'
            || req.headers['content-encoding'] || req.headers['transfer-encoding']) return repondreErreur(res, 400);
        if (installation || (original ? operationArchive : envoiCloud || gestionCloud)) return repondreErreur(res, 409);
        if (original) {
          contexte?.prolongerReception?.();
          operationArchive = true;
        } else envoiCloud = true;
        ecritures++;
        try { return await relayerEnvoi(await connecter(), req, res, nom, taille, chemin); }
        catch { if (!res.destroyed) return repondreErreur(res, 503); }
        finally {
          if (original) operationArchive = false;
          else envoiCloud = false;
          ecritures--;
        }
      }
      if (action === TELECHARGER) {
        if (transfertCloud || gestionCloud || installation) return transfertIndisponible(res, 409);
        transfertCloud = true;
        try { return await relayerFichier(await connecter(), chemin, res); }
        catch { if (!res.destroyed) return transfertIndisponible(res, 503); }
        finally { transfertCloud = false; }
      }
      if (action === 'filaments' || action === 'filaments/modifier') {
        const ecriture = action === 'filaments/modifier';
        if (ecriture && installation) return repondreErreur(res, 409);
        if (ecriture) ecritures++;
        try {
          const corps = ecriture ? await lireJson(req, 144 * 1024) : undefined;
          const { statut, donnees } = await appeler(await connecter(), chemin, corps, 144 * 1024);
          if (statut === 200) return repondreJson(res, 200, donnees, cache);
          return repondreErreur(res, [400, 404, 413].includes(statut) ? statut : 503);
        } catch (err) {
          return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
        } finally {
          if (ecriture) ecritures--;
        }
      }
      if (action.startsWith('commandes/')) {
        try { return await servirCommande(req, res, action, contexte?.sessionId); }
        catch (err) {
          if ([400, 413].includes(err.statut)) return repondreErreur(res, err.statut);
          if (err.code === 'journal_indisponible') {
            return repondreJson(res, 503, { erreur: err.code }, cache);
          }
          if (['etat_ancien', 'etat_incompatible', 'tache_modifiee', 'confirmation_invalide',
            'commande_en_cours', 'frequence_limitee', 'confirmations_limitees'].includes(err.code)) {
            return repondreJson(res, 409, { erreur: err.code }, cache);
          }
          return repondreErreur(res, 503);
        }
      }
      if (action === 'certificats') {
        if (req.method === 'GET') {
          const date = await dateCertificats();
          return repondreJson(res, 200, { installee_le: date, en_cours: Boolean(installation),
            ...(!date && refusMigration && { etat: 'a_reinstaller' }),
            ...(!date && refusMigration === DROITS_MATERIEL_HISTORIQUE && { cause: refusMigration }),
          }, cache);
        }
        if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) !== 0) {
          return repondreErreur(res, 400);
        }
        const { clientMonte, mqttMonte } = cheminsMateriel(dossierDonnees, env);
        if (clientMonte || mqttMonte) {
          return repondreErreur(res, 409, 'L’installation nécessite le volume géré de l’Atelier 3D.');
        }
        const enCours = demanderInstallation();
        if (!enCours) return repondreErreur(res, 409);
        try {
          const installee_le = await enCours;
          if (installee_le === null) return repondreErreur(res, 409, 'Le matériel a changé pendant le téléchargement.');
          return repondreJson(res, 200, { installee_le }, cache);
        } catch {
          return repondreJson(res, 503, { erreur: 'Installation des certificats indisponible.' }, cache);
        }
      }
      const ecriture = req.method === 'POST';
      if (ecriture && installation) return repondreErreur(res, 409);
      if (ecriture) ecritures++;
      try {
        const corps = action === 'imprimante' ? await lireJson(req, 8192) : undefined;
        if (action === 'imprimante' && (typeof corps?.id !== 'string' || !/^[a-f0-9]{32}$/.test(corps.id))) {
          return repondreErreur(res, 400);
        }
        const { statut, donnees } = await appeler(await (relance ?? connecter()), chemin,
          action === 'imprimante' ? { id: corps.id } : undefined,
          APERCUS.has(action) || action === APERCU_IMPRIMANTE ? 720 * 1024
            : action === FICHIERS_IMPRIMANTE ? 1024 * 1024 : action === 'fichiers-cloud' ? 512 * 1024 : undefined);
        if (action === APERCU_IMPRIMANTE) {
          if (statut !== 200 || typeof donnees.image !== 'string') return repondreErreur(res, 404);
          const image = Buffer.from(donnees.image, 'base64');
          const png = donnees.format === 'png' && image.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
          const jpeg = donnees.format === 'jpeg' && image.subarray(0, 2).toString('hex') === 'ffd8' &&
            image.subarray(-2).toString('hex') === 'ffd9';
          if (image.length < 33 || image.length > 512 * 1024 || (!png && !jpeg)) return repondreErreur(res, 404);
          res.writeHead(200, { ...cache, 'Content-Type': png ? 'image/png' : 'image/jpeg', 'Content-Length': image.length,
            'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
          return res.end(image);
        }
        if (APERCUS.has(action)) {
          if (statut !== 200 || typeof donnees.png !== 'string') return repondreErreur(res, 404);
          const image = Buffer.from(donnees.png, 'base64');
          if (image.length < 33 || image.length > 512 * 1024 ||
              image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return repondreErreur(res, 404);
          res.writeHead(200, { ...cache, 'Content-Type': 'image/png', 'Content-Length': image.length,
            'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
          return res.end(image);
        }
        if (ecriture) {
          if (statut !== 200 && statut !== 422) throw new Error('Lecteur indisponible');
          return repondreJson(res, statut, { ok: statut === 200 }, cache);
        }
        if (statut !== 200) throw new Error('Lecteur indisponible');
        if (['historique', 'historique/detail', 'tendances', 'fichiers-cloud', FICHIERS_IMPRIMANTE, NOTIFICATIONS].includes(action)) {
          return repondreJson(res, 200, donnees, cache);
        }
        return repondreJson(res, 200, {
          ...qualifierEtat(donnees), version: versionPortail, commandes_actives: commandesActives,
        }, cache);
      } catch (err) {
        if ([400, 413].includes(err.statut)) return repondreErreur(res, err.statut);
        return repondreJson(res, 503, { etat: 'lecteur_indisponible' }, cache);
      } finally {
        if (ecriture) ecritures--;
      }
    },
    arreter,
  };
  const { servirRequete, ...module } = api;
  return module;
}
