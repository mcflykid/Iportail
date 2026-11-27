// Conversions entre la teinte (0 à 360, curseur arc-en-ciel) et la couleur « #rrggbb » stockée dans reglages.icones.teinte.
// Module sans dépendance : testé directement par test/personnaliser.test.js.
// Conversions teinte (0-360) <-> couleur « #rrggbb » : le serveur ne stocke que la couleur.
export function teinteDepuisHex(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
}
export function hexDepuisTeinte(h, s = 0.7, l = 0.5) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return '#' + f(0) + f(8) + f(4);
}
