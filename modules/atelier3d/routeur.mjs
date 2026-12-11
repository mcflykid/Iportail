import { repondreJson, repondreErreur, lireJson } from '../../server/socle.js';
import { csvTendances } from './csv-tendances.mjs';
import { SDK_AGORA, servirCameraAgora, VISIONNEUSE_AGORA } from './camera-agora.mjs';
import { cheminsMateriel, DROITS_MATERIEL_HISTORIQUE } from './materiel-client.mjs';
import { PRE, APERCUS, FICHIERS_IMPRIMANTE, APERCU_IMPRIMANTE, SOURCES_IMPRIMANTE,
  PREPARER_SUPPRESSION_IMPRIMANTE, CONFIRMER_SUPPRESSION_IMPRIMANTE, PREPARER_RENOMMAGE, CONFIRMER_RENOMMAGE,
  TELECHARGER, ENVOYER, ORIGINAUX, LIRE_ORIGINAL, DEPOSER_ORIGINAL, RETIRER_ORIGINAL,
  DIAGNOSTIC, CAPTURE_DIAGNOSTIC, MICROLOGICIEL, ENTRETIEN, MODIFIER_ENTRETIEN,
  TAILLE_CARNET, ACTIONS_CAMERA, GESTION_FICHIERS, referenceFichier, NOTIFICATIONS, ECRITURES_NOTIFICATIONS,
  LIMITE_ENVOI, LECTURES, cache, ACTIONS_COMPTE } from './contrat-routes.mjs';

