import { repondreJson, repondreErreur, lireJson } from '../../server/socle.js';
import { SDK_AGORA, servirCameraAgora, VISIONNEUSE_AGORA } from './camera-agora.mjs';
import { cheminsMateriel, DROITS_MATERIEL_HISTORIQUE } from './materiel-client.mjs';
import { PRE, APERCUS, FICHIERS_IMPRIMANTE, APERCU_IMPRIMANTE, SOURCES_IMPRIMANTE,
  PREPARER_SUPPRESSION_IMPRIMANTE, CONFIRMER_SUPPRESSION_IMPRIMANTE, PREPARER_RENOMMAGE, CONFIRMER_RENOMMAGE,
  TELECHARGER, ENVOYER, ORIGINAUX, LIRE_ORIGINAL, DEPOSER_ORIGINAL, RETIRER_ORIGINAL, FILE_ATTENTE,
  MODIFIER_FILE_ATTENTE, DIAGNOSTIC, CAPTURE_DIAGNOSTIC, MICROLOGICIEL, ENTRETIEN, MODIFIER_ENTRETIEN,
  TAILLE_CARNET, ACTIONS_CAMERA, GESTION_FICHIERS, referenceFichier, NOTIFICATIONS, ECRITURES_NOTIFICATIONS,
  LIMITE_ENVOI, LECTURES, cache, ACTIONS_COMPTE } from './contrat-routes.mjs';

export function creerRouteur({ operations, actions, env, dossierDonnees, versionPortail, commandesActives,
  servirCompte, dateCertificats, connecter, demanderInstallation, qualifierEtat, appeler, relayerFichier,
  nomEnvoi, relayerEnvoi, transfertIndisponible }) {
  return async function servirRequete(req, res, url, contexte) {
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
    if (operations.operationCompte) return repondreErreur(res, 409);
    if (ACTIONS_COMPTE.has(action)) return servirCompte(req, res, action);
    if (action === VISIONNEUSE_AGORA || action === SDK_AGORA) return servirCameraAgora(res, action);
    if (ACTIONS_CAMERA.has(action)) return actions.servirActionCamera(req, res, action, contexte?.sessionId);
    if (action === DIAGNOSTIC || action === CAPTURE_DIAGNOSTIC) return actions.servirDiagnostic(req, res, action);
    if (action === MICROLOGICIEL) return actions.servirMicrologiciel(res);
    if (action === FILE_ATTENTE || action === MODIFIER_FILE_ATTENTE) {
      return actions.servirFileAttente(req, res, action, chemin, url.searchParams.get('imprimante'));
    }
    if (action === ENTRETIEN || action === MODIFIER_ENTRETIEN) {
      const modification = action === MODIFIER_ENTRETIEN;
      if (modification && operations.installation) return repondreErreur(res, 409);
      if (modification) operations.ecritures++;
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
        if (modification) operations.ecritures--;
      }
    }
    if (GESTION_FICHIERS.has(action)) return actions.servirGestionFichiers(req, res, action, contexte?.sessionId);
    if (ECRITURES_NOTIFICATIONS.has(action)) return actions.servirNotifications(req, res, action, contexte?.sessionId);
    if (action === PREPARER_SUPPRESSION_IMPRIMANTE || action === CONFIRMER_SUPPRESSION_IMPRIMANTE) {
      return actions.servirSuppressionImprimante(req, res, action, contexte?.sessionId);
    }
    if (action === PREPARER_RENOMMAGE || action === CONFIRMER_RENOMMAGE) {
      return actions.servirRenommage(req, res, action, contexte?.sessionId);
    }
    if (action === ORIGINAUX || action === RETIRER_ORIGINAL) {
      const retrait = action === RETIRER_ORIGINAL;
      if (retrait && !commandesActives) return repondreErreur(res, 403);
      if (retrait && (operations.operationArchive || operations.installation)) return repondreErreur(res, 409);
      if (retrait) {
        operations.operationArchive = true;
        operations.ecritures++;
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
          operations.operationArchive = false;
          operations.ecritures--;
        }
      }
    }
    if (action === LIRE_ORIGINAL) {
      if (operations.operationArchive || operations.installation) return transfertIndisponible(res, 409, true);
      operations.operationArchive = true;
      try { return await relayerFichier(await connecter(), chemin, res, true); }
      catch { if (!res.destroyed) return transfertIndisponible(res, 503, true); }
      finally { operations.operationArchive = false; }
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
      if (operations.installation || (original ? operations.operationArchive : operations.envoiCloud || operations.gestionCloud)) return repondreErreur(res, 409);
      if (original) {
        contexte?.prolongerReception?.();
        operations.operationArchive = true;
      } else operations.envoiCloud = true;
      operations.ecritures++;
      try { return await relayerEnvoi(await connecter(), req, res, nom, taille, chemin); }
      catch { if (!res.destroyed) return repondreErreur(res, 503); }
      finally {
        if (original) operations.operationArchive = false;
        else operations.envoiCloud = false;
        operations.ecritures--;
      }
    }
    if (action === TELECHARGER) {
      if (operations.transfertCloud || operations.gestionCloud || operations.installation) return transfertIndisponible(res, 409);
      operations.transfertCloud = true;
      try { return await relayerFichier(await connecter(), chemin, res); }
      catch { if (!res.destroyed) return transfertIndisponible(res, 503); }
      finally { operations.transfertCloud = false; }
    }
    if (action === 'filaments' || action === 'filaments/modifier') {
      const ecriture = action === 'filaments/modifier';
      if (ecriture && operations.installation) return repondreErreur(res, 409);
      if (ecriture) operations.ecritures++;
      try {
        const corps = ecriture ? await lireJson(req, 144 * 1024) : undefined;
        const { statut, donnees } = await appeler(await connecter(), chemin, corps, 144 * 1024);
        if (statut === 200) return repondreJson(res, 200, donnees, cache);
        return repondreErreur(res, [400, 404, 413].includes(statut) ? statut : 503);
      } catch (err) {
        return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
      } finally {
        if (ecriture) operations.ecritures--;
      }
    }
    if (action.startsWith('commandes/')) {
      try { return await actions.servirCommande(req, res, action, contexte?.sessionId); }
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
        return repondreJson(res, 200, { installee_le: date, en_cours: Boolean(operations.installation),
          ...(!date && operations.refusMigration && { etat: 'a_reinstaller' }),
          ...(!date && operations.refusMigration === DROITS_MATERIEL_HISTORIQUE && { cause: operations.refusMigration }),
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
    if (ecriture && operations.installation) return repondreErreur(res, 409);
    if (ecriture) operations.ecritures++;
    try {
      const corps = action === 'imprimante' ? await lireJson(req, 8192) : undefined;
      if (action === 'imprimante' && (typeof corps?.id !== 'string' || !/^[a-f0-9]{32}$/.test(corps.id))) {
        return repondreErreur(res, 400);
      }
      const { statut, donnees } = await appeler(await (operations.relance ?? connecter()), chemin,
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
      if (ecriture) operations.ecritures--;
    }
  };
}
