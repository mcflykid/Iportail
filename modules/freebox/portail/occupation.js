const INTERVALLE = 10_000;
export const DUREE_OCCUPATION = 5 * 60_000;

export function creerSuiviOccupation({ lire, visible, publier, horloge = Date.now, programmer = setTimeout, annuler = clearTimeout }) {
  let minuteur = null, enCours = false, ferme = false, cartes = new Map();
  const actif = () => !ferme && visible();

  function synchroniser() {
    if (!actif()) {
      if (minuteur !== null) annuler(minuteur);
      minuteur = null;
    } else if (!enCours && minuteur === null) void relever();
  }

  async function relever() {
    enCours = true;
    try {
      const donnees = await lire();
      if (!actif()) return;
      const date = horloge();
      const nouvelles = new Map();
      for (const carte of donnees.cartes) {
        const derniere = cartes.get(carte.numero);
        const memeCanal = derniere && derniere.canal === carte.canal && derniere.bande === carte.bande;
        const points = memeCanal ? derniere.points.filter(p => p.date >= date - DUREE_OCCUPATION) : [];
        if (Number.isFinite(carte.occupation) && (!memeCanal || derniere.releve !== carte.releve)) {
          points.push({ date, valeur: carte.occupation });
        }
        nouvelles.set(carte.numero, { ...carte, points: points.slice(-31), date });
      }
      cartes = nouvelles;
      publier(cartes);
    } catch {
      if (actif()) {
        cartes = new Map();
        publier(cartes);
      }
    } finally {
      enCours = false;
      if (actif()) minuteur = programmer(() => { minuteur = null; synchroniser(); }, INTERVALLE);
    }
  }

  return { synchroniser, fermer() {
    ferme = true;
    cartes = new Map();
    synchroniser();
  } };
}
