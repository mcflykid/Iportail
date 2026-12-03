// Noms produits par Iportail et formes reconnaissables après renommage.
export const NOM_ETAT_PRIVE = /^(?:(?:auth|sessions|coffre|sans-mot-de-passe|fichiers-partages|fichiers-reglages|modules-catalogue)(?:[._-].*)?\.json.*|(?:coffre|appareils-confiance)\.cle.*|(?:disposition|reglages)\.json.*)$/i;
const CLE_PRIVEE = /^-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----\r?$/m;
const JETON_JSON = /"(?:gh[p]_[A-Za-z0-9]{36}|github_pa[t]_[A-Za-z0-9_]{50,})"/;
const objet = valeur => valeur !== null && typeof valeur === 'object' && !Array.isArray(valeur);

export function contientEtatPrive(texte) {
  if (CLE_PRIVEE.test(texte) || JETON_JSON.test(texte)) return true;
  if (!texte.trimStart().startsWith('{')) return false;
  let valeur;
  try { valeur = JSON.parse(texte); } catch { return false; }
  if (!objet(valeur)) return false;
  if (typeof valeur.sel === 'string' && typeof valeur.hash === 'string') return true;
  if (valeur.v === 1 && [valeur.iv, valeur.tag, valeur.data].every(champ => typeof champ === 'string')) return true;
  return Object.entries(valeur).some(([cle, session]) => /^[a-f0-9]{64}$/.test(cle) &&
    objet(session) && typeof session.csrf === 'string' && Number.isFinite(session.expire));
}
