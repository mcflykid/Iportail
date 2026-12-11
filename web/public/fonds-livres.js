// Fonds d'écran livrés avec Iportail : une seule source pour la galerie des Réglages, l'aperçu de l'éditeur et les tests.
// Les images sont des créations originales (voir outils/fonds/generer-fonds.mjs), servies depuis /assets/.
export const FOND_ARDOISE = '/assets/fond/ardoise.webp';

// ton : « clair » ou « sombre » (aide au choix) ; x, y : centre du recadrage (en %) ; couleurRepli : teinte du bas de l’image.
export const FONDS_LIVRES = [
  { id: 'aube', nom: 'Aube', chemin: '/assets/fond/aube.webp', ton: 'clair', x: 35, y: 40, couleurRepli: '#86aef0' },
  { id: 'brume', nom: 'Brume', chemin: '/assets/fond/brume.webp', ton: 'clair', x: 50, y: 50, couleurRepli: '#cdd8e2' },
  { id: 'dunes', nom: 'Dunes', chemin: '/assets/fond/dunes.webp', ton: 'clair', x: 62, y: 55, couleurRepli: '#6f3a26' },
  { id: 'lagon', nom: 'Lagon', chemin: '/assets/fond/lagon.webp', ton: 'clair', x: 40, y: 50, couleurRepli: '#0b5f7e' },
  { id: 'foret', nom: 'Forêt', chemin: '/assets/fond/foret.webp', ton: 'clair', x: 55, y: 60, couleurRepli: '#12302a' },
  { id: 'montagnes', nom: 'Montagnes', chemin: '/assets/fond/montagnes.webp', ton: 'sombre', x: 55, y: 50, couleurRepli: '#171a43' },
  { id: 'nebuleuse', nom: 'Nébuleuse', chemin: '/assets/fond/nebuleuse.webp', ton: 'sombre', x: 50, y: 50, couleurRepli: '#150d2c' },
  { id: 'ardoise', nom: 'Ardoise', chemin: FOND_ARDOISE, ton: 'sombre', x: 50, y: 50 },
].map((fond) => ({ ...fond, repli: fond.repli ?? fond.chemin, miniature: `/assets/fond/miniatures/${fond.id}.webp` }));

// Fond unique des pages privées : jamais proposé dans la galerie, jamais remplacé par un réglage, un thème ou un profil.
// L’illustration synthétique livrée a sa propre variante sombre.
const PRIVE_URL = '/assets/fond/prive.jpg?v=6518a582';
export const FOND_PRIVE = Object.freeze({ mode: 'image', chemin: PRIVE_URL, repli: PRIVE_URL, x: 50, y: 50, flou: 0 });

// Anciens fichiers du fond privé : un fond public d'ancienne disposition peut les citer ; ils restent affichés tels quels
// mais ne sont jamais proposés comme « Fond actuel » dans la galerie publique.
export const estFondPrive = (chemin) => /^\/assets\/fond\/prive\.(?:jpg|svg)$/.test(chemin ?? '');

export const fondLivre = (chemin) => FONDS_LIVRES.find((fond) => fond.chemin === chemin || fond.repli === chemin) ?? null;
