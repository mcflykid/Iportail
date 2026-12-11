import { dossierDonneesConfigure } from '../server/chemins-donnees.js';
import { demanderInstallationLocale } from '../server/prive/installation-modules.js';

try {
  if (process.argv.length !== 3 || process.argv[2] !== '--installer') {
    throw new Error('Usage : node outils/atelier3d-certificats.mjs --installer');
  }
  const statut = await demanderInstallationLocale(dossierDonneesConfigure(process.env));
  if (statut !== 200) {
    console.error(statut === 409
      ? 'Installation indisponible pendant une autre opération ou avec des fichiers montés.'
      : 'Installation du matériel MQTT indisponible.');
    process.exitCode = 1;
  } else console.log('Matériel MQTT vérifié et rangé dans le coffre.');
} catch {
  console.error('Utilisez node outils/atelier3d-certificats.mjs --installer dans le conteneur privé Iportail actif.');
  process.exitCode = 1;
}
