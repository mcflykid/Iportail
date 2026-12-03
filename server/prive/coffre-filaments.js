export const CLE_FICHES_FILAMENT = 'ATELIER3D_FICHES_FILAMENT';
const LIMITE = 32 * 1024;
export const LIMITE_FICHES_ENCODEES = Math.ceil(LIMITE / 3) * 4;
const ID = /^[a-f0-9]{32}$/;
const EMPREINTE = /^[a-f0-9]{64}$/;
const SKU = /^[A-Z0-9][A-Z0-9-]{0,39}$/;
const CHAMPS = ['id', 'nom', 'matiere', 'sku', 'temperature', 'heures', 'empreintePhoto'];

const texte = (v, max) => typeof v === 'string' && v === v.trim() && [...v].length <= max &&
  /^[ \p{L}\p{M}\p{N}\p{P}\p{S}]+$/u.test(v);
const entier = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

export function fichesFilamentValides(valeur) {
  try {
    const octets = Buffer.from(valeur, 'base64');
    if (octets.length > LIMITE || octets.toString('base64') !== valeur) return false;
    const document = JSON.parse(octets);
    if (document?.v !== 1 || Object.keys(document).length !== 2 ||
        !Array.isArray(document.fiches) || document.fiches.length > 24) return false;
    const ids = new Set();
    for (const f of document.fiches) {
      if (!f || Object.keys(f).length !== CHAMPS.length || !CHAMPS.every(cle => Object.hasOwn(f, cle)) ||
        typeof f.id !== 'string' || !ID.test(f.id) || ids.has(f.id) ||
        !texte(f.nom, 64) || !texte(f.matiere, 32) ||
        (f.sku !== null && (typeof f.sku !== 'string' || !SKU.test(f.sku))) ||
        (f.empreintePhoto !== null && (typeof f.empreintePhoto !== 'string' || !EMPREINTE.test(f.empreintePhoto))) ||
        !(f.temperature === null && f.heures === null || entier(f.temperature, 30, 95) && entier(f.heures, 1, 48))) return false;
      ids.add(f.id);
    }
    return true;
  } catch { return false; }
}
