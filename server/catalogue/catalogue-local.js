import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lireSourcePrivee, preparerSourcePrivee } from '../stockage/reprise-coffre.js';
import { validerDefinition } from './validation.js';

const NOM = /^[a-z][a-z0-9-]{1,39}\.json$/;
const LIMITE_SOURCE = 2 * 1024 ** 2;

export function lireDefinitionsLocales(dossier, racine = dirname(dossier), { preuves = false } = {}) {
  const resultat = new Map();
  const info = lstatSync(dossier, { throwIfNoEntry: false });
  if (!info?.isDirectory()) return resultat;
  for (const nom of readdirSync(dossier).filter(nom => NOM.test(nom)).sort()) {
    try {
      const chemin = join(dossier, nom);
      const source = preuves ? preparerSourcePrivee(racine, chemin, LIMITE_SOURCE) : null;
      const contenu = preuves ? source?.contenu : lireSourcePrivee(racine, chemin, LIMITE_SOURCE);
      if (!contenu) continue;
      const definition = validerDefinition(JSON.parse(contenu));
      if (nom === definition.id + '.json') resultat.set(definition.id, { definition, source, chemin });
    } catch { /* Les définitions locales invalides restent à disposition de l’exploitant. */ }
    if (preuves && resultat.size > 64) throw new Error('Trop de définitions locales pour la reprise automatique.');
  }
  return resultat;
}
