export const libelleMeteo = (c) => c === 0 ? 'Dégagé' : c <= 2 ? 'Peu nuageux' : c === 3 ? 'Couvert'
  : c === 45 || c === 48 ? 'Brouillard' : c >= 51 && c <= 57 ? 'Bruine'
    : c >= 61 && c <= 67 || c >= 80 && c <= 82 ? 'Pluie'
      : c >= 71 && c <= 77 || c === 85 || c === 86 ? 'Neige' : c >= 95 ? 'Orage' : 'Variable';

export function cielMeteo(code, jour) {
  if (!jour) return 'nuit';
  if (code >= 95) return 'orage';
  if (code === 45 || code === 48) return 'brouillard';
  if (code >= 51 && code <= 67 || code >= 80 && code <= 82) return 'pluie';
  if (code >= 71 && code <= 77 || code === 85 || code === 86) return 'neige';
  return code >= 2 ? 'nuageux' : 'jour';
}
