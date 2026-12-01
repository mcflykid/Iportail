import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { ACCES } from './acces.js';
import { limiteValeurCoffre } from './coffre.js';

export const ACCES_FOURNIS_PAR_SERVEUR = Object.freeze([
  'AIDOT_ADRESSES', 'AIDOT_COUNTRY', 'AIDOT_REGION', 'FREEBOX_APP_TOKEN', 'HUE_APP_KEY', 'MYELECTRICALDATA_TOKEN',
  'PSN_CLIENT_ID', 'PSN_CLIENT_SECRET', 'PSN_REFRESH_TOKEN', 'XBOX_REFRESH_TOKEN',
]);
const DECLARES = Object.values(ACCES).flat().map(c => c.variable);
const FLUX = /^CAMERA_(?!LISTE_RTSP$|FLUX_RTSP$)[A-Z][A-Z0-9_]{0,23}_RTSP$/;

function lireFichierConfigure(chemin, limite) {
  let fd;
  try {
    fd = openSync(realpathSync(chemin), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size === 0 || info.size > limite) return '';
    const brut = Buffer.alloc(info.size + 1);
    try {
      let position = 0;
      while (position < brut.length) {
        const octets = readSync(fd, brut, position, brut.length - position, null);
        if (!octets) break;
        position += octets;
      }
      return position === info.size ? brut.toString('utf8', 0, position) : '';
    } finally { brut.fill(0); }
  } catch { return ''; }
  finally { if (fd !== undefined) closeSync(fd); }
}

function compacterAdressesAiDot(valeur) {
  try {
    const adresses = JSON.parse(valeur);
    return adresses && typeof adresses === 'object' && !Array.isArray(adresses) ? JSON.stringify(adresses) : '';
  } catch { return ''; }
}

export function reprendreAccesServeur(coffre, env) {
  const flux = Object.keys(env).map(nom => nom.replace(/_FILE$/, '')).filter(nom => FLUX.test(nom));
  let repris = 0;
  for (const nom of new Set([...DECLARES, ...ACCES_FOURNIS_PAR_SERVEUR, ...flux])) {
    if (coffre.existe(nom)) continue;
    const limite = limiteValeurCoffre(nom);
    const brut = env[nom] || (env[nom + '_FILE'] && lireFichierConfigure(env[nom + '_FILE'], limite * 4 + 8));
    let valeur = typeof brut === 'string' ? brut.trim() : '';
    if (nom === 'AIDOT_ADRESSES' && /[\r\n\t]/.test(valeur) && valeur.length <= limite * 4 + 8) {
      valeur = compacterAdressesAiDot(valeur);
    }
    if (!valeur || valeur.length > limite) continue;
    try { coffre.ecrire(nom, valeur); repris++; } catch { /* La configuration du serveur reste disponible. */ }
  }
  return repris;
}
