// L'installation de démonstration des tests couvre plusieurs profils et pages privées.
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { creerApplication as demarrer } from '../server/index.js';
import { cheminsDonnees } from '../server/chemins-donnees.js';
export * from '../server/index.js';

// Aucun test ne dépend d’Internet : météo fictive, sauf si le test fournit son propre appel.
const meteoFictive = async () => new Response(JSON.stringify({ current: { temperature_2m: 12, weather_code: 1 } }),
  { headers: { 'Content-Type': 'application/json' } });

export function creerApplication(options = {}) {
  // `fichierDefaut` : disposition de départ ; par défaut le catalogue d’exemple, `data/disposition.defaut.json` pour
  // vérifier l’accueil d’une nouvelle installation.
  const { modulesActifs, fichierDefaut = fileURLToPath(new URL('./exemples/catalogue.json', import.meta.url)), ...application } = options;
  if (modulesActifs !== undefined) {
    if (!Array.isArray(modulesActifs) || modulesActifs.some(id => typeof id !== 'string')) {
      throw new TypeError('modulesActifs doit être une liste explicite d’identifiants.');
    }
    const dossierDonnees = application.dossierDonnees;
    if (!dossierDonnees) throw new TypeError('modulesActifs exige un dossierDonnees de test.');
    const racineModules = application.racineModules ?? fileURLToPath(new URL('../modules/', import.meta.url));
    const idsExistants = [], idsOptionnels = [];
    for (const id of readdirSync(racineModules)) {
      try {
        const manifeste = JSON.parse(readFileSync(join(racineModules, id, 'manifest.json'), 'utf8'));
        if (manifeste.id === id) {
          idsExistants.push(id);
          if (!manifeste.indispensable) idsOptionnels.push(id);
        }
      } catch { /* Les dossiers sans manifeste valide ne font pas partie du catalogue. */ }
    }
    const chemins = cheminsDonnees(dossierDonnees);
    const catalogue = chemins.catalogueModules;
    const disposition = chemins.disposition;
    const inconnus = modulesActifs.filter(id => !idsExistants.includes(id));
    if (inconnus.length) throw new TypeError(`Modules de test inconnus : ${inconnus.join(', ')}`);
    const dejaInitialise = [catalogue, chemins.coffre, disposition, chemins.auth, chemins.sessions,
      chemins.modeLocal, chemins.supervision].some(existsSync);
    if (!dejaInitialise) {
      // Une disposition présente représente un volume déjà initialisé : l’état de test
      // ne sera pas remplacé par le parcours réel de première installation (#645).
      mkdirSync(dirname(disposition), { recursive: true, mode: 0o700 });
      writeFileSync(disposition, readFileSync(fichierDefaut), { flag: 'wx', mode: 0o600 });
      mkdirSync(dirname(catalogue), { recursive: true, mode: 0o700 });
      writeFileSync(catalogue, JSON.stringify({ version: 1, rev: 0, installes: [],
        desactives: idsOptionnels.filter(id => !modulesActifs.includes(id)), migrations: [] }), { flag: 'wx', mode: 0o600 });
    }
  }
  return demarrer({ fichierDefaut, appelerMeteo: application.appelerHttp ?? meteoFictive, ...application });
}
