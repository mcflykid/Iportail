import { lireDefinitionsLocales } from './catalogue-local.js';
import { validerDefinition } from './validation.js';

const resume = ({ id, nom, categorie, icone, description, tailles, exemple }) => ({ id, nom, categorie, icone, description, tailles, ...(exemple ? { exemple } : {}) });

export function creerCatalogue({ dossier, definitionsInitiales = [], lireDefinitions = () => new Map() }) {
  if (typeof dossier !== 'string' || !dossier) throw new TypeError('Dossier de catalogue requis');
  const natifs = new Map(definitionsInitiales.map((def) => [validerDefinition(def).id, validerDefinition(def)]));
  function tous() {
    const locales = [...lireDefinitionsLocales(dossier)].map(([id, { definition }]) => [id, definition]);
    return new Map([...natifs, ...lireDefinitions(), ...locales]);
  }
  return {
    async lister({ complet = false } = {}) {
      const valeurs = [...tous().values()];
      return valeurs.map((d) => complet ? structuredClone(d) : resume(d)).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    },
    async lire(id) { return tous().get(id) ?? null; },
  };
}
