import { COLONNES_ACCUEIL, LIGNES_ACCUEIL, nouvelIdentifiant } from './accueil-modele.js';

const capacite = COLONNES_ACCUEIL * LIGNES_ACCUEIL;

function* placesLibres(pages, finDernierePage) {
  const derniere = pages.at(-1);
  for (const page of pages.toReversed()) {
    // Les cases de fin de la dernière page sont sélectionnées en priorité.
    const fin = page === derniere ? finDernierePage : capacite;
    for (let i = 0; i < fin; i++) {
      const col = i % COLONNES_ACCUEIL, lig = Math.floor(i / COLONNES_ACCUEIL);
      if (!page.elements.some(it => col >= it.col && col < it.col + it.w && lig >= it.lig && lig < it.lig + it.h)) {
        yield { page, col, lig };
      }
    }
  }
}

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

  let p = publiques.at(-1), caseSuivante = Math.max(0, ...p.elements.map((it) => (it.lig + it.h - 1) * COLONNES_ACCUEIL + it.col + it.w));
  const libres = placesLibres(publiques, caseSuivante);
  const places = [];
  for (let i = 0; i < apps.length; i++) {
    let place = caseSuivante >= capacite ? libres.next().value : null;
    if (!place) {
      if (caseSuivante >= capacite) {
        if (d.pages.length >= 50) return null;
        p = { id: nouvelIdentifiant('page', d.pages), elements: [] };
        d.pages.push(p);
        caseSuivante = 0;
      }
      place = { page: p, col: caseSuivante % COLONNES_ACCUEIL, lig: Math.floor(caseSuivante / COLONNES_ACCUEIL) };
      caseSuivante++;
    }
    places.push(place);
  }
  const ordrePages = new Map(d.pages.map((page, i) => [page, i]));
  places.sort((a, b) => ordrePages.get(a.page) - ordrePages.get(b.page) || a.lig - b.lig || a.col - b.col);
  places.forEach(({ page, col, lig }, i) => {
    const id = apps[i];
    page.elements.push({ type: 'app', id, col, lig, w: 1, h: 1 });
  });
  return d;
}
