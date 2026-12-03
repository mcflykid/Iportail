import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const IMAGE = /^[a-z0-9_-]+\.(?:png|svg|webp|jpe?g|ico)$/i;
const URL_ICONE = /(["'(])(\/assets\/icons(?:-v2)?\/[a-z0-9_/.-]+)(?=["')])/gi;

export function creerVersionsIcones(racine) {
  const empreintes = new Map();
  function parcourir(dossier) {
    const entrees = readdirSync(join(racine, dossier), { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entree of entrees) {
      const relatif = dossier + '/' + entree.name;
      if (entree.isDirectory() && /^[a-z0-9_-]+$/i.test(entree.name)) parcourir(relatif);
      if (entree.isFile() && IMAGE.test(entree.name)) {
        const empreinte = createHash('sha256').update(readFileSync(join(racine, relatif))).digest('hex').slice(0, 16);
        empreintes.set('/assets/' + relatif, empreinte);
      }
    }
  }
  for (const dossier of ['icons', 'icons-v2', 'fond/miniatures']) parcourir(dossier);
  const table = JSON.stringify([...empreintes]);
  return {
    empreinte: chemin => empreintes.get(chemin),
    revision: createHash('sha256').update(table).digest('hex'),
    reecrire(texte, extension, chemin) {
      if (chemin === 'dom.js') return texte.replace('/* empreintes-icones */ []', table);
      if (!['.html', '.webmanifest', '.css'].includes(extension)) return texte;
      return texte.replace(URL_ICONE, (avant, delimiteur, chemin) => {
        const version = empreintes.get(chemin);
        return version ? delimiteur + chemin + '?v=' + version : avant;
      });
    },
  };
}
