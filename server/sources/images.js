import { createHash, createHmac, randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import { lireSourcePrivee } from '../stockage/reprise-coffre.js';
import { ecrireJsonDurable } from '../stockage/json-documents.js';
import { cheminPlex } from './plex.js';

const MAX_REFERENCES = 128;

export function creerImages(plex, { fichier, configuration } = {}) {
  const cle = randomBytes(32);
  const references = new Map();
  const enCours = new Map();
  const cache = new Map();
  let octets = 0;
  let sauvegarde = Promise.resolve();
  let dernierEtat;
  const contexte = fichier && createHash('sha256').update(JSON.stringify(configuration)).digest('hex');
  if (fichier && plex) {
    try {
      const contenu = lireSourcePrivee(dirname(fichier), fichier, MAX_REFERENCES * 96);
      const etat = contenu && JSON.parse(contenu);
      if (etat?.contexte === contexte && Array.isArray(etat.affiches) && etat.affiches.length <= MAX_REFERENCES) {
        for (const [id, chemin] of etat.affiches) {
          if (/^[a-f0-9]{24}$/.test(id) && cheminPlex(chemin)) {
            references.set(id, { chemin, format: 'affiche', classement: true });
          }
        }
        dernierEtat = JSON.stringify(etat);
      }
    } catch { references.clear(); }
  }

  function sauvegarderClassement() {
    if (!fichier || !plex) return;
    const affiches = [...references].filter(([, ref]) => ref.classement).map(([id, ref]) => [id, ref.chemin]);
    const etat = { contexte, affiches };
    const prochain = JSON.stringify(etat);
    if (prochain !== dernierEtat) {
      dernierEtat = prochain;
      sauvegarde = sauvegarde.then(() => ecrireJsonDurable(fichier, etat)).catch(() => {
        if (dernierEtat === prochain) dernierEtat = undefined;
      });
    }
    return sauvegarde;
  }

  function retirer(id) {
    octets -= cache.get(id).image?.octets.length ?? 0;
    cache.delete(id);
  }

  function memoriserReference(id, reference) {
    references.delete(id);
    references.set(id, reference);
    if (references.size > MAX_REFERENCES) {
      const expiree = [...references].find(([, ref]) => !ref.classement && ref.expiration <= Date.now());
      references.delete(expiree?.[0] ?? references.keys().next().value);
    }
    return id;
  }

  function referencer(chemin, format = 'affiche') {
    if (!plex || !cheminPlex(chemin) || !['affiche', 'fond'].includes(format)) return null;
    const id = createHmac('sha256', cle).update(format).update(':').update(chemin).digest('hex').slice(0, 24);
    return memoriserReference(id, { chemin, format, expiration: Date.now() + 300_000 });
  }

  function referencerClassement(chemin) {
    if (!fichier) return referencer(chemin);
    if (!plex || !cheminPlex(chemin)) return null;
    for (const [id, ref] of references) {
      if (ref.classement && ref.chemin === chemin) return memoriserReference(id, ref);
    }
    const id = createHmac('sha256', cle).update('classement:').update(chemin).digest('hex').slice(0, 24);
    return memoriserReference(id, { chemin, format: 'affiche', classement: true });
  }

  async function charger(id, { chemin, format }) {
    const image = await plex.image(chemin, format).catch(() => null);
    cache.set(id, { image, expiration: Date.now() + (image ? 300_000 : 5000) });
    octets += image?.octets.length ?? 0;
    while (cache.size > 64 || octets > 16 * 1024 * 1024) retirer(cache.keys().next().value);
    return image;
  }

  async function image(id, { prive = false } = {}) {
    const reference = references.get(id);
    if (!reference || (reference.classement ? !prive : reference.expiration <= Date.now())) return null;
    const entree = cache.get(id);
    if (entree?.expiration > Date.now()) return entree.image;
    if (entree) retirer(id);
    if (enCours.has(id)) return enCours.get(id);
    if (enCours.size >= 8) return null;

    const requete = charger(id, reference).finally(() => enCours.delete(id));
    enCours.set(id, requete);
    return requete;
  }

  return { referencer, referencerClassement, sauvegarderClassement, image };
}
