// Compare deux versions « 1.2.3 » ; une version illisible est traitée comme incompatible.
export function versionAuMoins(version, minimum) {
  const lire = (v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? ''))?.slice(1).map(BigInt);
  const a = lire(version), b = lire(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}
