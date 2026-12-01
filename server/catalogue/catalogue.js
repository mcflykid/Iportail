import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { lireSourcePrivee } from '../stockage/reprise-coffre.js';
import { validerDefinition } from './validation.js';

const resume = ({ id, nom, categorie, icone, description, tailles, exemple }) => ({ id, nom, categorie, icone, description, tailles, ...(exemple ? { exemple } : {}) });

export function creerCatalogue({ dossier, definitionsInitiales = [], lireDefinitions = () => new Map() }) {
  if (typeof dossier !== 'string' || !dossier) throw new TypeError('Dossier de catalogue requis');
  const natifs = new Map(definitionsInitiales.map((def) => [validerDefinition(def).id, validerDefinition(def)]));
  async function lireFichiers() {
    let noms;
    try {
      if (!(await lstat(dossier)).isDirectory()) return new Map();
      noms = await readdir(dossier);
    } catch (e) { if (e.code === 'ENOENT') return new Map(); throw e; }
    const charges = new Map();
    for (const nom of noms.filter((n) => /^[a-z][a-z0-9-]{1,39}\.json$/.test(n))) {
      try {
        const contenu = lireSourcePrivee(dossier, join(dossier, nom), 32 * 1024);
        if (!contenu) continue;
        const def = validerDefinition(JSON.parse(contenu));
        if (nom === `${def.id}.json`) charges.set(def.id, def);
      } catch { /* Une définition cassée ou inconnue n'est pas chargée. */ }
    }
    return charges;
  }
  async function tous() { return new Map([...natifs, ...lireDefinitions(), ...await lireFichiers()]); }
  return {
    async lister({ complet = false } = {}) {
      const valeurs = [...(await tous()).values()];
      return valeurs.map((d) => complet ? structuredClone(d) : resume(d)).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    },
    async lire(id) { return (await tous()).get(id) ?? null; },
  };
}
