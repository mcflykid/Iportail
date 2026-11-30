// Génère les fonds d'écran livrés d'iPortail (créations originales, dessinées par ce script : aucune photo, aucune image tierce).
// Usage : PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs node outils/fonds/generer-fonds.mjs
// Sorties : assets/fond/<id>.webp (2048 × 1280), assets/fond/miniatures/<id>.webp (360 × 225).
// Les miniatures de « classique » et « horizon » (fonds historiques) ne viennent pas de ce script : elles ont été réduites une fois
// depuis assets/fond/fond.webp et accueil.jpg. Dépend de `cwebp` (libwebp). Le résultat est déterministe : un générateur pseudo-aléatoire à graine fixe remplace Math.random.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.PLAYWRIGHT_MODULE) throw new Error('Indiquer PLAYWRIGHT_MODULE.');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const L = 2048, H = 1280;
const racine = fileURLToPath(new URL('../../', import.meta.url));

function hasard(graine) {
  let s = graine >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const f = (n) => Math.round(n * 10) / 10;
const enveloppe = (defs, corps, grain = .05) => `<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${H}" viewBox="0 0 ${L} ${H}">
<defs>${defs}
<filter id="flou-xl" filterUnits="userSpaceOnUse" x="-1200" y="-1200" width="4448" height="3680"><feGaussianBlur stdDeviation="150"/></filter>
<filter id="flou-l" filterUnits="userSpaceOnUse" x="-1200" y="-1200" width="4448" height="3680"><feGaussianBlur stdDeviation="70"/></filter>
<filter id="flou-m" filterUnits="userSpaceOnUse" x="-1200" y="-1200" width="4448" height="3680"><feGaussianBlur stdDeviation="22"/></filter>
<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 1.6 -.3"/></filter></defs>
${corps}
<rect width="${L}" height="${H}" filter="url(#grain)" opacity="${grain}" style="mix-blend-mode:overlay"/></svg>`;
const degrade = (id, arrets, x2 = 0, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${arrets.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;
// Tache lumineuse : dégradé radial à bord très doux (évite les filtres de flou, rognés ou plafonnés selon le moteur).
let compteurTaches = 0;
const tache = (cx, cy, rx, ry, c, o) => {
  const id = 't' + compteurTaches++;
  const arrets = [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, 1].map((t) => `<stop offset="${t}" stop-color="${c}" stop-opacity="${Math.round(o * (1 + Math.cos(Math.PI * t)) / 2 * 1000) / 1000}"/>`).join('');
  return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${rx * 1.5}" gradientTransform="translate(${cx} ${cy}) scale(1 ${f(ry / rx)}) translate(${-cx} ${-cy})">${arrets}</radialGradient><rect x="${cx - rx * 1.6}" y="${cy - ry * 1.6}" width="${rx * 3.2}" height="${ry * 3.2}" fill="url(#${id})"/>`;
};

// Courbe lisse à partir d'une somme de sinusoïdes (relief doux).
function relief(y0, ondes, pas = 16) {
  const pts = [];
  for (let x = -pas; x <= L + pas; x += pas) pts.push([x, y0 + ondes.reduce((s, [a, p, ph]) => s + a * Math.sin(x / p + ph), 0)]);
  return pts;
}
const remplir = (pts, bas = H + 10) => `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}L${L + 20} ${bas}L-20 ${bas}Z`;
// Crête déchiquetée par déplacement du point milieu.
function crete(rng, y0, amp, rugosite, n = 9) {
  let pts = [[-20, y0 + (rng() - .5) * amp], [L + 20, y0 + (rng() - .5) * amp]];
  let a = amp;
  for (let i = 0; i < n; i++) {
    const suite = [];
    for (let k = 0; k < pts.length - 1; k++) {
      const [x1, y1] = pts[k], [x2, y2] = pts[k + 1];
      suite.push(pts[k], [(x1 + x2) / 2, (y1 + y2) / 2 + (rng() - .5) * a]);
    }
    suite.push(pts.at(-1));
    pts = suite; a *= rugosite;
  }
  return pts;
}
const etoiles = (rng, n, yMax, rMax = 2.2, couleur = '#fff') => Array.from({ length: n }, () => {
  const r = .5 + rng() ** 3 * rMax;
  return `<circle cx="${f(rng() * L)}" cy="${f(rng() * yMax)}" r="${f(r)}" fill="${couleur}" opacity="${f(.25 + rng() * .65)}"/>`;
}).join('');

const FONDS = {
  aube: () => enveloppe(degrade('c', [[0, '#ffd8c0'], [.45, '#f7a8b8'], [.8, '#b9a2e0'], [1, '#86aef0']], .35, 1),
    `<rect width="${L}" height="${H}" fill="url(#c)"/>${tache(520, 360, 620, 380, '#fff3e0', .85)}${tache(1560, 940, 700, 380, '#ffb48a', .6)}${tache(1750, 280, 520, 300, '#d9b8ff', .55)}${tache(300, 1050, 520, 260, '#8fd0ff', .45)}`),
  brume: () => enveloppe(degrade('c', [[0, '#eef2f6'], [1, '#cdd8e2']], .2, 1),
    `<rect width="${L}" height="${H}" fill="url(#c)"/>${tache(380, 300, 700, 300, '#ffffff', .9)}${tache(1500, 620, 800, 280, '#b4c4d6', .55)}${tache(900, 1130, 900, 240, '#ffffff', .7)}${tache(1850, 150, 420, 240, '#c9d6e4', .6)}`, .04),
  dunes: () => {
    const couches = [['#f6c78f', 560, [[46, 360, 0], [22, 170, 1.4]]], ['#eaa468', 700, [[60, 430, 2], [26, 190, .6]]], ['#d4824c', 850, [[70, 520, 4], [24, 150, 2.2]]], ['#a95a35', 1010, [[84, 600, 1], [30, 210, 3.3]]], ['#6f3a26', 1170, [[70, 700, 5], [26, 190, 1.1]]]];
    const dunes = couches.map(([c, y, o], i) => `<path d="${remplir(relief(y, o))}" fill="${c}"/><path d="${remplir(relief(y, o))}" fill="url(#o${i})"/>`).join('');
    return enveloppe(degrade('c', [[0, '#fbe6c4'], [.55, '#f6c18e'], [1, '#ee9b72']]) + couches.map((_, i) => degrade('o' + i, [[0, '#fff', .22], [.18, '#fff', 0], [1, '#3a1608', .28]])).join(''),
      `<rect width="${L}" height="${H}" fill="url(#c)"/><circle cx="1420" cy="420" r="150" fill="#fff6dc" opacity=".95" filter="url(#flou-m)"/>${tache(1420, 420, 520, 360, '#fff1c8', .55)}${dunes}`);
  },
  lagon: () => {
    const bandes = Array.from({ length: 7 }, (_, i) => `<path d="${remplir(relief(300 + i * 140, [[46 + i * 6, 300 + i * 40, i], [20, 120 + i * 20, i * 2]], 20))}" fill="${['#e8fffa', '#b6f2e8', '#7ee0d6', '#45c9c8', '#22a9b8', '#128aa6', '#0a6c8a'][i]}" opacity="${f(.55 + i * .05)}"/>`).join('');
    return enveloppe(degrade('c', [[0, '#d9fff6'], [.45, '#5fd6cf'], [1, '#0b5f7e']], .15, 1),
      `<rect width="${L}" height="${H}" fill="url(#c)"/>${bandes}${tache(500, 260, 560, 200, '#fff', .55, 'flou-l')}${tache(1650, 1000, 600, 260, '#063d5e', .55, 'flou-l')}`);
  },
  foret: () => {
    const rng = hasard(41);
    const rangs = [['#a9c7b5', 470, 56, 120, .0], ['#86ac98', 580, 70, 150, .1], ['#5f8a74', 700, 84, 190, .2], ['#3c6652', 830, 100, 230, .3], ['#234a3b', 970, 118, 280, .4], ['#12302a', 1120, 140, 340, .5]];
    const arbres = rangs.map(([c, y, l, h]) => {
      let d = `M-40 ${H + 10}L-40 ${y}`;
      for (let x = -40; x < L + 80; x += l * (.7 + rng() * .5)) {
        const ht = h * (.6 + rng() * .6), lg = l * (.8 + rng() * .5);
        d += `L${f(x)} ${f(y)}L${f(x + lg * .5)} ${f(y - ht)}L${f(x + lg)} ${f(y)}`;
      }
      return `<path d="${d}L${L + 80} ${y}L${L + 80} ${H + 10}Z" fill="${c}"/>`;
    });
    const brumes = rangs.slice(0, -1).map((r, i) => `<rect y="${r[1] - 40}" width="${L}" height="${rangs[i + 1][1] - r[1] + 120}" fill="url(#m)" opacity="${f(.55 - i * .08)}"/>`);
    const corps = arbres.map((a, i) => a + (brumes[i] ?? '')).join('');
    return enveloppe(degrade('c', [[0, '#e8f1e8'], [.6, '#bcd6c4'], [1, '#8bb09c']]) + degrade('m', [[0, '#eef6ee', 0], [.45, '#eef6ee', .9], [1, '#eef6ee', 0]]),
      `<rect width="${L}" height="${H}" fill="url(#c)"/>${tache(1480, 300, 480, 260, '#fffbe8', .7, 'flou-l')}${corps}`);
  },
  montagnes: () => {
    const rng = hasard(9);
    const couleurs = ['#6c5a9c', '#4f4a8c', '#3a3c78', '#27295c', '#171a43'];
    const pics = couleurs.map((c, i) => `<path d="${remplir(crete(rng, 520 + i * 150, 330 - i * 40, .55))}" fill="${c}"/><rect y="${470 + i * 150}" width="${L}" height="260" fill="url(#h${i})"/>`).join('');
    return enveloppe(degrade('c', [[0, '#141c4b'], [.5, '#6a4c92'], [.8, '#f09a8a'], [1, '#ffd2a0']]) + couleurs.map((_, i) => degrade('h' + i, [[0, '#f6a4a0', 0], [.5, '#f6a4a0', .28 - i * .04], [1, '#f6a4a0', 0]])).join(''),
      `<rect width="${L}" height="${H}" fill="url(#c)"/>${etoiles(rng, 120, 420, 1.8)}${tache(1100, 640, 640, 220, '#ffd9a8', .8, 'flou-l')}${pics}`);
  },
  nebuleuse: () => {
    const rng = hasard(23);
    return enveloppe(degrade('c', [[0, '#0b0818'], [1, '#150d2c']], .5, 1),
      `<rect width="${L}" height="${H}" fill="url(#c)"/>${tache(460, 380, 640, 360, '#d0369c', .5)}${tache(1100, 760, 720, 380, '#5a3bd8', .55)}${tache(1700, 420, 560, 320, '#1f8fe6', .42)}${tache(1500, 1100, 500, 240, '#e0476f', .3)}${etoiles(rng, 260, H, 2.4)}`, .06);
  },
  ardoise: () => enveloppe(degrade('c', [[0, '#2c333c'], [1, '#161a20']], .3, 1),
    `<rect width="${L}" height="${H}" fill="url(#c)"/>${tache(380, 220, 640, 300, '#5b6877', .45)}${tache(1750, 1100, 700, 300, '#0a0c10', .6)}`, .07),
};

const tmp = mkdtempSync(join(tmpdir(), 'iportail-fonds-'));
const navigateur = await chromium.launch();
const page = await navigateur.newPage({ viewport: { width: L, height: H } });
for (const [id, dessiner] of Object.entries(FONDS)) {
  await page.setContent(`<body style="margin:0">${dessiner()}</body>`);
  const png = join(tmp, id + '.png');
  await page.screenshot({ path: png, clip: { x: 0, y: 0, width: L, height: H } });
  execFileSync('cwebp', ['-quiet', '-q', '78', '-m', '6', '-sharp_yuv', png, '-o', join(racine, 'assets/fond', id + '.webp')]);
  execFileSync('cwebp', ['-quiet', '-q', '70', '-m', '6', '-resize', '360', '225', png, '-o', join(racine, 'assets/fond/miniatures', id + '.webp')]);
  console.log(id);
}
await navigateur.close();
rmSync(tmp, { recursive: true });
