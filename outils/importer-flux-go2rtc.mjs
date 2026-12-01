// Lit le fichier monté en lecture seule. Le coffre doit être hors service pendant l’import.
import { reserverVolume } from '../server/stockage/verrou-volume.js';
import { dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import { creerCoffre } from '../server/prive/coffre.js';
import { nomsCameras, nomsCamerasDuCoffre } from '../server/prive/sources/camera.js';
import { cleRtsp } from '../server/prive/sources/camera-portail.js';
import { adresseRtsp } from '../server/prive/sources/go2rtc-embarque.js';

const LIMITE = 128 * 1024;
const refuser = () => { throw new Error('Import du flux go2rtc refusé.'); };

async function lireConfiguration(chemin) {
  const fichier = await open(chemin, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const info = await fichier.stat();
    if (!info.isFile() || info.size > LIMITE) refuser();
    const octets = Buffer.alloc(LIMITE + 1);
    let lus = 0;
    while (lus <= LIMITE) {
      const { bytesRead } = await fichier.read(octets, lus, octets.length - lus);
      if (!bytesRead) break;
      lus += bytesRead;
    }
    if (lus > LIMITE) refuser();
    return new TextDecoder('utf-8', { fatal: true }).decode(octets.subarray(0, lus));
  } finally {
    await fichier.close();
  }
}

function lireAdresse(scalaire) {
  const texte = scalaire.trim();
  const entreGuillemets = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?: +#.*)?$/.exec(texte)?.[1];
  const url = entreGuillemets?.startsWith('"') ? JSON.parse(entreGuillemets)
    : entreGuillemets ? entreGuillemets.slice(1, -1).replaceAll("''", "'") : texte.replace(/ +#.*$/, '');
  if (!url.startsWith('rtsp://') || /[\s\\]/u.test(url)) refuser();
  const adresse = adresseRtsp(url);
  const hote = new URL(adresse).hostname;
  if (hote.startsWith('[')) {
    // Adresses IPv6 locales uniques (fc00::/7), sans zone ni IPv4 mappée.
    if (isIP(hote.slice(1, -1)) !== 6 || !/^\[f[cd][0-9a-f]{2}:/i.test(hote)) refuser();
  } else if (isIP(hote) !== 4 || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hote)) refuser();
  return adresse;
}

function lireFlux(configuration) {
  // Sous-ensemble de YAML utilisé par go2rtc : une source scalaire ou une liste
  // à un élément par caméra. Toute syntaxe ambiguë dans « streams » est refusée.
  const flux = new Map();
  let trouve = false, dansStreams = false, indentation, enAttente;
  for (const ligne of configuration.split(/\r?\n/)) {
    if (/^ *(?:#.*)?$/.test(ligne)) continue;
    if (/^\s*\t/.test(ligne)) refuser();
    const espaces = /^ */.exec(ligne)[0].length;
    if (espaces === 0) {
      if (enAttente || !/^[a-zA-Z0-9_]+:(?:\s|$)/.test(ligne)) refuser();
      dansStreams = /^streams:/.test(ligne);
      if (dansStreams) {
        if (trouve || !/^streams: *(?:#.*)?$/.test(ligne)) refuser();
        trouve = true;
      }
    } else if (dansStreams) {
      indentation ??= espaces;
      const contenu = ligne.slice(espaces);
      if (enAttente) {
        if (espaces < indentation || !contenu.startsWith('- ')) refuser();
        flux.set(enAttente, lireAdresse(contenu.slice(2)));
        enAttente = undefined;
      } else {
        const entree = /^([a-z][a-z0-9_]{0,23}):(?: +(.*))?$/.exec(contenu);
        const nom = entree?.[1];
        if (espaces !== indentation || !nom || ['liste', 'flux'].includes(nom) || flux.has(nom) || flux.size >= 8) refuser();
        const valeur = entree[2]?.trim();
        if (!valeur || valeur.startsWith('#')) enAttente = nom;
        else flux.set(nom, lireAdresse(valeur));
      }
    }
  }
  if (enAttente || !flux.size) refuser();
  return flux;
}

try {
  const env = process.env;
  const dossier = dossierDonneesConfigure(env, '/donnees');
  if (process.argv.length !== 3 || !isAbsolute(dossier) || !['unique', 'prive'].includes(env.ROLE || 'unique')) refuser();
  const flux = lireFlux(await lireConfiguration(process.argv[2]));
  const entrees = [...flux].map(([nom, adresse]) => [cleRtsp(nom), adresse]);
  const verrou = reserverVolume(dossier);
  try {
    const coffre = creerCoffre({ dossier, env, lectureStricte: true, variablesAutorisees: entrees.map(([cle]) => cle) });
    const existantes = nomsCameras(env, { inclureReserves: true }).filter((nom) => env[cleRtsp(nom)]);
    if (new Set([...existantes, ...nomsCamerasDuCoffre(coffre), ...flux.keys()]).size > 8) refuser();
    coffre.ecrireLot(entrees);
  } finally { verrou.close(); }
  console.log([...flux.keys(), flux.size + (flux.size === 1 ? ' flux importé' : ' flux importés')].join('\n'));
} catch {
  console.error('Import du flux go2rtc refusé.');
  process.exitCode = 1;
}
