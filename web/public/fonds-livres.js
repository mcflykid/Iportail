// Fonds d'écran livrés avec iPortail : une seule source pour la galerie des Réglages, l'aperçu de l'éditeur et les tests.
// Les images sont des créations originales (voir outils/fonds/generer-fonds.mjs) ; les deux fonds historiques sont conservés
// parce que des dispositions enregistrées les citent (leurs miniatures ont été réduites une fois depuis les fichiers existants). Aucun appel externe : tout est servi depuis /assets/.

// ton : « clair » ou « sombre » (aide à choisir un fond pour les widgets) ; x, y : centre d'intérêt du recadrage (en %).
export const FONDS_LIVRES = [
  { id: 'classique', nom: 'Classique', chemin: '/assets/fond/fond.webp', repli: '/assets/fond/fond.jpg', ton: 'sombre', x: 50, y: 50 },
  { id: 'horizon', nom: 'Horizon', chemin: '/assets/fond/accueil.jpg', repli: '/assets/fond/accueil.jpg', ton: 'sombre', x: 50, y: 50 },
  { id: 'aube', nom: 'Aube', chemin: '/assets/fond/aube.webp', ton: 'clair', x: 35, y: 40 },
  { id: 'brume', nom: 'Brume', chemin: '/assets/fond/brume.webp', ton: 'clair', x: 50, y: 50 },
  { id: 'dunes', nom: 'Dunes', chemin: '/assets/fond/dunes.webp', ton: 'clair', x: 62, y: 55 },
  { id: 'lagon', nom: 'Lagon', chemin: '/assets/fond/lagon.webp', ton: 'clair', x: 40, y: 50 },
  { id: 'foret', nom: 'Forêt', chemin: '/assets/fond/foret.webp', ton: 'clair', x: 55, y: 60 },
  { id: 'montagnes', nom: 'Montagnes', chemin: '/assets/fond/montagnes.webp', ton: 'sombre', x: 55, y: 50 },
  { id: 'nebuleuse', nom: 'Nébuleuse', chemin: '/assets/fond/nebuleuse.webp', ton: 'sombre', x: 50, y: 50 },
  { id: 'ardoise', nom: 'Ardoise', chemin: '/assets/fond/ardoise.webp', ton: 'sombre', x: 50, y: 50 },
].map((fond) => ({ ...fond, repli: fond.repli ?? fond.chemin, miniature: `/assets/fond/miniatures/${fond.id}.webp` }));

// Fond unique des pages privées : jamais proposé dans la galerie, jamais remplacé par un réglage, un thème ou un profil.
// Le visuel violet d’origine est conservé, avec sa propre variante sombre.
const PRIVE_URL = '/assets/fond/prive.jpg?v=12b5f81f';
export const FOND_PRIVE = Object.freeze({ mode: 'image', chemin: PRIVE_URL, repli: PRIVE_URL, x: 50, y: 50, flou: 0 });

// Anciens fichiers du fond privé : un fond public d'ancienne disposition peut les citer ; ils restent affichés tels quels
// mais ne sont jamais proposés comme « Fond actuel » dans la galerie publique.
export const estFondPrive = (chemin) => /^\/assets\/fond\/prive\.(?:jpg|svg)$/.test(chemin ?? '');

export const fondLivre = (chemin) => FONDS_LIVRES.find((fond) => fond.chemin === chemin || fond.repli === chemin) ?? null;
