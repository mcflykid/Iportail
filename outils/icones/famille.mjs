// Famille d’icônes d’apps d’Iportail : définitions des pictogrammes, palette et construction des SVG.
// Origine : dessins originaux écrits pour Iportail (aucun fichier Apple, aucune capture, aucun logo tiers).
// Les PNG de assets/icons-v2/{systeme,apps,divers} sont produits par outils/icones/generer.mjs à partir de ce fichier.

export const TAILLE = 1024;

// Règles communes à toute la série (voir docs/icones-da.md).
export const REGLES = Object.freeze({
  grille: 100,            // les pictogrammes sont dessinés dans un carré de 100 unités
  tailleGlyphe: 0.58,     // part du carré de 1024 occupée par la grille de dessin (zone de sécurité)
  trait: 8,               // épaisseur de trait en unités de grille (≈ 4,7 % du carré), bouts et jointures arrondis
  remplissage: 0.26,      // opacité du remplissage translucide des surfaces
  contrasteClair: 3.2,    // rapport minimal pictogramme / fond, variante claire (WCAG 1.4.11 : 3:1)
  contrasteSombre: 7,     // rapport minimal pictogramme / fond, variante sombre
  contrasteAccentSombre: 5,
});

// Palette par rôle. `clair` : dégradé du haut vers le bas du fond ; `sombre` : fond, pictogramme, accent.
export const PALETTE = Object.freeze({
  systeme:   { clair: ['#7c89a2', '#46526a'], sombre: { fond: ['#2a3140', '#141922'], trait: '#c3cde4', accent: '#8fb0ff' } },
  gestion:   { clair: ['#388cea', '#1767d1'], sombre: { fond: ['#1e2c42', '#0f1623'], trait: '#b7d6ff', accent: '#5ab0ff' } },
  maison:    { clair: ['#d97020', '#b04708'], sombre: { fond: ['#3a2618', '#1c120b'], trait: '#ffd9b3', accent: '#ffa24d' } },
  contenu:   { clair: ['#8667ea', '#5a3cc2'], sombre: { fond: ['#2b2442', '#15122a'], trait: '#d8ccff', accent: '#ab93ff' } },
  equipement: { clair: ['#1f9a97', '#0f6666'], sombre: { fond: ['#173233', '#0b1819'], trait: '#b4ecea', accent: '#4fd6d1' } },
  domotique: { clair: ['#2793c9', '#0f6290'], sombre: { fond: ['#18303f', '#0b1822'], trait: '#b8e4ff', accent: '#58c2ff' } },
  // Rôles ajoutés pour les huit apps natives redessinées : un ton par usage pour qu’aucune paire ne se confonde.
  console:   { clair: ['#3a62d6', '#203f9e'], sombre: { fond: ['#1c2748', '#0e1426'], trait: '#c4d2ff', accent: '#7f9dff' } },
  jeu:       { clair: ['#2e9a4c', '#17692f'], sombre: { fond: ['#173222', '#0b1a11'], trait: '#c0efcf', accent: '#52d27c' } },
  edition:   { clair: ['#e0405f', '#b0183c'], sombre: { fond: ['#3b1822', '#1c0c11'], trait: '#ffd0da', accent: '#ff7d98' } },
  ciel:      { clair: ['#2f8ee0', '#1366bd'], sombre: { fond: ['#162f4a', '#0a1726'], trait: '#c2e0ff', accent: '#ffc857' } },
  temps:     { clair: ['#5a5f70', '#2c2f3b'], sombre: { fond: ['#23252e', '#0f1015'], trait: '#d7dbe8', accent: '#ffa24d' } },
  fabrique:  { clair: ['#d4672a', '#a8400f'], sombre: { fond: ['#3a2216', '#1c0f08'], trait: '#ffdcc2', accent: '#ff9a55' } },
  // App Notifications : rouge d’alerte, distinct du rouge-rose d’Actualités (rôle édition).
  alerte:    { clair: ['#e5463d', '#b5221b'], sombre: { fond: ['#3d1917', '#1d0b0a'], trait: '#ffd4cf', accent: '#ff7b70' } },
});

// Roue crantée à 8 dents : contour calculé, donc régulier à toute taille.
function roue() {
  const points = [];
  for (let i = 0; i < 8; i++) {
    const centre = (i * 45 - 90) * Math.PI / 180;
    for (const [delta, rayon] of [[-17, 30], [-9, 41], [9, 41], [17, 30]]) {
      const a = centre + delta * Math.PI / 180;
      points.push([50 + rayon * Math.cos(a), 50 + rayon * Math.sin(a)]);
    }
  }
  return 'M' + points.map(([x, y]) => x.toFixed(2) + ' ' + y.toFixed(2)).join('L') + 'Z';
}

