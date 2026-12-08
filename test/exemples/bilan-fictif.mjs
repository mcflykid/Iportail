// Jeu fictif des bilans Discord : un serveur et un NAS imaginaires, relevés toutes les 5 minutes.
// Il reproduit les situations repérées sur les images : relevés partiels, pic au-dessus du seuil,
// processeur très chaud, volume NAS presque plein, partages SMB joignables. Aucune donnée réelle.
const PAS = 300_000;
export const FIN_SOIR = Date.parse('2026-12-08T21:00:00+01:00');

const ondule = (i, amplitude, periode = 37) => amplitude * Math.sin(i / periode * 2 * Math.PI);

// `debut` : premier emplacement mesuré (0 = journée complète, 180 = relevés seulement sur les 9 dernières heures).
export function historiqueFictif({ fin = FIN_SOIR, debut = 120, disques = DISQUES_FICTIFS } = {}) {
  return Array.from({ length: 288 }, (_, i) => {
    if (i < debut) return undefined;
    const date = fin - (287 - i) * PAS;
    const charge = i > 200;
    const releve = {
      date, cpu: Math.round(charge ? 62 + ondule(i, 6) : 9 + ondule(i, 3)), memoire: charge ? 24 + ondule(i, 1) : 20,
      temperature: charge ? 94 + (i % 5) / 2 : 61, volume: 47.5, reception: 120_000, emission: 30_000,
      raidDegrades: null, dockerActifs: 22, dockerEnDefaut: 0,
      nas_volume: 92.4, nas_raid: 0, nas_smb: 0, nas_maj: 0,
    };
    disques.forEach(({ dev, base }, j) => { releve['t_' + dev] = Math.round(base + ondule(i + j * 11, 2)); });
    // Pic fictif de 58 °C sur le premier disque, 25 relevés après le début des mesures.
    if (i === debut + 25) releve.t_sda = 58;
    for (let b = 1; b <= 8; b++) releve['nas_t_' + b] = 36 + (b % 3) + Math.round(ondule(i + b * 7, 1));
    return releve;
  });
}

export const DISQUES_FICTIFS = [
  { dev: 'sda', nom: 'Modèle A 1 To', base: 53, temperature: 54, seuil: 55 },
  { dev: 'sdb', nom: 'Modèle B 3 To', base: 42, temperature: 43, seuil: 55 },
  { dev: 'sdc', nom: 'Modèle A 1 To', base: 46, temperature: 47, seuil: 55 },
  { dev: 'sdd', nom: 'Modèle C 3 To', base: 51, temperature: 52, seuil: 55 },
  { dev: 'sde', nom: 'Modèle C 3 To', base: 40, temperature: 40, seuil: 55 },
  { dev: 'nvme0n1', nom: 'Modèle D 512 Go', base: 44, temperature: 45, seuil: 70 },
];

export const PLEX_FICTIF = { lectures: 2, minutes: 85, spectateurs: 1, filmsSemaine: 3, episodesSemaine: 5 };
