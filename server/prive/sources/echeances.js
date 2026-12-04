import { existsSync } from 'node:fs';
import { lireSecret } from '../../medias/secret.js';
import { creerAiDot } from './aidot.js';
import { nomsCameras } from './camera.js';
import { configurerSecret } from './http.js';
import { creerHue } from './hue.js';
import { creerLecteurConnecte } from './infrastructure.js';
import { adresseNative, lireJsonNatif } from './natif-http.js';
import { creerLecteurDsm, sonderCertificatDsm } from './synology-native.js';

const accesOk = { ok: true };

export function creerSondesEcheances({ env, privees, cameras, coffre, appeler, connecterDsm }) {
  const secretPrive = (cle, nom) => configurerSecret(env, cle, nom);
  const fourni = ({ valeur, fichier }) => Boolean(valeur || fichier && existsSync(fichier));
  async function lireAvecSecret(adresse, chemin, secret, preparer) {
    const base = adresseNative(adresse);
    const url = new URL(base.href.replace(/\/$/, '') + chemin);
    const options = preparer(url, await lireSecret(secret.valeur, secret.fichier));
    return lireJsonNatif(url, options, { appeler });
  }
  return function sondes() {
    const mesures = {};
    const plex = { valeur: env.PLEX_TOKEN, fichier: env.PLEX_TOKEN_FILE };
    const tautulli = { valeur: env.TAUTULLI_API_KEY, fichier: env.TAUTULLI_API_KEY_FILE };
    const dsmUtilisateur = secretPrive('SYNOLOGY_USERNAME', 'synology-username');
    const dsmMotDePasse = secretPrive('SYNOLOGY_PASSWORD', 'synology-password');
    const dockhand = secretPrive('DOCKHAND_TOKEN', 'dockhand-token');
    const noms = [...new Set([...nomsCameras(env), ...(coffre?.noms() ?? []).flatMap((cle) => {
      const nom = /^CAMERA_([A-Z][A-Z0-9_]{0,23})_(?:URL|RTSP)$/.exec(cle)?.[1];
      return nom ? [nom.toLowerCase()] : [];
    }), ...(cameras?.noms() ?? [])])].filter((nom) => {
      const prefixe = 'CAMERA_' + nom.toUpperCase();
      return env[prefixe + '_URL'] || env[prefixe + '_RTSP'];
    }).slice(0, 8);

    if (env.SYNOLOGY_URL) mesures['dsm-certificat'] = () => sonderCertificatDsm(env.SYNOLOGY_URL, env.SYNOLOGY_CERT_SHA256, connecterDsm, env.SYNOLOGY_NOM_TLS);
    if (env.SYNOLOGY_URL && fourni(dsmUtilisateur) && fourni(dsmMotDePasse)) {
      // Le même pin que le widget est exigé avant tout envoi d'identifiants.
      mesures.synology = () => creerLecteurDsm(env, async () => accesOk, appeler)?.();
    }
    if ((env.PSN_NPSSO || env.PSN_REFRESH_TOKEN)) {
      mesures.playstation = () => privees.verifierAccesNatif?.('playstation');
    }
    if (env.XBOX_CLIENT_ID) {
      mesures.xbox = async () => await privees.verifierAccesNatif?.('xbox') ?? { incident: 'renouvellement' };
    }
    if (env.FREEBOX_URL && env.FREEBOX_APP_TOKEN) {
      mesures.freebox = () => privees.verifierAccesNatif?.('freebox');
    }
    if (env.AIDOT_USERNAME && env.AIDOT_PASSWORD) {
      mesures.aidot = () => creerAiDot(env, { appelerHttp: appeler })?.verifierAcces();
    }
    if (env.HUE_URL && env.HUE_APP_KEY) {
      mesures.hue = () => creerHue(env, appeler).verifierAcces();
    }
    if (env.PLEX_URL && fourni(plex)) {
      mesures.plex = async () => {
        const r = await lireAvecSecret(env.PLEX_URL, '/status/sessions', plex,
          (_url, secret) => ({ headers: { Accept: 'application/json', 'X-Plex-Token': secret } }));
        return r?.MediaContainer ? accesOk : null;
      };
    }
    if (env.TAUTULLI_URL && fourni(tautulli)) {
      mesures.tautulli = async () => {
        const r = await lireAvecSecret(env.TAUTULLI_URL, '/api/v2', tautulli, (url, secret) => {
          url.search = new URLSearchParams({ cmd: 'get_activity', apikey: secret });
          return {};
        });
        return r?.response?.result === 'success' ? accesOk : null;
      };
    }
    if (env.DOCKHAND_URL && env.DOCKHAND_USERNAME && env.DOCKHAND_PASSWORD) {
      mesures.dockhand = () => creerLecteurConnecte('dockhand', env, appeler, async (lire) => {
        await lire('/api/dashboard/stats');
        return accesOk;
      }, 4000)();
    } else if (env.DOCKHAND_URL && fourni(dockhand)) {
      mesures.dockhand = async () => {
        await lireAvecSecret(env.DOCKHAND_URL, '/api/dashboard/stats', dockhand,
          (_url, secret) => ({ headers: { Authorization: 'Bearer ' + secret } }));
        return accesOk;
      };
    }
    if (noms.length && cameras) {
      mesures.camera = async () => {
        const reponses = await Promise.allSettled(noms.map(async (nom) => cameras.lire(nom)));
        if (reponses.some((r) => r.status === 'rejected' && [401, 403].includes(r.reason?.statutHttp))) return { incident: 'refuse' };
        return reponses.every((r) => r.status === 'fulfilled' && r.value) ? accesOk : null;
      };
    }
    return mesures;
  };
}
