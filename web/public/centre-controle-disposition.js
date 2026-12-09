// Disposition personnalisée du Centre de contrôle (maquette validée le 8 décembre 2026) : ordre et taille des tuiles,
// propres à chaque appareil comme sur iPadOS, gardés dans le stockage du navigateur. Rien n'est envoyé au serveur.
// Le stockage est une donnée non fiable : chaque lecture est bornée et revalidée contre le catalogue ci-dessous,
// et une valeur inconnue est ignorée sans jamais être affichée.

export const CLE_STOCKAGE = 'iportail-centre-controle';
const VERSION = 1;
const CARACTERES_MAX = 2048;

// Tuiles proposées, par catégorie de la feuille d'ajout. La première taille est celle d'une tuile ajoutée.
export const CATALOGUE = Object.freeze({
  reseau: { nom: 'Connexions', categorie: 'Réseau', tailles: ['2x2'] },
  lecture: { nom: 'Lecture en cours', categorie: 'Médias', tailles: ['2x2', '2x1'] },
  telecommande: { nom: 'Apple TV', categorie: 'Médias', tailles: ['1x1', '2x1'] },
  maison: { nom: 'Maison', categorie: 'Maison', tailles: ['2x2'] },
  soiree: { nom: 'Soirée', categorie: 'Maison', tailles: ['1x1', '2x1'] },
  eteindre: { nom: 'Tout éteindre', categorie: 'Maison', tailles: ['1x1', '2x1'] },
  theme: { nom: 'Thème', categorie: 'Raccourcis', tailles: ['1x1', '2x1'] },
  verrou: { nom: 'Verrouiller', categorie: 'Raccourcis', tailles: ['1x1', '2x1'] },
  silence: { nom: 'Ne pas déranger', categorie: 'Raccourcis', tailles: ['2x1', '1x1'] },
  reglages: { nom: 'Réglages', categorie: 'Raccourcis', tailles: ['1x1', '2x1'] },
  imprimante: { nom: 'Imprimante 3D', categorie: 'Atelier', tailles: ['2x1', '4x1'] },
});
const TUILES_MAX = Object.keys(CATALOGUE).length;

export const tailleValide = (cle, taille) => Object.hasOwn(CATALOGUE, cle) && CATALOGUE[cle].tailles.includes(taille);
// Taille suivante dans l'ordre du catalogue (poignée du coin), ou la même s'il n'y en a qu'une.
export function tailleSuivante(cle, taille) {
  const tailles = CATALOGUE[cle]?.tailles ?? [taille];
  return tailles[(tailles.indexOf(taille) + 1) % tailles.length] ?? taille;
}
export const libelleTaille = (taille) => taille.replace('x', ' × ');

// Liste propre : seulement des clés du catalogue, chacune une fois, avec une taille permise.
export function nettoyerDisposition(liste) {
  if (!Array.isArray(liste)) return null;
  const vues = new Set(), propre = [];
  for (const t of liste.slice(0, TUILES_MAX * 2)) {
    if (!t || typeof t !== 'object' || typeof t.cle !== 'string' || typeof t.taille !== 'string') continue;
    if (!tailleValide(t.cle, t.taille) || vues.has(t.cle)) continue;
    vues.add(t.cle);
    propre.push({ cle: t.cle, taille: t.taille });
  }
  return propre.slice(0, TUILES_MAX);
}

// Texte du stockage → liste propre, ou null (rien d'enregistré, texte trop long, illisible ou d'une autre version).
export function lireDispositionCentre(texte) {
  if (typeof texte !== 'string' || !texte || texte.length > CARACTERES_MAX) return null;
  let valeur;
  try { valeur = JSON.parse(texte); } catch { return null; }
  if (!valeur || typeof valeur !== 'object' || valeur.version !== VERSION) return null;
  const propre = nettoyerDisposition(valeur.tuiles);
  // Une liste vide reste un choix (tout retiré) ; une liste dont rien n'est valide est ignorée.
  return propre && !propre.length && valeur.tuiles.length ? null : propre;
}
export const ecrireDispositionCentre = (liste) => JSON.stringify({ version: VERSION, tuiles: nettoyerDisposition(liste) ?? [] });

// Stockage du navigateur : absent, plein ou refusé (navigation privée), la disposition par défaut s'applique.
export function chargerDispositionCentre(stockage = globalThis.localStorage) {
  try { return lireDispositionCentre(stockage?.getItem(CLE_STOCKAGE) ?? null); } catch { return null; }
}
// null efface la personnalisation : le Centre reprend son ordre par défaut, équilibré selon les modules actifs.
export function enregistrerDispositionCentre(liste, stockage = globalThis.localStorage) {
  if (liste !== null && !Array.isArray(liste)) return false; // un appel fautif n'efface pas la disposition gardée
  try {
    if (liste === null) stockage?.removeItem(CLE_STOCKAGE);
    else stockage?.setItem(CLE_STOCKAGE, ecrireDispositionCentre(liste));
    return true;
  } catch { return false; }
}

// Ordre enregistré appliqué aux tuiles disponibles maintenant : une tuile dont le module est désactivé est masquée sans
// être oubliée, et une tuile retirée par l'utilisateur ne revient pas d'elle-même.
export function appliquerDispositionCentre(enregistree, disponibles) {
  const parCle = new Map(disponibles.map((t) => [t.cle, t]));
  return enregistree.filter((t) => parCle.has(t.cle)).map((t) => ({ ...parCle.get(t.cle), taille: t.taille }));
}
export const memeDisposition = (a, b) => a.length === b.length && a.every((t, i) => t.cle === b[i].cle && t.taille === b[i].taille);

// Déplacement d'une tuile de la position `de` à la position `vers` (bornée), sans modifier la liste reçue.
export function deplacerTuile(liste, de, vers) {
  const copie = [...liste];
  if (de < 0 || de >= copie.length) return copie;
  const [t] = copie.splice(de, 1);
  copie.splice(Math.max(0, Math.min(copie.length, vers)), 0, t);
  return copie;
}
