import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

// Nom d'interface Linux : 15 caractères au plus, sans séparateur de chemin.
const NOM_INTERFACE = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,14}$/;
const PROFONDEUR_MAX = 8;
const DOSSIERS_MAX = 5000;
const NOUVEL_ESSAI_MS = 300_000;

// Cherche `devices/**/net/<interface>/statistics` dans l'arborescence /sys montée en lecture seule.
// Les compteurs de /sys sont l'interface stable du noyau : contrairement à /proc/<pid>/net/dev,
// leur montage n'est pas refusé par les noyaux récents. Les liens symboliques ne sont jamais
// suivis, la recherche reste donc confinée sous la racine montée ; profondeur et nombre de
// dossiers visités sont bornés.
export async function trouverStatistiquesReseau(racineSys, interfaceReseau) {
  if (typeof racineSys !== 'string' || !racineSys || !NOM_INTERFACE.test(interfaceReseau ?? '')) return null;
  let niveau = [join(racineSys, 'devices')];
  let visites = 0;
  for (let profondeur = 0; niveau.length && profondeur < PROFONDEUR_MAX; profondeur++) {
    const suivant = [];
    for (const dossier of niveau) {
      if (++visites > DOSSIERS_MAX) return null;
      let entrees;
      try { entrees = await readdir(dossier, { withFileTypes: true }); } catch { continue; }
      for (const entree of entrees) {
        if (!entree.isDirectory()) continue;
        const chemin = join(dossier, entree.name);
        if (entree.name === 'net' && await contientInterface(chemin, interfaceReseau)) {
          return join(chemin, interfaceReseau, 'statistics');
        }
        suivant.push(chemin);
      }
    }
    niveau = suivant;
  }
  return null;
}

async function contientInterface(dossierNet, interfaceReseau) {
  try {
    const entrees = await readdir(dossierNet, { withFileTypes: true });
    return entrees.some((e) => e.name === interfaceReseau && e.isDirectory());
  } catch { return false; }
}

// Garde en mémoire le dossier trouvé ; un échec n'est recherché à nouveau qu'après 5 minutes.
export function creerLecteurStatistiquesReseau(racineSys, interfaceReseau, horloge = Date.now) {
  let trouve = null;
  let echecA = null;
  return async function dossierStatistiques() {
    if (trouve) return trouve;
    if (echecA !== null && horloge() - echecA < NOUVEL_ESSAI_MS) return null;
    trouve = await trouverStatistiquesReseau(racineSys, interfaceReseau);
    echecA = trouve ? null : horloge();
    return trouve;
  };
}
