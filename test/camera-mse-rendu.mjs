// Essai MSE avec une mire MP4, sans réseau, navigateur ni caméra de production.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifierDansChromium } from './chromium-94.mjs';
import { exigerNavigateur, CODE_IGNOREE, navigateurExige } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Caméra MSE', { chromium: true });

const dossier = await mkdtemp(fileURLToPath(new URL('./.camera-94-', import.meta.url)));
try {
  const ffmpeg = process.env.FFMPEG_BIN || 'ffmpeg';
  let mire;
  try {
    mire = execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x48:rate=15',
      '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:v', 'libx264', '-g', '8', '-bf', '0',
      '-c:a', 'aac', '-movflags', 'frag_every_frame+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1']);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    // Même règle que pour le navigateur : échec par défaut, saut seulement si RECETTE_SANS_NAVIGATEUR=1 le demande.
    if (process.env.RECETTE_SANS_NAVIGATEUR === '1' && !navigateurExige()) {
      console.log('IGNORÉE · Caméra MSE : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié (FFmpeg introuvable, préciser FFMPEG_BIN).');
      process.exitCode = CODE_IGNOREE;
    } else {
      console.error('ÉCHEC · Caméra MSE : FFmpeg introuvable, préciser FFMPEG_BIN (ou RECETTE_SANS_NAVIGATEUR=1 pour sauter explicitement la recette).');
      process.exitCode = 1;
    }
  }
  if (mire) {
    const page = join(dossier, 'index.html');
    await writeFile(page, `<!doctype html><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="media-src 'self' blob:">
      <script type="module" src="./recette.js"></script>
      <video autoplay muted playsinline></video><output>En attente</output>`);
    await writeFile(join(dossier, 'recette.js'), `
      import { lireDirectCamera } from ${JSON.stringify(new URL('../web/public/widgets.js', import.meta.url).href)};
      const video = document.querySelector('video'), resultat = document.querySelector('output');
      const mire = Uint8Array.from(atob('${mire.toString('base64')}'), c => c.charCodeAt(0));
      let annulation;
      const arreter = lireDirectCamera(video, '/camera', {
        appeler: async (_, { signal }) => {
          annulation = signal;
          return new Response(new ReadableStream({
            start(c) {
              c.enqueue(mire.subarray(0, 7));
              c.enqueue(mire.subarray(7, 900));
              c.enqueue(mire.subarray(900));
            },
          }), { headers: { 'Content-Type': 'video/mp4' } });
        },
        indisponible: () => { resultat.textContent = 'MSE indisponible'; },
      });
      video.addEventListener('loadeddata', () => {
        const lecture = video.buffered.length && video.videoWidth === 64 && video.muted && video.src.startsWith('blob:');
        arreter();
        resultat.textContent = lecture && annulation.aborted && !video.hasAttribute('src') ? 'OK' : 'Flux ou fermeture incorrects';
      }, { once: true });
    `);
    const resultat = await verifierDansChromium(CHROMIUM, join(dossier, 'profil'), pathToFileURL(page).href,
      "document.querySelector('output')?.textContent.replace(/^En attente$/, '')");
    assert.equal(resultat, 'OK');
    console.log('Chromium · MP4 H.264 et AAC décodé via MSE, lecture muette et fermeture.');
  }
} finally { await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
