import { reunirSignaux, repondreJson, repondreErreur, lireJson, surFermetureReponse } from '../../server/socle.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { access, stat } from 'node:fs/promises';
import { request } from 'node:http';
import { join } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import { ACTIONS_AXES, ACTIONS_CONSIGNE, ACTIONS_FILAMENT, ACTIONS_REGLAGE_ACE, ControleCommandes, LANCEMENTS } from './commandes.mjs';
import { decrireReleve, FRAICHEUR_S } from './qualite.mjs';
import { DROITS_MATERIEL_HISTORIQUE, materialiserPourLecteur,
  telechargerMateriel } from './materiel-client.mjs';
import { creerJournalAtelier } from './journal-technique.mjs';
import { CERTIFICATS_MQTT } from '../../server/prive/coffre-materiel-atelier3d.js';
import { connecterCompteLecteur } from './serveur/canal-compte.mjs';
import { DESCRIPTEUR_FILAMENTS, ouvrirCanalFilaments } from './serveur/canal-filaments.mjs';
import { ENVOYER, DEPOSER_ORIGINAL, RESULTATS_ENVOI, LIMITE_TELECHARGEMENT, LECTURES, ECRITURES, cache } from './contrat-routes.mjs';
import { creerRoutesCommandes } from './routes-commandes.mjs';
import { creerRouteur } from './routeur.mjs';

const lecteur = fileURLToPath(new URL('./serveur/lecteur.py', import.meta.url));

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

