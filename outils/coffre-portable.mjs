import { constants, lstatSync } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { cheminsDonnees, dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre, LIMITE_ARCHIVE_COFFRE, VARIABLES_COFFRE } from '../server/prive/coffre-portable.js';
import { reserverVolume } from '../server/stockage/verrou-volume.js';

process.umask(0o077);
const [action, fichier, empreinte, ...reste] = process.argv.slice(2);
const env = process.env;
const dossier = dossierDonneesConfigure(env, null);

async function lirePhrase() {
  const morceaux = [];
  let taille = 0;
  try {
    for await (const morceau of process.stdin) {
      morceaux.push(morceau);
      taille += morceau.length;
      if (taille > 1026) throw new Error();
    }
    const brut = Buffer.concat(morceaux);
    try { return brut.toString('utf8').replace(/\r?\n$/, ''); }
    finally { brut.fill(0); }
  } finally { morceaux.forEach(morceau => morceau.fill(0)); }
}

async function lireFichier(chemin, maximum) {
  const fd = await open(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.size > maximum) throw new Error();
    const contenu = Buffer.alloc(info.size + 1);
    let decalage = 0;
    while (decalage < contenu.length) {
      const { bytesRead } = await fd.read(contenu, decalage);
      if (bytesRead === 0) break;
      decalage += bytesRead;
    }
    if (decalage !== info.size) throw new Error();
    return contenu.toString('utf8', 0, decalage);
  } finally { await fd.close(); }
}

async function ecrireArchive(chemin, archive) {
  const fd = await open(chemin, 'wx', 0o600);
  try { await fd.writeFile(archive); await fd.sync(); }
  finally { await fd.close(); }
}

try {
  if (action === 'completer' && fichier && empreinte && reste.length === 1) {
    const phrase = await lirePhrase();
    const envSource = JSON.parse(await lireFichier(empreinte, 128 * 1024));
    if (!envSource || Array.isArray(envSource) || typeof envSource !== 'object' ||
        Object.values(envSource).some(valeur => typeof valeur !== 'string')) throw new Error('Environnement résolu invalide');
    const outil = creerPortabiliteCoffre(null, {});
    const { archive, nombre } = await outil.completerDepuisEnv(await lireFichier(fichier, LIMITE_ARCHIVE_COFFRE), phrase, envSource);
    await ecrireArchive(reste[0], archive);
    console.log(JSON.stringify({ nombre }));
  } else if (!dossier || !fichier || !['exporter', 'apercu', 'importer'].includes(action) || reste.length ||
      (action === 'importer' ? !/^[0-9a-f]{64}$/.test(empreinte ?? '') : empreinte !== undefined)) {
    console.error('Usage : DATA_DIR=<volume> node outils/coffre-portable.mjs <exporter|apercu|importer> <archive> [empreinte de l’aperçu pour importer]. Phrase fournie sur l’entrée standard.');
    console.error('Fusion hors ligne : node outils/coffre-portable.mjs completer <archive source> <environnement source résolu JSON> <archive chiffrée neuve>.');
    process.exitCode = 1;
  } else {
    const phrase = await lirePhrase();
    await mkdir(dossier, { recursive: true, mode: 0o700 });
    const verrou = reserverVolume(dossier, true);
    try {
      const coffre = creerCoffre({ dossier, env, variablesAutorisees: VARIABLES_COFFRE, lectureStricte: true });
      const compteHistorique = Boolean(lstatSync(cheminsDonnees(dossier).auth, { throwIfNoEntry: false }));
      const outil = creerPortabiliteCoffre(coffre, env, { dossier, compteHistorique });
      if (action === 'exporter') {
        const { archive, nombre, omissionsConnecteurs } = await outil.exporter(phrase, { inclureCompte: true });
        await ecrireArchive(fichier, archive);
        console.log(JSON.stringify({ nombre, ...(omissionsConnecteurs && { omissionsConnecteurs }) }));
      } else {
        const archive = await lireFichier(fichier, LIMITE_ARCHIVE_COFFRE);
        const plan = action === 'apercu' ? await outil.apercu(archive, phrase) : await outil.importer(archive, phrase, empreinte);
        console.log(JSON.stringify(plan));
      }
    } finally { verrou.close(); }
  }
} catch (e) {
  console.error(e.statutCoffre ? e.message
    : e.code === 'EEXIST' ? 'L’archive existe déjà.'
    : [5, 6].includes(e.cause?.errcode) ? 'Volume utilisé par un autre processus.'
    : 'Opération du coffre impossible. Vérifiez le volume et le fichier.');
  process.exitCode = 1;
}
