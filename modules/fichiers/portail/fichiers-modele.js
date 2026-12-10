// Les préférences et l’historique manipulent uniquement des chemins relatifs.
const ordreNom = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

export function typeFichier(e) {
  if (e.type === 'dossier') return 'Dossier';
  const point = e.nom.lastIndexOf('.');
  return point > 0 && point < e.nom.length - 1 ? e.nom.slice(point + 1).toUpperCase() : 'Fichier';
}

export function trierFichiers(elements, cle, sens) {
  return elements.toSorted((a, b) => {
    const nom = ordreNom.compare(a.nom, b.nom);
    if (cle === 'nom') return sens * nom;
    if (cle === 'type') return sens * ordreNom.compare(typeFichier(a), typeFichier(b)) || nom;
    const champ = cle === 'date' ? 'modifie' : cle === 'visite' ? 'visite' : 'taille';
    const x = a[champ], y = b[champ];
    if (x == null || y == null) return Number(x == null) - Number(y == null) || nom;
    return sens * (x - y) || nom;
  });
}

export function creerHistorique() {
  const visites = [];
  let indice = -1;
  const cible = (sens) => visites[indice + sens];
  return {
    cible,
    avancer(sens) { if (cible(sens) !== undefined) indice += sens; },
    ajouter(destination) {
      if (destination === visites[indice]) return;
      visites.splice(indice + 1, visites.length, destination);
      if (visites.length > 64) visites.shift();
      indice = visites.length - 1;
    },
  };
}

export function nomDossierDisponible(elements, depart = 1) {
  const base = 'dossier sans titre';
  const noms = new Set(elements.map((e) => e.nom.toLocaleLowerCase('fr')));
  for (let i = depart; ; i++) {
    const nom = i === 1 ? base : base + ' ' + i;
    if (!noms.has(nom)) return nom;
  }
}

const octets = (n) => {
  if (!Number.isFinite(n)) return '';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To']; let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i ? v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 }) : v) + ' ' + u[i];
};
const EXT_IMAGE = /\.(png|jpe?g|gif|webp)$/i, EXT_TEXTE = /\.(txt|md|log|json)$/i;
// Modifiable dans l'éditeur : mêmes types et même limite (512 Kio) que le serveur.
const EXT_MODIFIABLES = /\.(txt|md|log|json|ya?ml|conf|ini|csv|xml|toml)$/i;
const modifiable = (e) => e.type === 'fichier' && EXT_MODIFIABLES.test(e.nom) && e.taille <= 512 * 1024;
const joindre = (dossier, nom) => (dossier ? dossier + '/' : '') + nom;
const parentDe = (chemin) => chemin.split('/').slice(0, -1).join('/');

export { octets, EXT_IMAGE, EXT_TEXTE, modifiable, joindre, parentDe };
