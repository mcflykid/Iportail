import { creerTransportPrive, origineAutorisee } from './destinations.js';
import { creerCamera, creerRelaisCamera, creerRelaisHls, nomsCameras, nomsCamerasDuCoffre } from './camera.js';
import { adresseRtsp, creerGo2rtcPortail } from './go2rtc-embarque.js';

export const cleRtsp = (nom) => 'CAMERA_' + nom.toUpperCase() + '_RTSP';

function creerAccesRelaisExterne(env, appeler) {
  let url;
  try { url = new URL(env.GO2RTC_URL || 'http://go2rtc:1984'); }
  catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
  appeler ??= creerTransportPrive(url, { delai: 140_000 });
  return {
    origine: url.origin,
    demander(chemin, signal) {
      const cible = new URL(chemin, url.origin);
      const headers = cible.pathname === '/api/stream.mp4' ? { 'Accept-Encoding': 'identity' } : undefined;
      return appeler(cible, { redirect: 'error', signal, headers });
    },
  };
}

// Le relais externe est rétabli par le retour arrière explicite. Les aperçus JPEG restent indépendants du direct.
export function creerCamerasPortail({ env, envImages = env, coffre, cameras, embarquer, journal, spectateur,
  creerGo2rtc = creerGo2rtcPortail, appelerHttp, dureeFluxCamera }) {
  const lireRtsp = (nom) => coffre.lire(cleRtsp(nom)) ?? env[cleRtsp(nom)];
  const utiliserAncienRelais = embarquer && env.GO2RTC_EMBARQUE === '0';
  const camerasConnues = new Set(embarquer ? [...cameras, ...nomsCamerasDuCoffre(coffre)] : cameras);
  const externe = utiliserAncienRelais ? creerAccesRelaisExterne(env, appelerHttp) : null;
  let courant, ferme = false;
  let operation = Promise.resolve();

  function preparer(processus) {
    const noms = [...new Set([...nomsCameras(env), ...(processus?.cameras ?? []),
      ...(utiliserAncienRelais ? nomsCamerasDuCoffre(coffre) : [])])].sort();
    const images = new Map(noms.map((nom) => [nom, creerCamera(envImages, appelerHttp, nom, processus)]));
    const relais = processus ?? externe;
    const sources = processus?.cameras ?? noms;
    return {
      processus, noms, images,
      mp4: relais && creerRelaisCamera(env, sources, dureeFluxCamera, relais),
      hls: relais && creerRelaisHls(env, sources, relais, { spectateur }),
    };
  }

  courant = preparer(null);
  const remplacer = () => {
    operation = operation.then(async () => {
      if (ferme) return;
      const ancien = courant.processus;
      courant = preparer(null);
      if (ancien) await ancien.arreter();
      if (ferme || !embarquer || env.GO2RTC_EMBARQUE !== '1') return;
      const processus = creerGo2rtc({ env, coffre, cameras: [...camerasConnues].sort(), journal });
      if (!processus) return;
      courant = preparer(processus);
      await processus.demarrer();
    }).catch(() => journal('[camera] Relais embarqué indisponible.'));
    return operation;
  };

  const indisponible = (res, erreur) => erreur(res, 503);
  return {
    demarrer: remplacer,
    reprendreApresImport(ajouts) {
      if (!embarquer) return;
      const importees = nomsCamerasDuCoffre(coffre).filter(nom => ajouts.includes(cleRtsp(nom)));
      if (!importees.length) return;
      for (const nom of importees) camerasConnues.add(nom);
      return remplacer();
    },
    arreter() {
      if (!ferme) {
        ferme = true;
        operation = operation.then(async () => {
          const ancien = courant.processus;
          courant = preparer(null);
          await ancien?.arreter();
        });
      }
      return operation;
    },
    noms: () => courant.noms,
    lire(nom) {
      const image = courant.images.get(nom);
      if (!image) throw Object.assign(new Error('Caméra non configurée'), { statut: 404 });
      return image();
    },
    mp4(nom, res, erreur, autorise) {
      return courant.mp4 ? courant.mp4(nom, res, erreur, autorise) : indisponible(res, erreur);
    },
    hls(nom, fichier, parametres, res, erreur) {
      if (!courant.noms.includes(nom)) return erreur(res, 404);
      return courant.hls ? courant.hls(nom, fichier, parametres, res, erreur) : indisponible(res, erreur);
    },
    async enregistrer(nom, valeur) {
      if (!embarquer || !camerasConnues.has(nom)) return 404;
      if (typeof valeur !== 'string') return 400;
      let adresse;
      try { adresse = valeur.trim() ? adresseRtsp(valeur) : ''; }
      catch { return 400; }
      const cle = cleRtsp(nom);
      if (adresse && !origineAutorisee(env, cle, adresse, ['rtsp:', 'rtsps:'], coffre.origineImportee?.(cle))) return 400;
      const precedente = lireRtsp(nom);
      const effective = adresse || env[cle];
      if (effective && [...camerasConnues].filter((id) => id !== nom && lireRtsp(id)).length >= 8) return 400;
      coffre.ecrire(cle, adresse);
      if (precedente !== effective) await remplacer();
      return 200;
    },
  };
}