// `contour` : tracés au trait ; `surface` : formes à remplissage translucide ; `accent` : forme pleine (signature de la série).
export const ICONES = Object.freeze({
  reglages:     { dossier: 'systeme', role: 'systeme', contour: [roue()], surface: [roue()], accent: ['circle', 50, 50, 10] },
  bibliotheque: { dossier: 'systeme', role: 'systeme',
    contour: ['M17 21a4 4 0 0 1 4-4h14a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H21a4 4 0 0 1-4-4z',
      'M61 21a4 4 0 0 1 4-4h14a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H65a4 4 0 0 1-4-4z',
      'M17 65a4 4 0 0 1 4-4h14a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H21a4 4 0 0 1-4-4z'],
    surface: ['M17 21a4 4 0 0 1 4-4h14a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H21a4 4 0 0 1-4-4z',
      'M61 21a4 4 0 0 1 4-4h14a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H65a4 4 0 0 1-4-4z',
      'M17 65a4 4 0 0 1 4-4h14a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H21a4 4 0 0 1-4-4z'],
    accent: ['rect', 61, 61, 22, 22, 6] },
  fichiers:     { dossier: 'systeme', role: 'gestion',
    contour: ['M12 30a8 8 0 0 1 8-8h16l8 9h36a8 8 0 0 1 8 8v31a8 8 0 0 1-8 8H20a8 8 0 0 1-8-8z'],
    surface: ['M12 30a8 8 0 0 1 8-8h16l8 9h36a8 8 0 0 1 8 8v31a8 8 0 0 1-8 8H20a8 8 0 0 1-8-8z'],
    accent: ['rect', 26, 60, 24, 8, 4] },
  maison:       { dossier: 'systeme', role: 'maison',
    contour: ['M10 48 50 14l40 34', 'M20 40v40a6 6 0 0 0 6 6h48a6 6 0 0 0 6-6V40'],
    surface: ['M20 40 50 14l30 26v40a6 6 0 0 1-6 6H26a6 6 0 0 1-6-6z'],
    accent: ['rect', 40, 56, 20, 30, 6] },
  plex:         { dossier: 'apps', role: 'contenu',
    contour: ['M50 12a38 38 0 1 0 0 76 38 38 0 0 0 0-76z'],
    surface: ['M50 12a38 38 0 1 0 0 76 38 38 0 0 0 0-76z'],
    accent: ['path', 'M43 36.5v27a3 3 0 0 0 4.6 2.5l21-13.5a3 3 0 0 0 0-5L47.6 34a3 3 0 0 0-4.6 2.5z'] },
  kavita:       { dossier: 'apps', role: 'contenu',
    contour: ['M50 30C40 22 26 20 14 24v48c12-4 26-2 36 8 10-10 24-12 36-8V24C74 20 60 22 50 30z', 'M50 30v50'],
    surface: ['M50 30C40 22 26 20 14 24v48c12-4 26-2 36 8 10-10 24-12 36-8V24C74 20 60 22 50 30z'],
    accent: ['path', 'M64 12h12v28l-6-5-6 5z'] },
  seerr:        { dossier: 'apps', role: 'gestion',
    contour: ['M16 18h68a8 8 0 0 1 8 8v42a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8V26a8 8 0 0 1 8-8z', 'M36 88h28'],
    surface: ['M16 18h68a8 8 0 0 1 8 8v42a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8V26a8 8 0 0 1 8-8z'],
    accent: ['trait', 'M50 34v26M37 47h26'] },
  tv:           { dossier: 'divers', role: 'equipement',
    contour: ['M16 32h68a8 8 0 0 1 8 8v36a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8V40a8 8 0 0 1 8-8z', 'M36 14l14 18 14-18', 'M26 84v4M74 84v4'],
    surface: ['M16 32h68a8 8 0 0 1 8 8v36a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8V40a8 8 0 0 1 8-8z'],
    accent: ['circle', 50, 58, 9] },
  // --- Huit apps natives (Apple TV, Atelier 3D, PlayStation, Serveur, Xbox, Actualités, Météo, Horloge) ---
  // Silhouettes originales inspirées des repères d’usage (boîtier + télécommande, manette, sphère, portique…), sans logo de marque.
  appletv:      { dossier: 'apps', role: 'contenu',
    contour: ['M8 48a8 8 0 0 1 8-8h38a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8z',
      'M72 28a10 10 0 0 1 20 0v46a10 10 0 0 1-20 0z', 'M20 66h34'],
    surface: ['M8 48a8 8 0 0 1 8-8h38a8 8 0 0 1 8 8v22a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8z',
      'M72 28a10 10 0 0 1 20 0v46a10 10 0 0 1-20 0z'],
    accent: ['path', 'M26 47.5v10a2 2 0 0 0 3 1.7l8.5-5a2 2 0 0 0 0-3.4l-8.5-5a2 2 0 0 0-3 1.7z M75.5 40a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0 -13 0'] },
  atelier3d:    { dossier: 'apps', role: 'fabrique',
    contour: ['M16 12v72', 'M84 12v72', 'M16 24h68', 'M10 88h80', 'M34 62h32', 'M27 74h46'],
    surface: ['M27 56h46v28H27z'],
    accent: ['path', 'M38 24a4 4 0 0 1 4-4h16a4 4 0 0 1 4 4v10l-12 14-12-14z'] },
  playstation:  { dossier: 'apps', role: 'console',
    contour: ['M30 26h40c11 0 16 8 19 22l5 21c2 9-3 16-11 16-6 0-9-4-12-9-2-3-4-5-8-5H37c-4 0-6 2-8 5-3 5-6 9-12 9-8 0-13-7-11-16l5-21c3-14 8-22 19-22z',
      'M30 43v14M23 50h14'],
    surface: ['M30 26h40c11 0 16 8 19 22l5 21c2 9-3 16-11 16-6 0-9-4-12-9-2-3-4-5-8-5H37c-4 0-6 2-8 5-3 5-6 9-12 9-8 0-13-7-11-16l5-21c3-14 8-22 19-22z'],
    accent: ['path', 'M72 31.5l6 10.5h-12z M79.5 48a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0 M67 55h10v10H67z M56 47.5l3-3 4 4 4-4 3 3-4 4 4 4-3 3-4-4-4 4-3-3 4-4z'] },
  serveur:      { dossier: 'apps', role: 'systeme',
    contour: ['M20 14h60a6 6 0 0 1 6 6v18a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6V20a6 6 0 0 1 6-6z',
      'M20 56h60a6 6 0 0 1 6 6v10a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6V62a6 6 0 0 1 6-6z', 'M50 44v12', 'M30 90h40'],
    surface: ['M20 14h60a6 6 0 0 1 6 6v18a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6V20a6 6 0 0 1 6-6z',
      'M20 56h60a6 6 0 0 1 6 6v10a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6V62a6 6 0 0 1 6-6z'],
    accent: ['path', 'M24 29a5 5 0 1 0 10 0a5 5 0 1 0 -10 0 M24 67a5 5 0 1 0 10 0a5 5 0 1 0 -10 0'] },
  xbox:         { dossier: 'apps', role: 'jeu',
    contour: ['M50 10a40 40 0 1 0 0 80 40 40 0 0 0 0-80z'],
    surface: ['M50 10a40 40 0 1 0 0 80 40 40 0 0 0 0-80z'],
    accent: ['trait', 'M30 28C42 42 58 58 70 72M70 28C58 42 42 58 30 72'] },
  actualites:   { dossier: 'systeme', role: 'edition',
    contour: ['M14 14h54v64a8 8 0 0 0 8 8H22a8 8 0 0 1-8-8z', 'M68 38h18v40a8 8 0 0 1-8 8', 'M24 56h34M24 70h22'],
    surface: ['M14 14h54v64a8 8 0 0 0 8 8H22a8 8 0 0 1-8-8z'],
    accent: ['rect', 24, 24, 34, 18, 4] },
  meteo:        { dossier: 'apps', role: 'ciel',
    contour: ['M30 8v6', 'M8 30h6', 'M14 14l4 4', 'M46 14l-4 4',
      'M30 84a14 14 0 0 1-2-27.8 22 22 0 0 1 41 4A12 12 0 0 1 72 84z'],
    surface: ['M30 84a14 14 0 0 1-2-27.8 22 22 0 0 1 41 4A12 12 0 0 1 72 84z'],
    accent: ['circle', 30, 30, 10] },
  horloge:      { dossier: 'apps', role: 'temps',
    contour: ['M50 10a40 40 0 1 0 0 80 40 40 0 0 0 0-80z', 'M50 50 36 36', 'M50 50 68 40', 'M50 22h.1M78 50h.1M50 78h.1M22 50h.1'],
    surface: ['M50 10a40 40 0 1 0 0 80 40 40 0 0 0 0-80z'],
    accent: ['circle', 50, 50, 6.5] },
  airvpn:       { dossier: 'apps', role: 'gestion',
    contour: ['M50 8 85 23v23c0 20-14 35-35 46C29 81 15 66 15 46V23z'],
    surface: ['M50 8 85 23v23c0 20-14 35-35 46C29 81 15 66 15 46V23z'],
    accent: ['trait', 'M35 49l10 10 20-20'] },
  // Cloche et pastille de compte : dessin original (aucun pictogramme d’Apple).
  notifications: { dossier: 'apps', role: 'alerte',
    contour: ['M50 16c-13.3 0-23 10.4-23 24v15l-8 13h62l-8-13V40c0-13.6-9.7-24-23-24z', 'M42 78a8 8 0 0 0 16 0'],
    surface: ['M50 16c-13.3 0-23 10.4-23 24v15l-8 13h62l-8-13V40c0-13.6-9.7-24-23-24z'],
    accent: ['circle', 76, 20, 11] },
  // Double croche : dessin original, aucune marque.
  musique:      { dossier: 'apps', role: 'contenu',
    contour: ['M40 72V24l38-8v48', 'M56 64a11 11 0 1 0 22 0 11 11 0 1 0-22 0z'],
    surface: ['M40 24l38-8v10l-38 8z', 'M56 64a11 11 0 1 0 22 0 11 11 0 1 0-22 0z'],
    accent: ['circle', 29, 72, 11] },
  homeassistant: { dossier: 'apps', role: 'domotique',
    contour: ['M10 48 50 14l40 34', 'M20 40v40a6 6 0 0 0 6 6h48a6 6 0 0 0 6-6V40', 'M36 52a20 20 0 0 1 28 0'],
    surface: ['M20 40 50 14l30 26v40a6 6 0 0 1-6 6H26a6 6 0 0 1-6-6z'],
    accent: ['circle', 50, 68, 7] },
});

