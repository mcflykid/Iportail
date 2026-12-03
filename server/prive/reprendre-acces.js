import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { ACCES, fichierSecretServeur, nomSecretServeur, VARIABLES_SALONS_DISCORD } from './acces.js';
import { limiteValeurCoffre } from './coffre.js';

export const ACCES_FOURNIS_PAR_SERVEUR = Object.freeze([
  'AIDOT_ADRESSES', 'AIDOT_COUNTRY', 'AIDOT_REGION', 'DISCORD_WEBHOOK', 'FREEBOX_APP_TOKEN', 'HUE_APP_KEY', 'MYELECTRICALDATA_TOKEN',
  'PSN_CLIENT_ID', 'PSN_CLIENT_SECRET', 'PSN_REFRESH_TOKEN', 'QBITTORRENT_API_KEY', 'XBOX_REFRESH_TOKEN',
]);
const DECLARES = Object.values(ACCES).flat().filter(c => !c.coffreSeulement).map(c => c.variable);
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

function lireValeurConfiguree(nom, env, limite) {
  const fichier = fichierSecretServeur(nom, env);
  const brut = env[nom] || (fichier && lireFichierConfigure(fichier, limite * 4 + 8));
  return typeof brut === 'string' ? brut.trim() : '';
}

export function lireSecretServeur(nom, env) {
  const source = nomSecretServeur(nom, env);
  if (!source) return undefined;
  const limite = limiteValeurCoffre(nom);
  const valeur = lireValeurConfiguree(source, env, limite);
  return valeur.length <= limite && !/[\u0000-\u001f\u007f]/.test(valeur) ? valeur : '';
}

export function compacterAdressesAiDot(valeur) {
  const limite = limiteValeurCoffre('AIDOT_ADRESSES');
  if (typeof valeur !== 'string' || valeur.length > limite * 4 + 8) return;
  try {
    const adresses = JSON.parse(valeur);
    if (!adresses || typeof adresses !== 'object' || Array.isArray(adresses)) return;
    const compacte = JSON.stringify(Object.fromEntries(Object.keys(adresses).sort().map(cle => [cle, adresses[cle]])));
    if (compacte.length <= limite) return compacte;
  } catch { /* La source reste disponible. */ }
}

export function lireAdressesAiDotConfigurees(env) {
  return compacterAdressesAiDot(lireValeurConfiguree('AIDOT_ADRESSES', env, limiteValeurCoffre('AIDOT_ADRESSES')));
}

export function reprendreAccesServeur(coffre, env) {
  const flux = Object.keys(env).map(nom => nom.replace(/_FILE$/, '')).filter(nom => FLUX.test(nom));
  let repris = 0;
  for (const nom of new Set([...DECLARES, ...ACCES_FOURNIS_PAR_SERVEUR, ...VARIABLES_SALONS_DISCORD, ...flux])) {
    if (coffre.existe(nom) || nomSecretServeur(nom, env)) continue;
    const limite = limiteValeurCoffre(nom);
    const valeur = nom === 'AIDOT_ADRESSES' ? lireAdressesAiDotConfigurees(env) : lireValeurConfiguree(nom, env, limite);
    if (!valeur || valeur.length > limite) continue;
    try { coffre.ecrire(nom, valeur); repris++; } catch { /* La configuration du serveur reste disponible. */ }
  }
  return repris;
}
