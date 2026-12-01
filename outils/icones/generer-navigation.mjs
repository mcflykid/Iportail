// Exporte les sources de navigation avec Chromium et FFmpeg (RGB opaque).
// PLAYWRIGHT_MODULE indique le chemin du module si Playwright est installé hors du dépôt.
import { execFileSync } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const source = fileURLToPath(new URL('./sources-navigation/', import.meta.url));
const destination = fileURLToPath(new URL('../../assets/icons-v2/', import.meta.url));

const navigateur = await chromium.launch();
try {
  const page = await navigateur.newPage();
  for (const dossier of ['divers', 'systeme', 'familles', 'dossiers']) {
    for (const nom of await readdir(join(source, dossier))) {
      const match = /^(.*)-(clair|sombre)\.svg$/.exec(nom);
      if (!match) continue;
      const [, id, ton] = match;
      const svg = await readFile(join(source, dossier, nom));
      const data = 'data:image/svg+xml;base64,' + svg.toString('base64');
      const tailles = dossier === 'divers' && id === 'portail' && ton === 'clair' ? [1024, 512, 180] : [1024, 180];
      for (const taille of tailles) {
        const png = await page.evaluate(async ({ data, taille }) => {
          const image = Object.assign(new Image(), { src: data });
          await image.decode();
          const canvas = Object.assign(document.createElement('canvas'), { width: taille, height: taille });
          canvas.getContext('2d', { alpha: false }).drawImage(image, 0, 0, taille, taille);
          return canvas.toDataURL('image/png').split(',')[1];
        }, { data, taille });
        const rgb = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', 'pipe:0',
          '-pix_fmt', 'rgb24', '-compression_level', '9', '-threads', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
        { input: Buffer.from(png, 'base64') });
        if (taille === 512) {
          await writeFile(join(destination, 'portail.png'), rgb);
          await writeFile(join(destination, '../icons/portail.png'), rgb);
        } else {
          const suffixe = (ton === 'sombre' ? '-sombre' : '') + (taille === 180 ? '-180' : '');
          await writeFile(join(destination, dossier, id + suffixe + '.png'), rgb);
        }
      }
    }
  }
} finally { await navigateur.close(); }