const num = (n) => String(Math.round(n * 100) / 100);
function formeAccent([type, ...v], accent) {
  if (type === 'circle') return `<circle cx="${v[0]}" cy="${v[1]}" r="${v[2]}"/>`;
  if (type === 'trait') return `<path d="${v[0]}" fill="none" stroke="${accent}" stroke-width="${REGLES.trait + 1}"/>`;
  if (type === 'rect') return `<rect x="${v[0]}" y="${v[1]}" width="${v[2]}" height="${v[3]}" rx="${v[4]}"/>`;
  return `<path d="${v[0]}"/>`;
}

// Couleurs effectives d’une variante : { fond: [haut, bas], trait, accent }.
export function couleurs(role, sombre) {
  const p = PALETTE[role];
  if (sombre) return p.sombre;
  return { fond: p.clair, trait: '#ffffff', accent: '#ffffff' };
}

// SVG carré, plein cadre et opaque : l’arrondi est appliqué par l’interface (.tuile).
export function construireSVG(id, sombre, taille = TAILLE) {
  const d = ICONES[id];
  if (!d) throw new Error('Icône inconnue : ' + id);
  const c = couleurs(d.role, sombre);
  const echelle = TAILLE * REGLES.tailleGlyphe / REGLES.grille;
  const decalage = (TAILLE - TAILLE * REGLES.tailleGlyphe) / 2;
  const reflet = sombre ? 0.07 : 0.2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${taille}" height="${taille}" viewBox="0 0 ${TAILLE} ${TAILLE}">` +
    `<defs><linearGradient id="f" x2="0" y2="1"><stop offset="0" stop-color="${c.fond[0]}"/><stop offset="1" stop-color="${c.fond[1]}"/></linearGradient>` +
    `<linearGradient id="r" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${reflet}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<filter id="o" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="${sombre ? 8 : 12}" stdDeviation="${sombre ? 9 : 12}" flood-color="#000" flood-opacity="${sombre ? 0.4 : 0.22}"/></filter></defs>` +
    `<rect width="${TAILLE}" height="${TAILLE}" fill="url(#f)"/><rect width="${TAILLE}" height="${TAILLE * 0.5}" fill="url(#r)"/>` +
    `<g transform="translate(${num(decalage)} ${num(decalage)}) scale(${num(echelle)})" filter="url(#o)" stroke-linecap="round" stroke-linejoin="round">` +
    `<g fill="${c.trait}" fill-opacity="${REGLES.remplissage}" stroke="none">${d.surface.map((p) => `<path d="${p}"/>`).join('')}</g>` +
    `<g fill="none" stroke="${c.trait}" stroke-width="${REGLES.trait}">${d.contour.map((p) => `<path d="${p}"/>`).join('')}</g>` +
    `<g fill="${c.accent}">${formeAccent(d.accent, c.accent)}</g></g></svg>`;
}

// Luminance relative et rapport de contraste WCAG.
export function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contraste(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
