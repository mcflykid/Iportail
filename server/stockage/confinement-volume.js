import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { cheminsDonnees } from '../chemins-donnees.js';
import { erreur } from './archive-volume.js';

export function montagesSousVolume(volume) {
  const montages = new Set();
  if (process.platform !== 'linux') return montages;
  const prefixe = volume.endsWith(sep) ? volume : volume + sep;
  for (const ligne of readFileSync('/proc/self/mountinfo', 'utf8').split('\n')) {
    // Le noyau échappe notamment les espaces et les antislashs dans les points de montage.
    const chemin = ligne.split(' ', 5)[4]?.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
    if (chemin?.startsWith(prefixe) && chemin !== volume) montages.add(chemin);
  }
  return montages;
}

export function verifierArbreConfine(chemin, dev, montages) {
  const info = lstatSync(chemin, { throwIfNoEntry: false });
  if (!info) return;
  if (info.dev !== dev || montages.has(chemin) || !(info.isDirectory() || (info.isFile() && info.nlink === 1))) {
    throw erreur('CHEMIN', 'Chemin de données non confiné.');
  }
  if (info.isDirectory()) {
    for (const nom of readdirSync(chemin)) verifierArbreConfine(join(chemin, nom), dev, montages);
  }
}

export function verifierRepliHistorique(volume) {
  const racine = realpathSync(volume);
  const { dev } = lstatSync(racine);
  const montages = montagesSousVolume(racine);
  const chemins = cheminsDonnees(racine);
  // Les dossiers gérés couvrent aussi les fichiers SQLite et les réglages créés par les modules.
  const geres = new Set(Object.values(chemins).filter(chemin => typeof chemin === 'string')
    .map(chemin => relative(racine, chemin).split(sep)[0]));
  for (const base of [chemins.supervision, chemins.journalConnexions]) {
    for (const suffixe of ['-journal', '-wal', '-shm']) geres.add(relative(racine, base) + suffixe);
  }
  for (const nom of geres) verifierArbreConfine(join(racine, nom), dev, montages);
}
