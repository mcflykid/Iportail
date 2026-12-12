export function rubriquesActualites({ sections = [], elements = [] }) {
  const recents = sections.find(s => s.id === 'recents')?.elements ?? (elements.length ? elements : sections[0]?.elements ?? []);
  const nonLus = sections.find(s => s.id === 'non-lus')?.elements ?? recents.filter(a => a.lu === false);
  const une = recents.slice(0, 2);
  const cle = a => a.id || a.lien || a.titre;
  const deja = new Set(une.map(cle));
  const suite = nonLus.filter(a => !deja.has(cle(a))).slice(0, 2);
  return [
    { titre: 'À la une', elements: une },
    { titre: suite.length ? 'Non lus' : 'À suivre', elements: suite.length ? suite : recents.slice(2, 4) },
  ].filter(r => r.elements.length);
}
