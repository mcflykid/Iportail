// Recette sans serveur ni matériel. CHROMIUM_BIN désigne un navigateur déjà installé.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { verifierDansChromium } from './chromium-94.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Atelier 94', { chromium: true });

const racine = new URL('../', import.meta.url);
const dossier = await mkdtemp(fileURLToPath(new URL('./.atelier-94-', import.meta.url)));
const page = join(dossier, 'atelier.html');
try {
  const atelier = await readFile(new URL('web/admin/atelier.html', racine), 'utf8');
  await writeFile(page, atelier.replaceAll('href="/app/', 'href="' + new URL('web/public/', racine))
    .replaceAll('href="/admin/app/', 'href="' + new URL('web/admin/', racine))
    .replace('<script type="module" src="/admin/app/atelier.js"></script>', `
      <script type="importmap">${JSON.stringify({ imports: { '/app/': new URL('web/public/', racine).href,
        '/admin/app/': new URL('web/admin/', racine).href } })}</script>
      <script type="module" src="./recette.js"></script>`)
    .replace('</body>', '<output id="recette"></output></body>'));
  await writeFile(join(dossier, 'reponses.js'), `
    export const base = [
      { id: 'une', nom: 'Lampe de la chambre principale et du dressing', etat: 'on', luminosite: 75 },
      { id: 'deux', nom: 'Suspension cuisine', etat: 'off' },
      { id: 'trois', nom: 'Lampadaire du salon', etat: 'on' },
      { id: 'quatre', nom: 'Entrée', etat: 'off' },
    ];
    export const demandes = [];
    export const donnees = { inventaire: base };
    window.fetch = async (url) => {
      demandes.push(url);
      return url.endsWith('/prive/lumieres') ? Response.json({ elements: donnees.inventaire }) : new Response(null, { status: 503 });
    };
  `);
  await writeFile(join(dossier, 'recette.js'), `
    import { base, demandes, donnees } from './reponses.js';
    import '/admin/app/atelier.js';
    import { viderSourcesPrivees } from '/app/rafraichissement.js';
    const resultat = document.querySelector('#recette');
    const verifier = (condition, message) => { if (!condition) throw Error(message); };
    const stabiliser = () => new Promise((resolve) => setTimeout(resolve, 60));
    const cadres = () => [...document.querySelectorAll('.lumieres')];
    const theme = () => document.querySelector('#atelier-barre button:last-child');
    try {
      await stabiliser();
      for (const sombre of [false, true]) {
        if (document.body.classList.contains('sombre') !== sombre) theme().click();
        verifier(cadres().length === 2, 'formats 4×2 et 4×4');
        for (const [i, carte] of cadres().entries()) {
          const contexte = (sombre ? 'sombre' : 'clair') + ' · format ' + i;
          const tuiles = [...carte.querySelectorAll('.lumiere')];
          verifier(tuiles.length === 4, contexte + ' · quatre lampes');
          verifier(getComputedStyle(carte.querySelector('.lumieres-nav')).display === 'none', contexte + ' · flèches masquées');
          // Les lampes sont rangées par nom : on les choisit par leur état.
          const [active, eteinte] = [carte.querySelector('.lumiere.on'), carte.querySelector('.lumiere:not(.on)')].map(t => getComputedStyle(t));
          verifier(active.backgroundColor === 'rgb(255, 242, 205)' && active.color === 'rgb(46, 33, 21)', contexte + ' · lampe chaude et texte sombre');
          // Même matière que les autres widgets : texte de la carte sur un voile translucide (docs/DECISIONS.md).
          verifier(eteinte.color === getComputedStyle(carte).color && (eteinte.backgroundColor.startsWith('rgba(') || eteinte.backgroundColor.includes(' / ')), contexte + ' · lampe éteinte en verre');
          const rects = tuiles.map(t => t.getBoundingClientRect());
          verifier(new Set(rects.map(r => r.left)).size === 2, contexte + ' · colonnes');
          verifier(new Set(rects.map(r => r.top)).size === 2, contexte + ' · rangées');
          verifier(tuiles.every(t => getComputedStyle(t.querySelector('b')).textOverflow === 'ellipsis'), contexte + ' · nom abrégé sur une ligne');
          verifier(tuiles.map(t => t.querySelector('small').textContent).join('|') === 'Éteinte|Allumée|75 %|Éteinte', contexte + ' · états');
          for (const [j, tuile] of tuiles.entries()) {
            const ico = tuile.querySelector('svg').getBoundingClientRect();
            const b = tuile.querySelector('b').getBoundingClientRect();
            const etat = tuile.querySelector('small').getBoundingClientRect();
            verifier(ico.right <= b.left + 1 && b.bottom <= etat.top + 1, contexte + ' · icône à gauche, nom puis état');
            verifier(etat.bottom <= rects[j].bottom, contexte + ' · état dans la tuile : ' + (etat.bottom - rects[j].bottom));
          }
          verifier(!carte.querySelector('.frise-titre, .lumieres-frise, .lumieres-reglages'), contexte + ' · aucun historique ni réglage');
        }
      }
      donnees.inventaire = [...base, ...base.map(l => ({ ...l, id: l.id + 'bis', nom: l.nom + ' bis' }))];
      // La lecture précédente est encore en mémoire : on l’oublie pour que le nouvel inventaire soit lu.
      viderSourcesPrivees();
      const filtre = document.querySelector('#atelier-barre input');
      filtre.dispatchEvent(new Event('input'));
      await stabiliser();
      const moyen = cadres()[0];
      const suivant = moyen.querySelector('button[aria-label="Lumières suivantes"]');
      verifier(getComputedStyle(suivant.parentElement).display !== 'none' && !suivant.disabled, 'pagination disponible');
      suivant.click();
      verifier(moyen.querySelector('.lumiere b').textContent.startsWith('Lampe de la chambre') && suivant.disabled, 'seconde page');
      verifier(cadres().slice(1).every(c => c.querySelectorAll('.lumiere').length === 8), 'deux rangées dans les grands formats');
      verifier(demandes.every(url => url.endsWith('/prive/lumieres')), 'requêtes limitées à l’état des lampes');
      if (document.body.classList.contains('sombre') !== new URLSearchParams(location.search).has('sombre')) theme().click();
      resultat.textContent = 'OK';
    } catch (e) { resultat.textContent = e.message; }
  `);
  const adresse = pathToFileURL(page);
  adresse.searchParams.set('q', 'prive-lumieres');
  adresse.searchParams.set('case', '72');
  const resultat = await verifierDansChromium(CHROMIUM, join(dossier, 'profil'), adresse.href,
    "document.querySelector('#recette')?.textContent");
  assert.equal(resultat, 'OK');
  console.log('Atelier Lumières · 4×2 et 4×4, clair et sombre, deux lignes et pagination.');
} finally {
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
