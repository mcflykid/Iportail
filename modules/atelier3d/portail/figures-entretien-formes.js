// Dessins originaux des étapes du guide d’entretien (repère 160 × 100). Données pures, sans navigateur : le rendu est
// dans figures-entretien.js. Aucune image ni aucun logo de marque : des traits simples dessinés pour Iportail.
// Classes : « f » contour courant, « a » trait d’accent (zone ou geste à surveiller), « p » aplat léger.
const sol = { e: 'path', c: 'f', d: 'M20 88h120' };

export const FIGURES = {
  'vis-z': ['Schéma : vis verticale de l’axe Z entre deux supports', [
    { e: 'rect', c: 'p f', x: 52, y: 12, width: 56, height: 10, rx: 3 },
    { e: 'rect', c: 'p f', x: 52, y: 78, width: 56, height: 10, rx: 3 },
    { e: 'path', c: 'f', d: 'M74 22v56M86 22v56' },
    { e: 'path', c: 'a', d: 'M74 30l12 5M74 40l12 5M74 50l12 5M74 60l12 5M74 70l12 5' },
    { e: 'path', c: 'a', d: 'M120 70V32M114 40l6-8 6 8' }]],
  'tiges-y': ['Schéma : deux tiges horizontales de l’axe Y et le plateau qui y glisse', [
    { e: 'path', c: 'f', d: 'M14 40h132M14 62h132' },
    { e: 'rect', c: 'p f', x: 62, y: 28, width: 36, height: 46, rx: 6 },
    { e: 'path', c: 'a', d: 'M22 51h28M30 45l-8 6 8 6M138 51h-28M130 45l8 6-8 6' }]],
  'tiges-x': ['Schéma : tige de l’axe X traversant le chariot de la tête, avec un chiffon', [
    { e: 'path', c: 'f', d: 'M12 36h136' },
    { e: 'rect', c: 'p f', x: 58, y: 24, width: 44, height: 40, rx: 6 },
    { e: 'path', c: 'f', d: 'M70 64l10 14 10-14' },
    { e: 'path', c: 'a', d: 'M20 50c8-8 16 8 24 0s16 8 24 0' }]],
  camera: ['Schéma : objectif de la caméra dans son boîtier', [
    { e: 'rect', c: 'p f', x: 40, y: 20, width: 80, height: 60, rx: 12 },
    { e: 'circle', c: 'f', cx: 80, cy: 50, r: 20 },
    { e: 'circle', c: 'a', cx: 80, cy: 50, r: 10 },
    { e: 'path', c: 'a', d: 'M138 24v12M132 30h12M24 70v10M19 75h10' }]],
  'coupe-filament': ['Schéma : filament passant devant la lame du coupe-filament', [
    { e: 'rect', c: 'p f', x: 52, y: 22, width: 56, height: 56, rx: 8 },
    { e: 'path', c: 'f', d: 'M12 50h40M108 50h40M80 14v8' },
    { e: 'path', c: 'a', d: 'M72 30l16 20-16 20z' }]],
  'buse-nettoyage': ['Schéma : buse et chaussette silicone sous le bloc chauffant', [
    { e: 'rect', c: 'p f', x: 52, y: 12, width: 56, height: 30, rx: 5 },
    { e: 'path', c: 'f', d: 'M64 42h32l-8 22H72zM78 64v8h4v-8' },
    { e: 'path', c: 'a', d: 'M52 48c-6 10-6 20 0 28M108 48c6 10 6 20 0 28' }, sol]],
  'buse-remplacement': ['Schéma : buse dévissée du bloc chauffant, flèche de rotation', [
    { e: 'rect', c: 'p f', x: 52, y: 12, width: 56, height: 28, rx: 5 },
    { e: 'path', c: 'f', d: 'M64 58h32l-8 22H72z' },
    { e: 'path', c: 'f', d: 'M80 44v8', 'stroke-dasharray': '3 3' },
    { e: 'path', c: 'a', d: 'M126 58a24 12 0 1 0 0 18M126 76l-2-10 10 2' }]],
  ventilateurs: ['Schéma : ventilateur à quatre pales et poussière à retirer', [
    { e: 'circle', c: 'p f', cx: 80, cy: 50, r: 34 },
    { e: 'circle', c: 'f', cx: 80, cy: 50, r: 6 },
    { e: 'path', c: 'f', d: 'M80 44c-14-2-18-14-8-22 6 8 8 14 8 22zM86 50c2-14 14-18 22-8-8 6-14 8-22 8zM80 56c14 2 18 14 8 22-6-8-8-14-8-22zM74 50c-2 14-14 18-22 8 8-6 14-8 22-8z' },
    { e: 'path', c: 'a', d: 'M130 26h.1M138 38h.1M128 46h.1M136 56h.1' }]],
  'plaque-nettoyage': ['Schéma : plaque d’impression essuyée avec un chiffon', [
    { e: 'path', c: 'p f', d: 'M24 70l22-26h90l-22 26z' },
    { e: 'path', c: 'f', d: 'M24 70v8h90v-8' },
    { e: 'rect', c: 'a', x: 60, y: 46, width: 34, height: 16, rx: 4 },
    { e: 'path', c: 'a', d: 'M108 40l14-6M114 32l8 2-2 8' }]],
  'plaque-controle': ['Schéma : plaque d’impression examinée avec une loupe', [
    { e: 'path', c: 'p f', d: 'M20 72l22-26h90l-22 26z' },
    { e: 'path', c: 'f', d: 'M20 72v8h90v-8M60 58l10-4M72 62l8-3' },
    { e: 'circle', c: 'a', cx: 96, cy: 36, r: 16 },
    { e: 'path', c: 'a', d: 'M107 48l16 18' }]],
};
