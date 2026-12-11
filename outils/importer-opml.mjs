import { reserverVolume } from '../server/stockage/verrou-volume.js';
import { dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs';
import { creerMoteur, importerOpml } from './actualites-volume.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerSuiviQuotas } from '../server/prive/quota-module.js';
import { TAILLE_XML } from '../modules/actualites/serveur/xml.js';

function lireFichier(chemin) {
  const fd = openSync(chemin, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > TAILLE_XML) throw new Error('Fichier OPML trop volumineux ou invalide.');
    const tampon = Buffer.alloc(TAILLE_XML + 1);
    let total = 0;
    while (total < tampon.length) {
      const n = readSync(fd, tampon, total, tampon.length - total, null);
      if (n === 0) break;
      total += n;
    }
    if (total > TAILLE_XML) throw new Error('Fichier OPML trop volumineux.');
    return new TextDecoder('utf-8', { fatal: true }).decode(tampon.subarray(0, total));
  } finally { closeSync(fd); }
}

try {
  const [action, fichier, ...reste] = process.argv.slice(2);
  const dossier = dossierDonneesConfigure(process.env, null);
  if (!['import', 'export'].includes(action) || !fichier || reste.length || !dossier) {
    throw new Error('Usage : DATA_DIR=<dossier de données> node outils/importer-opml.mjs import|export <fichier.opml>');
  }
  mkdirSync(dossier, { recursive: true, mode: 0o700 });
  const verrou = reserverVolume(dossier, true);
  try {
    const quota = creerSuiviQuotas(dossier, { env: process.env }).pour('actualites');
    await quota.actualiser();
    const coffre = creerCoffre({ dossier, lectureStricte: true });
    const moteur = creerMoteur({ dossier, coffre, quota });
    if (action === 'import') {
      const sources = importerOpml(lireFichier(fichier));
      moteur.abonner(sources);
      console.log(`${sources.length} abonnement(s) traité(s).`);
    } else {
      const texte = moteur.exporter();
      writeFileSync(fichier, texte, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      console.log('Abonnements exportés.');
    }
  } finally { verrou.close(); }
} catch (e) {
  console.error(e.code === 'QUOTA_MODULE' || e.message?.startsWith('Usage :')
    ? e.message : 'Opération OPML impossible. Vérifiez le fichier et le dossier de données.');
  process.exitCode = 1;
}
