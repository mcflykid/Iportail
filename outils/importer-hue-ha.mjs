// Reprend la clé d'application du pont Hue depuis la configuration de Home Assistant (core.config_entries, montée en lecture seule)
// et la range dans le coffre du portail sous HUE_APP_KEY. Évite de rappuyer sur le bouton du pont.
// La clé n'est ni affichée ni journalisée : seule sa longueur est écrite. Lancer le portail à l'arrêt.
// Usage : DATA_DIR=/donnees node outils/importer-hue-ha.mjs /lecture/ha/core.config_entries
import { reserverVolume } from '../server/stockage/verrou-volume.js';
import { dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { creerCoffre } from '../server/prive/coffre.js';

const LIMITE = 4 * 1024 * 1024;
const refuser = () => { throw new Error('Import Hue refusé.'); };
const IPV4_PRIVEE = /^(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/;

async function lireConfiguration(chemin) {
  const fichier = await open(chemin, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const info = await fichier.stat();
    if (!info.isFile() || info.size > LIMITE) refuser();
    const octets = Buffer.alloc(info.size);
    await fichier.read(octets, 0, octets.length, 0);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(octets));
  } finally { await fichier.close(); }
}

// Exactement une entrée « hue » avec une clé plausible (API v2 du pont) et une adresse privée.
export function preparerImportHue(configuration) {
  const entrees = (configuration?.data?.entries ?? []).filter((e) => e?.domain === 'hue');
  if (entrees.length !== 1) refuser();
  const { host, api_key: cle } = entrees[0].data ?? {};
  if (typeof cle !== 'string' || !/^[A-Za-z0-9_-]{20,80}$/.test(cle) || typeof host !== 'string' || !IPV4_PRIVEE.test(host)) refuser();
  return [['HUE_APP_KEY', cle]];
}

if (process.argv[1]?.endsWith('importer-hue-ha.mjs')) {
  try {
    const env = process.env;
    const dossier = dossierDonneesConfigure(env, '/donnees');
    if (process.argv.length !== 3 || !isAbsolute(dossier) || !['unique', 'prive'].includes(env.ROLE || 'unique')) refuser();
    const entrees = preparerImportHue(await lireConfiguration(process.argv[2]));
    const verrou = reserverVolume(dossier);
    try {
      const coffre = creerCoffre({ dossier, env, lectureStricte: true, variablesAutorisees: entrees.map(([nom]) => nom) });
      coffre.ecrireLot(entrees);
    } finally { verrou.close(); }
    console.log(entrees.map(([nom, valeur]) => nom + ' · ' + valeur.length + ' caractères').join('\n'));
  } catch {
    console.error('Import Hue refusé.');
    process.exitCode = 1;
  }
}
