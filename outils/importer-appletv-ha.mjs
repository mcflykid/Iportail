// Le fichier Home Assistant est monté en lecture seule et le portail est arrêté pendant l’import.
import { reserverVolume } from '../server/stockage/verrou-volume.js';
import { dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { creerCoffre } from '../server/prive/coffre.js';
import { familleAdresseAppleTv, portAppleTv } from '../server/prive/sources/appletv-native.js';
import { lireIdentifiants } from '../server/prive/sources/appletv-hap.js';

const LIMITE = 4 * 1024 * 1024;
const NOM_CIBLE = 'Apple TV du salon';
const refuser = () => { throw new Error('Import Apple TV refusé.'); };

async function lireConfiguration(chemin) {
  const fichier = await open(chemin, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const info = await fichier.stat();
    if (!info.isFile() || info.size > LIMITE) refuser();
    const octets = Buffer.alloc(LIMITE + 1);
    let taille = 0;
    while (taille <= LIMITE) {
      const { bytesRead } = await fichier.read(octets, taille, octets.length - taille);
      if (!bytesRead) break;
      taille += bytesRead;
    }
    if (taille > LIMITE) refuser();
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(octets.subarray(0, taille)));
  } finally {
    await fichier.close();
  }
}

function verifierIdentifiant(v) {
  if (typeof v !== 'string' || !v.length || v !== v.trim() || v.length > 160 || /[\u0000-\u001f\u007f]/.test(v)) refuser();
  return v;
}

function verifierAccessoire(v) {
  // Versions pyatv à quatre champs et ancien format AirPlay à deux champs.
  if (typeof v === 'string' && /^(?:[0-9a-f]{2}){1,128}:[0-9a-f]{64}$/i.test(v)) return;
  if (typeof v === 'string' && /^:[0-9a-f]{64}::(?:[0-9a-f]{2}){1,128}$/i.test(v)) return;
  lireIdentifiants(v);
}

function preparer(configuration, port) {
  if (!Array.isArray(configuration?.data?.entries)) refuser();
  const cibles = configuration.data.entries.filter((e) => e?.domain === 'apple_tv' &&
    (e.title === NOM_CIBLE || e.data?.name === NOM_CIBLE));
  if (cibles.length !== 1) refuser();
  const [cible] = cibles;
  const { address, credentials, identifiers } = cible.data ?? {};
  if (!familleAdresseAppleTv(address)) refuser();
  lireIdentifiants(credentials?.[4]);
  const entrees = [['APPLETV_ADRESSE', address], ['APPLETV_COMPANION_CREDENTIALS', credentials[4]]];
  for (const [protocole, nom] of [[3, 'AIRPLAY'], [5, 'RAOP']]) {
    const valeur = credentials[protocole];
    if (valeur == null || valeur === '') continue;
    verifierAccessoire(valeur);
    entrees.push(['APPLETV_' + nom + '_CREDENTIALS', valeur]);
  }
  if (cible.unique_id != null) entrees.push(['APPLETV_IDENTIFIANT', verifierIdentifiant(cible.unique_id)]);
  if (identifiers != null) {
    if (!Array.isArray(identifiers) || identifiers.length > 16) refuser();
    entrees.push(['APPLETV_IDENTIFIANTS', JSON.stringify(identifiers.map(verifierIdentifiant))]);
  }
  if (port !== undefined) {
    if (!portAppleTv(port)) refuser();
    entrees.push(['APPLETV_COMPANION_PORT', port]);
  }
  return entrees;
}

try {
  const env = process.env;
  const dossier = dossierDonneesConfigure(env, '/donnees');
  if (process.argv.length !== 3 || !isAbsolute(dossier) || !['unique', 'prive'].includes(env.ROLE || 'unique')) refuser();
  const entrees = preparer(await lireConfiguration(process.argv[2]), env.APPLETV_COMPANION_PORT);
  const verrou = reserverVolume(dossier);
  try {
    const coffre = creerCoffre({ dossier, env, lectureStricte: true, variablesAutorisees: entrees.map(([nom]) => nom) });
    coffre.ecrireLot(entrees);
  } finally { verrou.close(); }
  console.log(entrees.map(([nom, valeur]) => nom + ' · ' + valeur.length + ' caractères').join('\n'));
} catch {
  console.error('Import Apple TV refusé.');
  process.exitCode = 1;
}