export function creerRouteur({ operations, actions, env, dossierDonnees, versionPortail, commandesActives,
  servirCompte, dateCertificats, connecter, demanderInstallation, qualifierEtat, appeler, relayerFichier,
  nomEnvoi, relayerEnvoi, transfertIndisponible }) {
  return async function servirRequete(req, res, url, contexte) {
    res.setHeader('Cache-Control', cache['Cache-Control']);
    const action = url.pathname.slice(PRE.length);
    const stockageImprimante = [FICHIERS_IMPRIMANTE, APERCU_IMPRIMANTE].includes(action);
    const methodes = action === 'certificats' || stockageImprimante ? ['GET', 'POST']
      : [LECTURES.has(url.pathname) ? 'GET' : 'POST'];
    if (!methodes.includes(req.method)) {
      res.setHeader('Allow', methodes.join(', '));
      return repondreErreur(res, 405);
    }
    let chemin = '/' + action;
    if (action === 'camera/timelapses' || action === 'micrologiciel/progression') {
      if (operations.operationCompte) return repondreErreur(res, 409);
      const params = url.searchParams;
      const videos = action === 'camera/timelapses';
      if (params.size !== (videos ? 3 : 1) || !referenceFichier(params.get('imprimante')) ||
          (videos && (!/^[1-9]\d{0,2}$/.test(params.get('page') ?? '') ||
            !params.has('recherche') || params.get('recherche').length > 80))) return repondreErreur(res, 400);
      try {
        const { statut, donnees } = await appeler(await connecter(), chemin + '?' + params);
        if (statut !== 200) return repondreErreur(res, statut === 409 ? 409 : 503);
        return repondreJson(res, 200, donnees, cache);
      } catch { return repondreErreur(res, 503); }
    }
    if (action === 'historique') {
      const page = url.searchParams.get('page');
      const imprimante = url.searchParams.get('imprimante');
      const debut = url.searchParams.get('du'), fin = url.searchParams.get('au');
      const dates = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
      const jourValide = valeur => {
        if (!dates.test(valeur ?? '')) return false;
        const date = new Date(valeur + 'T00:00:00Z');
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === valeur;
      };
      if (![2, 4].includes(url.searchParams.size) || !/^(?:[1-9]\d{0,2}|1000)$/.test(page ?? '') ||
          !/^[a-f0-9]{32}$/.test(imprimante ?? '') ||
          url.searchParams.size === 4 && (!jourValide(debut) || !jourValide(fin) || debut > fin)) {
        return repondreErreur(res, 400);
      }
      chemin += '?' + new URLSearchParams({ page, imprimante, ...(debut && { du: debut, au: fin }) });
    } else if (action === NOTIFICATIONS) {
      const page = url.searchParams.get('page');
      const imprimante = url.searchParams.get('imprimante');
      if (url.searchParams.size !== 2 || !/^(?:[1-9]\d?|1\d\d|2[0-4]\d|250)$/.test(page ?? '') ||
          !/^[a-f0-9]{32}$/.test(imprimante ?? '')) return repondreErreur(res, 400);
      chemin += '?' + new URLSearchParams({ page, imprimante });
    } else if (action === 'tendances' || action === 'tendances/export.csv') {
      const jours = url.searchParams.get('jours');
      const imprimante = url.searchParams.get('imprimante');
      if (url.searchParams.size !== 2 || !['7', '30'].includes(jours) ||
          !/^[a-f0-9]{32}$/.test(imprimante ?? '')) return repondreErreur(res, 400);
      chemin = '/tendances?' + new URLSearchParams({ jours, imprimante });
    } else if (action === 'filaments' && url.search) {
      const ref = url.searchParams.get('ref');
      const imprimante = url.searchParams.get('imprimante');
      if (url.searchParams.size > 2 || [...url.searchParams.keys()].some(cle => !['ref', 'imprimante'].includes(cle)) ||
          (ref !== null && !/^(?:fab-)?[a-f0-9]{32}$/.test(ref)) ||
          (imprimante !== null && !/^[a-f0-9]{32}$/.test(imprimante))) return repondreErreur(res, 400);
      chemin += '?' + new URLSearchParams({ ...(ref !== null && { ref }), ...(imprimante !== null && { imprimante }) });
    } else if (action === 'ace/reglages') {
      const imprimante = url.searchParams.get('imprimante');
      if (url.searchParams.size !== 1 || !/^[a-f0-9]{32}$/.test(imprimante ?? '')) return repondreErreur(res, 400);
      chemin += '?' + new URLSearchParams({ imprimante });
    } else if ([ENTRETIEN, MODIFIER_ENTRETIEN].includes(action)) {
      const imprimante = url.searchParams.get('imprimante');
      if (url.searchParams.size !== 1 || !referenceFichier(imprimante)) return repondreErreur(res, 400);
      chemin += '?' + new URLSearchParams({ imprimante });
    } else if (action === 'fichiers-cloud') {
      const page = url.searchParams.get('page');
      const dossier = url.searchParams.get('dossier');
      const recherche = url.searchParams.get('q');
      const tri = url.searchParams.get('tri');
      if (![2, 4].includes(url.searchParams.size) || (url.searchParams.size === 4 &&
          (recherche === null || recherche.length > 100 || /[\x00-\x1f\x7f]/.test(recherche) ||
            !['nom', 'taille', 'date', 'duree'].includes(tri))) ||
          !/^(?:[1-9]\d{0,2}|1000)$/.test(page ?? '') ||
          !/^(?:racine|[a-f0-9]{32})$/.test(dossier ?? '')) return repondreErreur(res, 400);
      chemin += '?' + new URLSearchParams({ page, dossier,
        ...(url.searchParams.size === 4 && { q: recherche, tri }) });
    } else if (action === FICHIERS_IMPRIMANTE || action === APERCU_IMPRIMANTE) {
      const source = url.searchParams.get('source');
      const champ = action === FICHIERS_IMPRIMANTE ? 'dossier' : 'ref';
      const ref = url.searchParams.get(champ);
      const racine = champ === 'dossier' && ref === 'racine';
      const recherche = url.searchParams.get('q');
      const tri = url.searchParams.get('tri');
      const filtres = action === FICHIERS_IMPRIMANTE && url.searchParams.size === 4 && recherche !== null &&
        recherche.length <= 100 && !/[\x00-\x1f\x7f]/.test(recherche) && ['nom', 'taille', 'date', 'duree'].includes(tri);
      if (!([2, 4].includes(url.searchParams.size) && (url.searchParams.size === 2 || filtres)) ||
          !SOURCES_IMPRIMANTE.has(source) || (!racine && !referenceFichier(ref))) {
        return repondreErreur(res, 400);
      }
      chemin += '?' + new URLSearchParams({ source, [champ]: ref,
        ...(filtres && { q: recherche, tri }) });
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
    if (['appareil/actualiser', 'appareil/lire-ia', 'apercu-impression/actualiser'].includes(action)) {
      if (!commandesActives) return repondreErreur(res, 403);
      if (operations.installation) return repondreErreur(res, 409);
      operations.ecritures++;
      try {
        const corps = await lireJson(req, 128);
        const cle = action === 'apercu-impression/actualiser' ? 'ref' : 'imprimante';
        if (Object.keys(corps ?? {}).length !== 1 || !referenceFichier(corps[cle])) return repondreErreur(res, 400);
        const { statut } = await appeler(await connecter(), '/' + action, corps);
        if (statut !== 200) return repondreErreur(res, statut === 409 ? 409 : 503);
        return repondreJson(res, 200, { ok: true }, cache);
      } catch (err) {
        return repondreErreur(res, [400, 413].includes(err.statut) ? err.statut : 503);
      } finally { operations.ecritures--; }
    }
    if (action === MICROLOGICIEL) return actions.servirMicrologiciel(res);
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
    if (stockageImprimante && req.method === 'POST' && !commandesActives) return repondreErreur(res, 403);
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
    if (['filaments', 'filaments/modifier', 'ace/reglages', 'ace/reglages/modifier'].includes(action)) {
      const ecriture = !LECTURES.has(url.pathname);
      if (ecriture && operations.installation) return repondreErreur(res, 409);
      if (ecriture) operations.ecritures++;
      try {
        const limite = action.startsWith('ace/') ? 4096 : 144 * 1024;
        const corps = ecriture ? await lireJson(req, limite) : undefined;
        if (action === 'ace/reglages/modifier' && (!referenceFichier(corps?.imprimante) ||
            Object.keys(corps).length !== 3 || !corps.sechage || !corps.seuils_humidite)) return repondreErreur(res, 400);
        const { statut, donnees } = await appeler(await connecter(), chemin, corps, limite);
        if (statut === 200) return repondreJson(res, 200, donnees, cache);
        return repondreErreur(res, [400, 404, 409, 413].includes(statut) ? statut : 503);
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
      const corps = action === 'imprimante' ? await lireJson(req, 8192)
        : action === 'historique/note' ? await lireJson(req, 128)
          : ecriture && stockageImprimante ? await lireJson(req, 16) : undefined;
      if (action === 'imprimante' && (typeof corps?.id !== 'string' || !/^[a-f0-9]{32}$/.test(corps.id))) {
        return repondreErreur(res, 400);
      }
      if (action === 'historique/note' && (!corps || Array.isArray(corps) || Object.keys(corps).length !== 2 ||
          !/^[a-f0-9]{32}$/.test(corps.reference ?? '') || !Number.isInteger(corps.note) || corps.note < 1 || corps.note > 5)) {
        return repondreErreur(res, 400);
      }
      if (ecriture && stockageImprimante &&
          (!corps || Array.isArray(corps) || Object.keys(corps).length)) return repondreErreur(res, 400);
      const { statut, donnees } = await appeler(await (operations.relance ?? connecter()), chemin,
        action === 'imprimante' ? { id: corps.id }
          : action === 'historique/note' ? corps
          : ecriture && stockageImprimante ? {} : undefined,
        APERCUS.has(action) || action === APERCU_IMPRIMANTE ? 720 * 1024
          : action === FICHIERS_IMPRIMANTE ? 1024 * 1024 : action === 'fichiers-cloud' ? 512 * 1024 : undefined);
      if (action === APERCU_IMPRIMANTE || action === 'apercu-impression') {
        if (statut !== 200 || typeof donnees.image !== 'string') return repondreErreur(res, 404);
        const image = Buffer.from(donnees.image, 'base64');
        const png = donnees.format === 'png' && image.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
        const jpeg = donnees.format === 'jpeg' && image.subarray(0, 2).toString('hex') === 'ffd8' &&
          image.subarray(-2).toString('hex') === 'ffd9';
        if (image.length < 33 || image.length > 512 * 1024 || (!png && !jpeg)) return repondreErreur(res, 404);
        return repondreJson(res, 200, { format: donnees.format, image: donnees.image }, cache);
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
      if (action === 'tendances/export.csv') {
        const corps = statut === 200 ? csvTendances(donnees) : null;
        if (!corps) return repondreErreur(res, 503);
        res.writeHead(200, { ...cache, 'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="atelier3d-tendances.csv"',
          'X-Content-Type-Options': 'nosniff', 'Content-Length': Buffer.byteLength(corps) });
        return res.end(corps);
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
