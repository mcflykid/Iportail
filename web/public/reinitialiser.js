import { nouvelIdentifiant } from './accueil-modele.js';

export function reinitialiserAccueil(disposition) {
  const d = structuredClone(disposition);
  const publiques = d.pages.filter((p) => !p.prive);
  if (!publiques.length) return null;
  const prives = new Set(), dossiersPrives = new Set(), pilesPrivees = new Set();
  for (const p of d.pages.filter((p) => p.prive)) for (const it of p.elements) {
    if (it.type === 'app') prives.add(it.id);
    if (it.type === 'dossier') {
      dossiersPrives.add(it.id);
      for (const id of d.dossiers[it.id]?.enfants ?? []) prives.add(id);
    }
    if (it.type === 'widget') prives.add(d.widgets[it.id]?.config?.app);
    if (it.type === 'pile') {
      pilesPrivees.add(it.id);
      for (const id of d.piles[it.id]?.widgets ?? []) prives.add(d.widgets[id]?.config?.app);
    }
  }
  const placees = new Set(d.dock), aPlacer = new Set();
  for (const p of publiques) {
    for (const it of p.elements) {
      if (it.type === 'app') placees.add(it.id);
      if (it.type === 'dossier') for (const id of d.dossiers[it.id]?.enfants ?? []) aPlacer.add(id);
    }
    p.elements = p.elements.filter((it) => !['dossier', 'pile'].includes(it.type));
  }
  for (const [id, app] of Object.entries(d.apps)) {
    if (app.bibliothequePublique && !prives.has(id)) aPlacer.add(id);
  }
  const apps = [...aPlacer].filter((id) => !placees.has(id) && Object.hasOwn(d.apps, id))
    .sort((a, b) => d.apps[a].label.localeCompare(d.apps[b].label, 'fr', { sensitivity: 'base' }) || a.localeCompare(b));
  d.dossiers = Object.fromEntries(Object.entries(d.dossiers).filter(([id]) => dossiersPrives.has(id)));
  d.piles = Object.fromEntries(Object.entries(d.piles ?? {}).filter(([id]) => pilesPrivees.has(id)));

  let p = publiques.at(-1), caseSuivante = Math.max(0, ...p.elements.map((it) => (it.lig + it.h - 1) * 12 + it.col + it.w));
  for (const id of apps) {
    if (caseSuivante >= 12 * 16) {
      if (d.pages.length >= 50) return null;
      p = { id: nouvelIdentifiant('page', d.pages), elements: [] };
      d.pages.push(p);
      caseSuivante = 0;
    }
    p.elements.push({ type: 'app', id, col: caseSuivante % 12, lig: Math.floor(caseSuivante / 12), w: 1, h: 1 });
    caseSuivante++;
  }
  return d;
}
