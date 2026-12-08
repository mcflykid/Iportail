// Projection stricte des notes de version du micrologiciel : seuls des codes fixes, des versions, une date et des
// lignes de texte brut bornées traversent le portail. Toute autre forme fait refuser la réponse du lecteur.
const ETATS_VIDES = new Set(['imprimante_indisponible', 'cloud_indisponible']);
const ROLES = new Set(['disponible', 'actuelle']);
const SOURCES = new Set(['cloud', 'wiki']);
const VERSION = /^\d{1,4}(?:\.\d{1,4}){1,4}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LIGNES = 60;
const MAX_LIGNE = 400;

function refuser() {
  throw new Error('Notes de micrologiciel invalides');
}
function objet(valeur) {
  return valeur !== null && typeof valeur === 'object' && !Array.isArray(valeur) ? valeur : refuser();
}
function version(valeur) {
  return valeur === null ? null : typeof valeur === 'string' && VERSION.test(valeur) ? valeur : refuser();
}
function ligne(valeur) {
  // Texte brut uniquement : les caractères de contrôle sont retirés, la longueur est bornée.
  if (typeof valeur !== 'string') refuser();
  const texte = valeur.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').trim();
  return texte.length > MAX_LIGNE ? refuser() : texte;
}

function projeterNote(note) {
  const { role, version: numero, source, publie, lignes } = objet(note);
  if (!ROLES.has(role) || !SOURCES.has(source) || !Array.isArray(lignes) || !lignes.length || lignes.length > MAX_LIGNES ||
      !(publie === null || (typeof publie === 'string' && DATE.test(publie)))) refuser();
  const texte = lignes.map(ligne).filter(Boolean);
  if (!texte.length) refuser();
  return { role, version: version(numero ?? refuser()), source, publie, lignes: texte };
}

export function projeterMicrologiciel(donnees) {
  const { etat, version_actuelle: actuelle, version_disponible: disponible, obligatoire, notes, wiki_indisponible: wiki } =
    objet(donnees);
  if (ETATS_VIDES.has(etat)) return { etat };
  if (etat !== 'disponible' || typeof obligatoire !== 'boolean' || typeof wiki !== 'boolean' ||
      !Array.isArray(notes) || notes.length > ROLES.size) refuser();
  const projetees = notes.map(projeterNote);
  if (new Set(projetees.map(n => n.role)).size !== projetees.length) refuser();
  return { etat, version_actuelle: version(actuelle), version_disponible: version(disponible), obligatoire,
    notes: projetees, wiki_indisponible: wiki };
}
