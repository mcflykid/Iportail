// Recette du widget avec image et événements média fictifs.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifierDansChromium } from './chromium-94.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Caméra audio', { chromium: true });

const dossier = await mkdtemp(join(tmpdir(), 'iportail-camera-audio-'));
try {
  const page = join(dossier, 'index.html');
  await writeFile(page, `<!doctype html><meta charset="utf-8">
    <link rel="stylesheet" href="${new URL('../web/public/jetons.css', import.meta.url)}">
    <link rel="stylesheet" href="${new URL('../web/public/style.css', import.meta.url)}">
    <main id="ecran"></main><output></output>
    <script type="module">
    import { cameraWidget } from '${new URL('../web/public/widgets.js', import.meta.url)}';
    const verifier = (condition, erreur) => { if (!condition) throw new Error(erreur); };
    const proto = HTMLMediaElement.prototype;
    window.MediaSource = window.ManagedMediaSource = undefined;
    proto.canPlayType = () => '';
    proto.play = async () => {};
    window.fetch = async () => new Response('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>');
    localStorage.setItem('nexus-ouverture-apps', 'fenetres');
    const tuile = cameraWidget({ label: 'Caméra fictive' }, { rafraichir: false });
    document.querySelector('main').append(tuile);
    const ouvrir = () => {
      tuile.click();
      const fenetre = document.querySelector('.camera-direct[open]');
      const video = fenetre.querySelector('video');
      const audio = fenetre.querySelector('.camera-direct-audio');
      verifier(video.muted && audio.hidden, 'Ouverture muette, commandes masquées sur image fixe');
      video.dispatchEvent(new Event('playing'));
      verifier(!audio.hidden && !video.hidden, 'Commandes visibles en lecture');
      return { fenetre, video, audio };
    };
    const fermer = async (fenetre) => {
      const fin = new Promise(resolve => fenetre.addEventListener('close', resolve, { once: true }));
      fenetre.close();
      await fin;
    };
    try {
      const { fenetre, video, audio } = ouvrir();
      const volume = audio.querySelector('input');
      const bords = audio.getBoundingClientRect();
      const pleinEcran = fenetre.querySelector('.camera-direct-plein-ecran').getBoundingClientRect();
      verifier(bords.right <= pleinEcran.left && Math.abs((bords.top + bords.bottom) - (pleinEcran.top + pleinEcran.bottom)) <= 2,
        'Audio à gauche du plein écran, dans la même barre');
      volume.value = 35;
      volume.dispatchEvent(new Event('input'));
      verifier(video.volume === .35 && !video.muted, 'Niveau et activation');
      await fermer(fenetre);

      const suivante = ouvrir();
      verifier(suivante.audio.querySelector('input').value === '35', 'Niveau mémorisé');
      await fermer(suivante.fenetre);

      Object.defineProperty(proto, 'volume', { get: () => 1, set() {} });
      const verrouillee = ouvrir();
      verifier(!verrouillee.audio.querySelector('input')
        && verrouillee.audio.textContent.includes('Volume système'), 'Niveau réservé au système');
      const son = verrouillee.audio.querySelector('button');
      son.click();
      verifier(!verrouillee.video.muted && son.getAttribute('aria-pressed') === 'true', 'Activation avec le volume système');
      son.click();
      verifier(verrouillee.video.muted && son.getAttribute('aria-pressed') === 'false', 'Coupure avec le volume système');
      await fermer(verrouillee.fenetre);
      document.querySelector('output').textContent = 'OK';
    } catch (e) { document.querySelector('output').textContent = e.message; }
    </script>`);
  assert.equal(await verifierDansChromium(CHROMIUM, join(dossier, 'profil'),
    pathToFileURL(page).href, "document.querySelector('output')?.textContent"), 'OK');
  console.log('Chromium · Caméra : commandes à droite, niveau mémorisé, image fixe et volume système.');
} finally { await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
