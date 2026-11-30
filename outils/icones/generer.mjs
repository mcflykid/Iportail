// Génère les PNG de la famille d’icônes (1024 et 180 px, clair et sombre) avec Chromium sans interface.
// Usage : node outils/icones/generer.mjs [id …]   (sans argument : toute la famille)
//         node outils/icones/generer.mjs --svg    (écrit seulement les SVG dans un dossier temporaire, sans Chromium)
// Chromium : variable CHROMIUM, sinon le Chromium de Playwright trouvé dans ~/Library/Caches/ms-playwright ou ~/.cache/ms-playwright.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICONES, construireSVG } from './famille.mjs';

const racine = fileURLToPath(new URL('../../assets/icons-v2/', import.meta.url));

function trouverChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  for (const cache of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(cache)) continue;
    for (const dossier of readdirSync(cache).filter((n) => n.startsWith('chromium_headless_shell')).sort().reverse()) {
      const base = join(cache, dossier);
      for (const sous of readdirSync(base)) {
        const exe = join(base, sous, 'chrome-headless-shell');
        if (existsSync(exe)) return exe;
      }
    }
  }
  throw new Error('Chromium introuvable : définir la variable CHROMIUM.');
}

const args = process.argv.slice(2);
const seulementSVG = args.includes('--svg');
const ids = args.filter((a) => !a.startsWith('--'));
for (const id of ids) if (!ICONES[id]) throw new Error('Icône inconnue : ' + id);
const cibles = ids.length ? ids : Object.keys(ICONES);

const travail = mkdtempSync(join(tmpdir(), 'iportail-icones-'));
const chromium = seulementSVG ? null : trouverChromium();
for (const id of cibles) {
  for (const sombre of [false, true]) {
    for (const taille of [1024, 180]) {
      const nom = id + (sombre ? '-sombre' : '') + (taille === 180 ? '-180' : '');
      const svg = join(travail, nom + '.svg');
      writeFileSync(svg, construireSVG(id, sombre, taille));
      if (seulementSVG) continue;
      const dossier = join(racine, ICONES[id].dossier);
      mkdirSync(dossier, { recursive: true });
      const sortie = join(dossier, nom + '.png');
      // Page minimale : le SVG occupe tout le cadre, sans marge ni mise à l’échelle de l’écran.
      const page = join(travail, nom + '.html');
      writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#000}img{display:block}</style><img src="${nom}.svg" width="${taille}" height="${taille}">`);
      const r = spawnSync(chromium, ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
        `--window-size=${taille},${taille}`, '--allow-file-access-from-files', '--screenshot=' + sortie, 'file://' + page], { stdio: 'ignore' });
      if (r.status !== 0 || !existsSync(sortie)) throw new Error('Rendu impossible : ' + nom);
      console.log('écrit', sortie.replace(racine, 'assets/icons-v2/'));
    }
  }
}
if (seulementSVG) console.log('SVG écrits dans', travail);
