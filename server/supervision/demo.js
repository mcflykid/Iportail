// Mesures de démonstration de la supervision, pour l'essai local (DEV=1) : le portail se montre complet dès le premier lancement,
// sans serveur à surveiller. Valeurs fictives, déterministes (pas d'aléatoire), jamais utilisées en production.
const SPECS = {
  cpu: [['Processeur', '%', 18, 38]], memoire: [['Mémoire', '%', 42, 58]],
  reseau: [['Réception', 'Ko/s', 150, 420], ['Émission', 'Ko/s', 40, 130]],
  disques: [['Disque 1', '°C', 34, 38], ['Disque 2', '°C', 35, 39], ['Disque 3', '°C', 33, 37], ['Disque 4', '°C', 36, 40]],
  temperatures: [['Processeur', '°C', 40, 56], ['Disque 1', '°C', 34, 38]],
  freebox: [['Descendant', 'kB/s', 500, 40000], ['Montant', 'kB/s', 100, 900]],
  equipements: [['Serveur', '°C', 42, 48], ['Synology', '°C', 41, 45], ['Freebox', '°C', 80, 88]],
  buse: [['Buse', '°C', 205, 215]], plateau: [['Plateau', '°C', 53, 57]],
  'ace-humidite': [['Humidité', '%', 18, 24]], 'ace-temperature': [['Température', '°C', 38, 42]],
};
const DUREES = { '1h': 3600e3, '6h': 6 * 3600e3, '24h': 24 * 3600e3, '7j': 7 * 86400e3, '30j': 30 * 86400e3 };
export function mesureDemo(mesure, fenetre = '24h', maintenant = Date.now()) {
  const spec = SPECS[mesure];
  if (!spec) return null;
  const n = 96, duree = DUREES[fenetre] ?? DUREES['24h'];
  const points = Array.from({ length: n }, (_, i) => ({
    date: maintenant - (n - 1 - i) * (duree / n),
    valeurs: spec.map(([, , bas, haut], k) => Math.round((bas + (haut - bas) * (0.5 + 0.38 * Math.sin(i / 7 + k * 1.7) + 0.1 * Math.sin(i * 1.3 + k))) * 10) / 10),
  }));
  return { demo: true, series: spec.map(([nom, unite]) => ({ nom, unite })), points, ageSecondes: 60, interface: 'eth0', trous: 0, partiels: 0 };
}
