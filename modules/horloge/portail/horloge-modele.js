export function fuseauxHorloge(fuseauActuel, mondiaux = []) {
  return [...new Set([fuseauActuel, ...mondiaux].filter((f) => typeof f === 'string' && f.trim()))];
}
