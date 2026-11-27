import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { validerDefinition } from './validation.js';

const resume = ({ id, nom, categorie, icone, description, tailles, exemple }) => ({ id, nom, categorie, icone, description, tailles, ...(exemple ? { exemple } : {}) });

export function creerCatalogue({ dossier, definitionsInitiales = [] }) {
  if (typeof dossier !== 'string' || !dossier) throw new TypeError('Dossier de catalogue requis');
  const natifs = new Map(definitionsInitiales.map((def) => [validerDefinition(def).id, validerDefinition(def)]));
  async function lireFichiers() {
    let noms;
    try { noms = await readdir(dossier); } catch (e) { if (e.code === 'ENOENT') return new Map(); throw e; }
    const charges = new Map();
    for (const nom of noms.filter((n) => /^[a-z][a-z0-9-]{1,39}\.json$/.test(n))) {
      try {
        const def = validerDefinition(JSON.parse(await readFile(join(dossier, nom), 'utf8')));
        if (nom === `${def.id}.json`) charges.set(def.id, def);
      } catch { /* Une définition cassée ou inconnue n'est pas chargée. */ }
    }
    return charges;
  }
  async function tous() { return new Map([...natifs, ...await lireFichiers()]); }
  return {
    async lister({ complet = false } = {}) {
      const valeurs = [...(await tous()).values()];
      return valeurs.map((d) => complet ? structuredClone(d) : resume(d)).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    },
    async lire(id) { return (await tous()).get(id) ?? null; },
  };
}
