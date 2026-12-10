import { repondreJson, repondreErreur, lireJson } from '../../server/socle.js';
import { ACTIONS_CONSIGNE, choixBobineAdmis, consigneAdmise, emplacementAdmis, LANCEMENTS, SAISIE_LANCEMENT } from './commandes.mjs';
import { projeterEtapesCamera, projeterEchec } from './camera-agora.mjs';
import { projeterDiagnostic } from './diagnostic-rapports.mjs';
import { projeterMicrologiciel } from './micrologiciel.mjs';
import { SOURCES_IMPRIMANTE, PREPARER_SUPPRESSION_IMPRIMANTE, PREPARER_RENOMMAGE, MODIFIER_FILE_ATTENTE,
  CAPTURE_DIAGNOSTIC, MICROLOGICIEL, ACTIONS_FILE_ATTENTE, ECHECS_CAMERA, ETATS_CAMERA, GESTION_FICHIERS,
  ETATS_GESTION, ETATS_FICHIER_LOT, TAILLE_LOT_FICHIERS, referenceFichier, selectionFichiersAdmise,
  ETATS_NOTIFICATIONS, clesNotificationsAdmises, PREPARATIONS, cache } from './contrat-routes.mjs';

export function creerRoutesCommandes({ operations, commandesActives, diagnostic, connecter, appelerCommande,
  commandes, appeler }) {
  async function servirGestionFichiers(req, res, action, session) {
    if (!commandesActives) return repondreErreur(res, 403);
    if (operations.installation || operations.envoiCloud || operations.transfertCloud || operations.gestionCloud) return repondreErreur(res, 409);
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    const champsOperation = GESTION_FICHIERS.get(action);
    if (!champsOperation) operations.gestionCloud = true;
    operations.ecritures++;
    try {
      const corps = await lireJson(req, 1024);
      const groupe = champsOperation && corps && Object.hasOwn(corps, 'references');
      if (champsOperation) {
        const champ = champsOperation.get(corps?.action);
        const selectionAdmise = groupe
          ? corps.action !== 'renommer' && !Object.hasOwn(corps, 'reference') && selectionFichiersAdmise(corps.references)
          : referenceFichier(corps?.reference);
        if (!selectionAdmise || champ === undefined ||
            Object.keys(corps).length !== (champ ? 3 : 2) ||
            (champ === 'nom' && (typeof corps.nom !== 'string' || corps.nom.length > 200)) ||
            (champ === 'destination' && !referenceFichier(corps.destination))) return repondreErreur(res, 400);
      } else if (!corps || !referenceFichier(corps.jeton) || Object.keys(corps).length !== 1) return repondreErreur(res, 400);
      const { statut, donnees } = await appeler(await connecter(), '/' + action, { ...corps, session }, 8192);
      if (statut !== 200) return repondreErreur(res, [400, 409].includes(statut) ? statut : 503);
      if (champsOperation) {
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
      if (!champsOperation) operations.gestionCloud = false;
      operations.ecritures--;
    }
  }

  async function servirNotifications(req, res, action, session) {
    if (!commandesActives) return repondreErreur(res, 403);
    if (operations.installation) return repondreErreur(res, 409);
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    operations.ecritures++;
    try {
      const corps = await lireJson(req, 8192);
      const confirmation = action === 'notifications/effacer';
      const admis = corps && !Array.isArray(corps) && typeof corps === 'object' && (confirmation
        ? Object.keys(corps).length === 1 && referenceFichier(corps.jeton)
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
      operations.ecritures--;
    }
  }

  async function servirSuppressionImprimante(req, res, action, session) {
    if (!commandesActives) return repondreErreur(res, 403);
    if (operations.installation || operations.gestionCloud) return repondreErreur(res, 409);
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    const preparation = action === PREPARER_SUPPRESSION_IMPRIMANTE;
    operations.ecritures++;
    try {
      const corps = await lireJson(req, 256);
      if (!corps || Object.keys(corps).length !== (preparation ? 2 : 1) || (preparation
        ? !referenceFichier(corps.reference) || !SOURCES_IMPRIMANTE.has(corps.source)
        : !referenceFichier(corps.jeton))) return repondreErreur(res, 400);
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
    } finally { operations.ecritures--; }
  }

  async function servirRenommage(req, res, action, session) {
    if (!commandesActives) return repondreErreur(res, 403);
    if (operations.installation) return repondreErreur(res, 409);
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    const preparation = action === PREPARER_RENOMMAGE;
    operations.ecritures++;
    try {
      const corps = await lireJson(req, 1024);
      if (!corps || Array.isArray(corps) || typeof corps !== 'object' || (preparation
        ? Object.keys(corps).length !== 1 || typeof corps.nom !== 'string' || !corps.nom.trim() || corps.nom.length > 256
        : Object.keys(corps).length !== 1 || !referenceFichier(corps.jeton))) {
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
    } finally { operations.ecritures--; }
  }

  async function servirActionCamera(req, res, action, session) {
    if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) return repondreErreur(res, 401);
    if (operations.installation && action !== 'camera/fermer') return repondreErreur(res, 409);
    operations.ecritures++;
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
      if (ouvrir) operations.cameraContactee = true;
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
    } finally { operations.ecritures--; }
  }

  async function servirDiagnostic(req, res, action) {
    const capture = action === CAPTURE_DIAGNOSTIC;
    if (capture && operations.installation) return repondreErreur(res, 409);
    if (capture) operations.ecritures++;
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
      if (capture) operations.ecritures--;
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
    if (ecriture && operations.installation) return repondreErreur(res, 409);
    if (ecriture) operations.ecritures++;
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
    } finally { if (ecriture) operations.ecritures--; }
  }

  async function servirCommande(req, res, action, sessionId) {
    if (!commandesActives) {
      if (action !== 'commandes/journal') return repondreErreur(res, 403);
      const reponse = await appelerCommande('/pilotage/journal').catch(() => null);
      const journal = Array.isArray(reponse?.journal) ? reponse.journal.filter(
        ligne => ['ouvrir-camera', 'fermer-camera'].includes(ligne?.action)) : [];
      return repondreJson(res, 200, { actives: false, journal }, cache);
    }
    if (operations.installation) return repondreErreur(res, 409);
    if (action === 'commandes/journal') {
      const { journal } = await appelerCommande('/pilotage/journal');
      return repondreJson(res, 200, { actives: true, journal }, cache);
    }
    operations.ecritures++;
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
          || (Object.hasOwn(corps, 'saisie') && corps.saisie !== SAISIE_LANCEMENT)) {
        return repondreErreur(res, 400);
      }
      return repondreJson(res, 200, { resultat: await commandes.executer(corps.jeton, sessionId, corps.saisie) }, cache);
    } finally { operations.ecritures--; }
  }

  return { servirGestionFichiers, servirNotifications, servirSuppressionImprimante, servirRenommage,
  servirActionCamera, servirDiagnostic, servirMicrologiciel, servirFileAttente, servirCommande };
}
