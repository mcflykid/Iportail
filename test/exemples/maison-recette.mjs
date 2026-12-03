export function creerLampesMaison() {
  return [
    { id: 'aidot:veilleuse', nom: 'Veilleuse', piece: 'Chambre', etat: 'off', luminosite: 45, teinte: { h: 20, s: 100 },
      capacites: { luminosite: true, couleur: true, blanc: true }, kelvin: { min: 2200, max: 6500, actuel: 3500 } },
    { id: 'aidot:lampadaire', nom: 'Lampadaire', piece: 'Salon', etat: 'on', luminosite: null, capacites: {} },
  ];
}

export function creerEnergieMaisonRecette(idVeilleuse) {
  return {
    lire: () => ({
      aujourdhui: '2026-11-24',
      lampes: [{ id: idVeilleuse, nom: 'Veilleuse', jours: [{ date: '2026-11-24', minutes: 55, wh: 8.25, estimee: true }] }],
      maison: { watts: 102, jours: [{ date: '2026-11-24', wh: 504 }] },
    }),
    arreter() {},
  };
}

export function observerLampesMaison(lampes, observeLe = Date.now()) {
  return lampes.map((lampe) => ({ ...lampe, observeLe }));
}
