const normaliser = (texte) => String(texte).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// La route réserve les services de supervision à une session réelle.
export function rechercher(requete, { ouvrir } = {}) {
  const mots = normaliser(requete).split(/\s+/).filter(Boolean);
  return (ouvrir?.() ?? []).filter((s) => mots.every((m) => normaliser(s.nom).includes(m)))
    .map((s) => ({ titre: s.nom, detail: s.disponible ? 'Disponible' : 'Indisponible', cible: s.id }));
}
