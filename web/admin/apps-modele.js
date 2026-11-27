import { nouvelIdentifiant } from '/app/accueil-modele.js';

// Ordre de placement des sorties de pile/dossier dans l’éditeur.
export function placeDansCategorie(pages, p, w, h, premierLibre, prive = pages[p]?.prive === true) {
  const ordre = pages.flatMap((page, i) => (page.prive === true) === prive ? [i] : []);
  if (ordre.includes(p)) ordre.splice(0, 0, ...ordre.splice(ordre.indexOf(p), 1));
  for (const q of ordre) {
    const pos = premierLibre(q, w, h);
    if (pos) return { q, pos };
  }
  if (pages.length >= 50) return null;
  pages.push({ id: nouvelIdentifiant('page', pages), elements: [], ...(prive ? { prive: true } : {}) });
  return { q: pages.length - 1, pos: { col: 0, lig: 0 }, nouvelle: true };
}

export function retirerAppDeLaDisposition(m, id, { supprimer = false } = {}) {
  m.dock = m.dock.filter((k) => k !== id);
  for (const page of m.pages) page.elements = page.elements.filter((it) => it.type !== 'app' || it.id !== id);
  for (const [k, dossier] of Object.entries(m.dossiers)) {
    dossier.enfants = dossier.enfants.filter((x) => x !== id);
    if (!dossier.enfants.length) {
      delete m.dossiers[k];
      for (const page of m.pages) page.elements = page.elements.filter((it) => it.type !== 'dossier' || it.id !== k);
    }
  }
  if (supprimer) {
    delete m.apps[id];
    for (const w of Object.values(m.widgets)) if (w.config?.app === id) delete w.config.app;
  }
}
