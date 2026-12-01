import { spawn } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { repondreJson, repondreErreur, lireJson } from '../../server/securite.js';
import { decrireReleve, FRAICHEUR_S } from './qualite.mjs';

const PRE = '/admin/api/prive/atelier3d/';
const LECTURES = new Set([PRE + 'etat', PRE + 'historique']);
const ECRITURES = new Set(['compte', 'reconnexion', 'imprimante'].map(action => PRE + action));
const lecteur = fileURLToPath(new URL('./serveur/lecteur.py', import.meta.url));
const cache = { 'Cache-Control': 'private, no-store' };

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
    })) },
  };
}

function appeler(socketPath, path, corps) {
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
          if (taille > 64 * 1024) throw new Error('Réponse du lecteur trop grande');
          morceaux.push(bloc);
        }
        ok({ statut: res.statusCode, donnees: JSON.parse(Buffer.concat(morceaux)) });
      } catch (err) { echec(err); }
    });
    req.on('error', echec).end(donnees);
  });
}

export function creerModule({ env, dossierDonnees, journal, versionPortail }) {
  let enfant, fin, demarrage, ferme = false, reessai = 0;

  async function lancer() {
    const prefixe = join(tmpdir(), 'atelier3d-');
    // Sur macOS, sockaddr_un réserve 104 octets, terminateur compris.
    const tmp = await mkdtemp(Buffer.byteLength(prefixe + 'XXXXXX/s') >= 104 ? '/tmp/atelier3d-' : prefixe);
    const socket = join(tmp, 's');
    if (ferme) {
      await rm(tmp, { recursive: true, force: true });
      throw new Error('Lecteur arrêté');
    }
    const proc = spawn(env.ATELIER3D_PYTHON || '/opt/atelier3d/bin/python', ['-B', lecteur, socket], {
      env: { PATH: process.env.PATH, LANG: 'C.UTF-8', ATELIER3D_DONNEES: resolve(dossierDonnees, 'atelier3d'),
        PYTHONNOUSERSITE: '1',
        ...(env.ANYCUBIC_CLIENT_FILE && { ANYCUBIC_CLIENT_FILE: env.ANYCUBIC_CLIENT_FILE }),
        ...(env.ANYCUBIC_MQTT_DIR && { ANYCUBIC_MQTT_DIR: env.ANYCUBIC_MQTT_DIR }),
      },
      stdio: 'ignore',
    });
    enfant = proc;
    const fermeture = new Promise(ok => {
      proc.on('error', () => {});
      proc.once('close', ok);
    });
    fin = fermeture.finally(async () => {
      enfant = null;
      demarrage = null;
      reessai = Date.now() + 10_000;
      await rm(tmp, { recursive: true, force: true });
    });
    for (let i = 0; i < 80 && enfant === proc && !ferme; i++) {
      try { await access(socket); return socket; }
      catch { await attendre(75); }
    }
    proc.kill();
    throw new Error('Démarrage indisponible');
  }

  async function connecter() {
    if (ferme || Date.now() < reessai) throw new Error('Lecteur indisponible');
    demarrage ??= lancer().catch(err => {
      journal('[atelier3d] Lecteur Cloud indisponible.');
      if (!enfant) demarrage = null;
      throw err;
    });
    return demarrage;
  }

  return {
    accepte: chemin => LECTURES.has(chemin) || ECRITURES.has(chemin),
    exigeCsrf: chemin => ECRITURES.has(chemin),
    async servir(req, res, url) {
      res.setHeader('Cache-Control', cache['Cache-Control']);
      const action = url.pathname.slice(PRE.length);
      const methode = LECTURES.has(url.pathname) ? 'GET' : 'POST';
      if (req.method !== methode) {
        res.setHeader('Allow', methode);
        return repondreErreur(res, 405);
      }
      let chemin = '/' + action;
      if (action === 'historique') {
        const page = url.searchParams.get('page');
        const imprimante = url.searchParams.get('imprimante');
        if (url.searchParams.size !== 2 || !/^(?:[1-9]\d{0,2}|1000)$/.test(page ?? '') ||
            !/^[a-f0-9]{32}$/.test(imprimante ?? '')) return repondreErreur(res, 400);
        chemin += '?' + new URLSearchParams({ page, imprimante });
      } else if (url.search) return repondreErreur(res, 400);
      try {
        const corps = action === 'compte' || action === 'imprimante' ? await lireJson(req, 8192) : undefined;
        if (action === 'compte' && (typeof corps?.email !== 'string' || corps.email.length > 320 ||
            typeof corps.password !== 'string' || !corps.password || corps.password.length > 512)) {
          return repondreErreur(res, 400);
        }
        if (action === 'imprimante' && (typeof corps?.id !== 'string' || !/^[a-f0-9]{32}$/.test(corps.id))) {
          return repondreErreur(res, 400);
        }
        const parametres = { compte: () => ({ email: corps.email, password: corps.password }),
          reconnexion: () => ({}), imprimante: () => ({ id: corps.id }) };
        const { statut, donnees } = await appeler(await connecter(), chemin, parametres[action]?.());
        if (methode === 'POST') {
          if (statut !== 200 && statut !== 422) throw new Error('Lecteur indisponible');
          return repondreJson(res, statut, { ok: statut === 200 }, cache);
        }
        if (statut !== 200) throw new Error('Lecteur indisponible');
        if (action === 'historique') return repondreJson(res, 200, donnees, cache);
        return repondreJson(res, 200, { ...qualifierEtat(donnees), version: versionPortail }, cache);
      } catch (err) {
        if ([400, 413].includes(err.statut)) return repondreErreur(res, err.statut);
        return repondreJson(res, 503, { etat: 'lecteur_indisponible' }, cache);
      }
    },
    async arreter() {
      ferme = true;
      if (!enfant && demarrage) await demarrage.catch(() => {});
      const proc = enfant;
      if (!proc) return;
      proc.kill();
      const delai = setTimeout(() => proc.kill('SIGKILL'), 3000);
      try { await fin; } finally { clearTimeout(delai); }
    },
  };
}
