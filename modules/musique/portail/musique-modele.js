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

const REPETITIONS = Object.freeze(['non', 'tout', 'un']);

// Le décalage d’une page compte toutes ses lignes, mais un identifiant ne doit être affiché et joué qu’une fois.
export function titresInedits(liste, connus) {
  return liste.filter(t => {
    if (connus.has(t.id)) return false;
    connus.add(t.id);
    return true;
  });
}

// File de lecture : les titres de l’album ou de la liste choisie. Précédent revient au début du titre s’il est joué depuis
// plus de 3 secondes, ou s’il est le premier de la file (rien avant lui), comme sur les lecteurs habituels ; sinon il passe
// au titre d’avant. L’aléatoire et la répétition restent choisis d’une file à l’autre.
export function creerFile({ hasard = Math.random } = {}) {
  let base = [], titres = [], index = -1, aleatoire = false, repeter = 'non';
  const connus = new Set();
  const melanger = (liste) => {
    const r = liste.slice();
    for (let i = r.length - 1; i > 0; i--) {
      const j = Math.floor(hasard() * (i + 1));
      [r[i], r[j]] = [r[j], r[i]];
    }
    return r;
  };
  // `choisi` reste le titre en cours : en tête d’un mélange, ou à sa place dans l’ordre d’origine.
  function ordonner(choisi) {
    if (aleatoire) titres = choisi ? [choisi, ...melanger(base.filter((t) => t !== choisi))] : melanger(base);
    else titres = base.slice();
    index = titres.length ? Math.max(0, titres.indexOf(choisi)) : -1;
  }
  const courant = () => titres[index] ?? null;
  const suivant = () => {
    if (index + 1 < titres.length) index++;
    else if (repeter !== 'non' && titres.length) index = 0;
    else return null;
    return titres[index];
  };
  const repetition = (mode) => {
    if (REPETITIONS.includes(mode)) repeter = mode;
    return repeter;
  };
  return {
    remplir(liste, depart) {
      connus.clear();
      base = titresInedits(liste, connus);
      ordonner(base.find((t) => t.id === depart));
      return courant();
    },
    // Suite d’une liste paginée : ajoutée après ce qui est déjà en file.
    ajouter(liste) {
      const neufs = titresInedits(liste, connus);
      base.push(...neufs);
      titres.push(...(aleatoire ? melanger(neufs) : neufs));
    },
    courant,
    suivant,
    // Fin naturelle d’un titre : « répéter un titre » le rejoue.
    fin: () => (repeter === 'un' ? courant() : suivant()),
    precedent(position = 0) {
      if (position > 3 || index <= 0) return { titre: courant(), recommencer: true };
      index--; return { titre: titres[index], recommencer: false };
    },
    aleatoire(oui) { aleatoire = Boolean(oui); if (base.length) ordonner(courant()); },
    estAleatoire: () => aleatoire,
    repetition,
    repeterSuivant: () => repetition(REPETITIONS[(REPETITIONS.indexOf(repeter) + 1) % REPETITIONS.length]),
    restants: () => titres.length - 1 - index,
    aSuivant: () => index + 1 < titres.length || (repeter !== 'non' && titres.length > 0),
    aPrecedent: () => index > 0,
  };
}

// Numéro affiché : « 1 », ou « 2-3 » quand l’album a plusieurs disques.
export function numero(titre, plusieursDisques) {
  if (!Number.isInteger(titre.numero)) return '';
  return plusieursDisques && Number.isInteger(titre.disque) ? `${titre.disque}-${titre.numero}` : String(titre.numero);
}
