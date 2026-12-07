// Logique pure de l’app Musique (testable sans navigateur) : durées, recherche, file de lecture.

// 0:07, 3:45, 1:02:03 ; une durée inconnue s’affiche « –:–– ».
export function duree(secondes) {
  if (!Number.isFinite(secondes) || secondes < 0) return '–:––';
  const s = Math.floor(secondes);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

// Lecture vocale du curseur : « 1 minute 5 secondes sur 3 minutes 45 secondes ».
export function dureeParlee(secondes) {
  if (!Number.isFinite(secondes) || secondes < 0) return 'durée inconnue';
  const s = Math.floor(secondes), m = Math.floor(s / 60), r = s % 60;
  const morceaux = [m && `${m} minute${m > 1 ? 's' : ''}`, (r || !m) && `${r} seconde${r > 1 ? 's' : ''}`].filter(Boolean);
  return morceaux.join(' ');
}

const plier = (texte) => texte.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');

// Filtre sans accents ni casse : « echo » trouve « Écho ».
export function filtrerArtistes(artistes, recherche) {
  const cle = plier(recherche.trim());
  return cle ? artistes.filter((a) => plier(a.nom).includes(cle)) : artistes;
}

export const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

// File de lecture : les titres de l’album choisi, dans l’ordre. Précédent revient au début du titre
// s’il est joué depuis plus de 3 secondes, ou s’il est le premier de la file (rien avant lui), comme sur les
// lecteurs habituels ; sinon il passe au titre d’avant.
export function creerFile() {
  let titres = [], index = -1;
  return {
    remplir(liste, depart) { titres = liste.slice(); index = Math.max(0, titres.findIndex((t) => t.id === depart)); return titres[index] ?? null; },
    courant: () => titres[index] ?? null,
    suivant() { if (index + 1 >= titres.length) return null; index++; return titres[index]; },
    precedent(position = 0) {
      if (position > 3 || index <= 0) return { titre: titres[index] ?? null, recommencer: true };
      index--; return { titre: titres[index], recommencer: false };
    },
    aSuivant: () => index + 1 < titres.length,
    aPrecedent: () => index > 0,
  };
}

// Numéro affiché : « 1 », ou « 2-3 » quand l’album a plusieurs disques.
export function numero(titre, plusieursDisques) {
  if (!Number.isInteger(titre.numero)) return '';
  return plusieursDisques && Number.isInteger(titre.disque) ? `${titre.disque}-${titre.numero}` : String(titre.numero);
}