export function creerModule({ optionsAtelier = {}, sousProcessus, journal, journalAtelier, versionPortail, coffreAtelier3d, coffreCompteAtelier3d, coffreFilaments,
  importerNotificationsAtelier, installationLocale, quotaAtelier }) {
  const python = optionsAtelier.python || '/opt/atelier3d/bin/python';
  const commandesActives = optionsAtelier.commandesActives === true;
  const montages = installationLocale?.montages ?? {};
  const diagnostic = creerJournalAtelier(journal, { detail: optionsAtelier.detail === true, publier: journalAtelier });
  const volumeAtelier = installationLocale?.volume;
  const environnement = volume => ({ PATH: optionsAtelier.cheminExecutables, LANG: 'C.UTF-8', ATELIER3D_DONNEES: volume,
    PYTHONNOUSERSITE: '1',
  });
  let enfant, fin, demarrage, ferme = false, reessai = 0, canalInstallation;
  const operations = {
    installation: undefined, ecritures: 0, transfertCloud: false, envoiCloud: false, gestionCloud: false,
    operationArchive: false, relance: undefined, cameraContactee: false, refusMigration: null, operationCompte: undefined,
  };
  const contexteRequete = new AsyncLocalStorage();
  const requetesActives = new Set();
  let generationCompte = 0, minuteurNotifications;

  function verifierContexte() {
    const courante = contexteRequete.getStore();
    if (courante && courante.generation !== generationCompte ||
        operations.operationCompte && (!courante || operations.operationCompte.requete !== courante)) {
      throw new Error('Transition de compte en cours.');
    }
  }

  function changerCompte(traiter) {
    const requete = contexteRequete.getStore();
    const operation = { requete };
    operations.operationCompte = operation;
    generationCompte++;
    commandes.invalider();
    if (requete) requete.generation = generationCompte;
    for (const active of requetesActives) {
      if (active !== requete && !active.res.writableFinished) active.res.destroy();
    }
    operation.fin = Promise.resolve().then(traiter).finally(() => { operations.operationCompte = null; });
    return operation.fin;
  }

  async function purgerCompte() {
    if (!installationLocale) throw new Error('Coffre du compte indisponible.');
    await installationLocale.dissocierCompte(arreterLecteur);
    operations.cameraContactee = false;
    reessai = 0;
  }

  function reprendreDissociation() {
    if (!ferme && !operations.operationCompte && installationLocale?.etatCompte() === 'purge') return changerCompte(purgerCompte);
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
      if (!estDissociation) await verifierPlace();
      verifierContexte();
      if (operations.operationCompte || operations.installation || ferme) return repondreErreur(res, 409);
      const statut = await changerCompte(async () => {
        if (estDissociation) {
          await purgerCompte();
          return 200;
        }
        let etat = installationLocale?.etatCompte();
        if (etat === 'purge' || estAssociation && etat === 'dissocie') {
          // Un arrêt après l’écriture des nouveaux identifiants a pu laisser une association non confirmée.
          await purgerCompte();
          etat = 'dissocie';
        }
        if (!estAssociation && etat === 'dissocie') return 422;
        const { statut } = await appeler(await connecter(), '/' + action,
          estAssociation ? { email: corps.email, password: corps.password } : {});
        if (estAssociation && statut === 200) installationLocale.confirmerCompte(Boolean(coffreCompteAtelier3d));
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
      installationLocale.reprendreMateriel();
      operations.refusMigration = null;
    } catch (e) {
      const droits = e?.code === DROITS_MATERIEL_HISTORIQUE;
      const cause = droits ? DROITS_MATERIEL_HISTORIQUE : 'migration_indisponible';
      if (operations.refusMigration !== cause) {
        journal(droits ? '[atelier3d] Droits du dossier trop ouverts. Matériel MQTT historique non repris.'
          : '[atelier3d] Migration du matériel client indisponible. Les fichiers non vérifiés sont conservés.');
      }
      operations.refusMigration = cause;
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
    const mqtt = montages.mqttMonte;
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
    const delai = setTimeout(() => proc.kill('SIGKILL'), operations.cameraContactee ? 28_000 : 3000);
    try { await fin; } finally { clearTimeout(delai); }
  }

  function verifierEcriture() {
    quotaAtelier?.verifierEcriture(join(volumeAtelier, 'private'));
  }

  async function verifierPlace() {
    if (!quotaAtelier) return;
    await quotaAtelier.actualiser();
    verifierEcriture();
  }

  async function installerCertificats() {
    await verifierPlace();
    migrer();
    const actuel = coffreAtelier3d.lire();
    const item = await telechargerMateriel(sousProcessus, python, environnement(volumeAtelier), actuel?.profil);
    if (!item.mqtt || !item.profil || ferme) throw new Error('Installation indisponible');
    verifierEcriture();
    // Un import a pu écrire dans le coffre pendant le téléchargement.
    if (!isDeepStrictEqual(coffreAtelier3d.lire(), actuel)) return null;
    coffreAtelier3d.ecrire(item);
    if (JSON.stringify(coffreAtelier3d.relire()) !== JSON.stringify(item)) throw new Error('Installation indisponible');

    // Isoler le changement de socket des requêtes qui arrivent pendant le remplacement.
    operations.relance = (async () => {
      await arreterLecteur();
      reessai = 0;
      return connecter();
    })();
    try {
      const socket = await operations.relance;
      // Amorcer la première lecture même si l’interface a été fermée pendant l’installation.
      void appeler(socket, '/etat').catch(() => {});
      return item.installeeLe;
    } finally { operations.relance = null; }
  }

  // Suivre le lecteur actif sans le démarrer pour le Centre seul.
  function programmerNotifications(proc, socket) {
    if (!importerNotificationsAtelier || ferme || enfant !== proc) return;
    minuteurNotifications = setTimeout(async function releverNotificationsAtelier() {
      const generation = generationCompte;
      try {
        if (ferme || enfant !== proc || operations.operationCompte || operations.installation) return;
        const { statut, donnees } = await appeler(socket, '/notifications-centre');
        if (statut === 200 && !ferme && enfant === proc && generation === generationCompte && !operations.operationCompte) {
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
    if (!installationLocale) throw new Error('Canal temporaire indisponible');
    const espace = await installationLocale.creerTemporaire();
    const tmp = await espace.chemin();
    const socket = join(tmp, 's');
    let proc, retirerSuiviQuota;
    let canalInterrompu = false;
    try {
      const envPython = { ...environnement(volumeAtelier),
        ...await materialiserPourLecteur(espace, lireMateriel(), montages),
        ...(commandesActives && { ATELIER3D_COMMANDES: '1' }),
        ...(coffreCompteAtelier3d && { ATELIER3D_COMPTE_COFFRE: '1' }),
        ...(coffreFilaments && { ATELIER3D_CANAL_FILAMENTS: '1' }),
      };
      if (quotaAtelier) {
        const temoin = await espace.creerTemoinEcriture();
        envPython.ATELIER3D_TEMOIN_ECRITURE = temoin.chemin;
        const actualiserTemoin = blocage => {
          let interrompre = blocage === 'indisponible';
          try { temoin.autoriser(blocage === null); }
          catch (err) {
            if (!proc) throw err;
            interrompre = true;
          }
          if (blocage || interrompre) commandes.invalider();
          // Un volume non vérifiable ne peut pas être confié au lecteur.
          if (interrompre) {
            canalInterrompu = true;
            void arreterLecteur().catch(() => journal('[atelier3d] Arrêt du lecteur indisponible.'));
          }
        };
        verifierLecture();
        actualiserTemoin(quotaAtelier.etat());
        retirerSuiviQuota = quotaAtelier.suivre(actualiserTemoin);
      }
      if (ferme) throw new Error('Lecteur arrêté');
      proc = sousProcessus(python, ['-B', lecteur, socket], { env: envPython,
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
      retirerSuiviQuota?.();
      proc?.on('error', () => {});
      proc?.kill();
      await espace.fermer();
      throw e;
    }
    enfant = proc;
    const fermeture = new Promise(ok => {
      proc.on('error', () => {});
      proc.once('close', ok);
    });
    fin = fermeture.finally(async () => {
      retirerSuiviQuota?.();
      clearTimeout(minuteurNotifications);
      enfant = null;
      demarrage = null;
      reessai = canalInterrompu ? 0 : Date.now() + 10_000;
      await espace.fermer();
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

  function verifierLecture() {
    if (quotaAtelier?.etat() === 'indisponible') verifierEcriture();
    quotaAtelier?.verifierChemins(join(volumeAtelier, 'private'));
  }

  async function connecter() {
    verifierContexte();
    await quotaAtelier?.actualiser();
    verifierLecture();
    verifierContexte();
    if (!ferme && !operations.operationCompte) await reprendreDissociation();
    verifierContexte();
    if (ferme || Date.now() < reessai) throw new Error('Lecteur indisponible');
    demarrage ??= lancer().catch(err => {
      if (err?.code !== 'QUOTA_MODULE') diagnostic.noter('lecteur_indisponible');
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
    const { clientMonte, mqttMonte } = montages;
    if (clientMonte || mqttMonte || operations.installation || operations.operationCompte || operations.ecritures || operations.transfertCloud || operations.operationArchive || ferme || !coffreAtelier3d) {
      return null;
    }
    operations.installation = installerCertificats().finally(() => { operations.installation = null; });
    return operations.installation;
  }

  const commandes = new ControleCommandes({
    actif: commandesActives,
    lireEtat(action, reference, imprimanteCible) {
      if (ACTIONS_AXES.has(action)) return appelerCommande('/pilotage/prevol-axes', { action, choix: reference });
      if (action === 'lancer') return appelerCommande('/pilotage/prevol-cloud', { reference });
      if (LANCEMENTS.has(action)) return appelerCommande('/pilotage/prevol-source', { action, reference });
      if (ACTIONS_REGLAGE_ACE.has(action)) return appelerCommande('/pilotage/prevol-reglage-ace',
        { action, imprimante: imprimanteCible, ...(action === 'modifier-bobine' && { choix: reference }) });
      if (ACTIONS_FILAMENT.has(action)) return appelerCommande('/pilotage/prevol-filament',
        { action, imprimante: imprimanteCible, choix: reference ?? null });
      if (ACTIONS_CONSIGNE.has(action)) {
        return appelerCommande('/pilotage/prevol-consigne', { action, cible: reference.cible, valeur: reference.valeur });
      }
      return appelerCommande('/pilotage/etat', { action });
    },
    noter: entree => appelerCommande('/pilotage/journal', entree),
    async transmettre(ordre) {
      let chemin = '/pilotage/commande';
      if (ACTIONS_AXES.has(ordre.action)) chemin = '/pilotage/axes';
      if (ordre.action === 'lancer') chemin = '/pilotage/lancement-cloud';
      else if (LANCEMENTS.has(ordre.action)) chemin = '/pilotage/lancement-source';
      if (ACTIONS_REGLAGE_ACE.has(ordre.action)) chemin = '/pilotage/reglage-ace';
      if (ACTIONS_FILAMENT.has(ordre.action)) chemin = '/pilotage/filament';
      if (ACTIONS_CONSIGNE.has(ordre.action)) chemin = '/pilotage/consigne';
      return (await appelerCommande(chemin, ordre)).resultat;
    },
  });
  async function arreter() {
    ferme = true;
    clearTimeout(minuteurNotifications);
    if (operations.installation) await operations.installation.catch(() => {});
    const fermerCanal = await canalInstallation;
    canalInstallation = null;
    await fermerCanal?.();
    await operations.operationCompte?.fin.catch(() => {});
    await arreterLecteur();
  }

  const actions = creerRoutesCommandes({ operations, commandesActives, diagnostic, connecter, appelerCommande,
    commandes, appeler });
  const servirRequete = creerRouteur({ operations, actions, montages, versionPortail,
    commandesActives, servirCompte, dateCertificats, connecter, verifierPlace, demanderInstallation, qualifierEtat, appeler,
    relayerFichier, nomEnvoi, relayerEnvoi, transfertIndisponible });
  return {
    demarrer() {
      if (canalInstallation || !coffreAtelier3d || !installationLocale) return canalInstallation;
      ferme = false;
      reessai = 0;
      // La reprise transfère les fichiers historiques vers le coffre et libère leur place dans le volume.
      migrer();
      void Promise.resolve().then(reprendreDissociation)
        .catch(() => journal('[atelier3d] Dissociation du compte incomplète.'));
      canalInstallation = installationLocale.ouvrir(async () => {
        const enCours = demanderInstallation();
        if (!enCours) return 409;
        return (await enCours) === null ? 409 : 200;
      }).catch(() => { journal('[atelier3d] Canal d’installation local indisponible.'); });
      if (coffreFilaments) {
        void access(join(volumeAtelier, 'private', 'fiches-filament.json'))
          .then(() => connecter()).catch(() => {});
      }
      return canalInstallation;
    },
    suspendre: arreter,
    diagnosticMigrationMqtt: () => operations.refusMigration === DROITS_MATERIEL_HISTORIQUE ? operations.refusMigration : null,
    accepte: chemin => LECTURES.has(chemin) || ECRITURES.has(chemin),
    async servir(req, res, url, contexte) {
      const requete = { res, generation: generationCompte };
      requetesActives.add(requete);
      const retirer = () => requetesActives.delete(requete);
      res.once('finish', retirer);
      surFermetureReponse(res, retirer);
      return contexteRequete.run(requete, () => servirRequete(req, res, url, contexte));
    },
    arreter,
  };
}
