// Vérifie la chaîne du journal des connexions, en lecture seule. Le journal ne se vide, ne se purge et ne se modifie
// jamais à la main : seule la purge automatique des lignes de plus de 7 jours existe (dans le serveur).
// Usage : DATA_DIR=<volume> [COFFRE_CLE_FICHIER=<clé>] node outils/verifier-journal.mjs verifier
// Codes de sortie : 0 intact, 2 altéré, 1 action refusée ou vérification impossible.
import { existsSync } from 'node:fs';
import { cheminsDonnees, dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { verifierJournalLectureSeule } from '../server/prive/journal-connexions.js';

const [action, ...reste] = process.argv.slice(2);
const dossier = dossierDonneesConfigure(process.env, null);
const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris' });

if (action !== 'verifier' || reste.length || !dossier) {
  console.error('Action refusée : le journal des connexions ne peut être ni vidé, ni purgé, ni modifié. ' +
    'Seule la vérification existe : DATA_DIR=<volume> node outils/verifier-journal.mjs verifier');
  process.exit(1);
}

try {
  const chemins = cheminsDonnees(dossier);
  // Le coffre n’est ouvert que s’il existe : l’outil ne crée jamais de clé ni de fichier.
  const coffre = existsSync(chemins.coffre)
    ? creerCoffre({ dossier, env: process.env, lectureStricte: true })
    : null;
  const resultat = verifierJournalLectureSeule(chemins.journalConnexions, coffre?.journalConnexions.lire());
  if (resultat.etat === 'absent') console.log('Aucun journal des connexions dans ce volume.');
  else if (resultat.etat === 'non-scelle') console.log('Journal pas encore scellé : il le sera au prochain démarrage du portail.');
  else if (resultat.etat === 'intact') {
    const periode = resultat.nombre ? `, du ${date.format(resultat.debut)} au ${date.format(resultat.fin)}` : '';
    console.log(`Journal intact : ${resultat.nombre} ligne${resultat.nombre > 1 ? 's' : ''} vérifiée${resultat.nombre > 1 ? 's' : ''}${periode}.`);
  } else {
    console.log('Journal altéré :');
    for (const rupture of resultat.ruptures) console.log('- ' + (rupture.texte ?? 'Ancrage introuvable ou illisible'));
    process.exitCode = 2;
  }
} catch {
  console.error('Vérification impossible : coffre illisible ou base inaccessible.');
  process.exitCode = 1;
}
