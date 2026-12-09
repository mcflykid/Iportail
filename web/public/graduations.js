// Trois graduations rondes [haut, milieu, bas] qui encadrent les mesures (#820).
// Les températures peuvent être négatives ; les pourcentages restent entre 0 et 100.
export function graduations(min, max, unite) {
  if (max - min < 1e-9) {
    const marge = Math.max(Math.abs(max) * 0.1, 1);
    [min, max] = [unite === '°C' ? min - Math.min(1, marge) : Math.max(0, min - marge), max + Math.min(1, marge)];
  }
  const ordre = 10 ** Math.floor(Math.log10((max - min) / 2));
  const bas = Math.floor(min / ordre) * ordre;
  const pas = Math.ceil((max - bas) / 2 / (ordre / 2) - 1e-9) * (ordre / 2);
  const debut = unite === '%' && bas + 2 * pas > 100 ? Math.max(0, 100 - 2 * pas) : bas;
  // Les multiples de 0,1 ne sont pas exacts en binaire : on efface le bruit.
  return [debut + 2 * pas, debut + pas, debut].map((v) => Number(v.toFixed(6)));
}
