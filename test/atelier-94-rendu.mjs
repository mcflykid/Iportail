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
    const resultat = document.querySelector('#recette');
    const verifier = (condition, message) => { if (!condition) throw Error(message); };
    const stabiliser = () => new Promise((resolve) => setTimeout(resolve, 60));
    const cadres = () => [...document.querySelectorAll('.lumieres')];
    const theme = () => document.querySelector('#atelier-barre button:last-child');
    try {
      await stabiliser();
      for (const sombre of [false, true]) {
        if (document.body.classList.contains('sombre') !== sombre) theme().click();
        verifier(cadres().length === 3, 'formats 4×2, 4×4 et 4×6');
        for (const [i, carte] of cadres().entries()) {
          const contexte = (sombre ? 'sombre' : 'clair') + ' · format ' + i;
          const tuiles = [...carte.querySelectorAll('.lumiere')];
          verifier(tuiles.length === 4, contexte + ' · quatre lampes');
          verifier(getComputedStyle(carte.querySelector('.lumieres-nav')).display === 'none', contexte + ' · flèches masquées');
          const [active, eteinte] = tuiles.map(t => getComputedStyle(t));
          verifier(active.backgroundColor === 'rgb(255, 242, 205)' && active.color === 'rgb(46, 33, 21)', contexte + ' · lampe chaude et texte sombre');
          verifier(eteinte.color === 'rgb(247, 247, 250)' && eteinte.backgroundColor.startsWith('rgba('), contexte + ' · lampe éteinte en verre');
          const rects = tuiles.map(t => t.getBoundingClientRect());
          verifier(new Set(rects.map(r => r.left)).size === (i ? 4 : 2), contexte + ' · colonnes');
          verifier(new Set(rects.map(r => r.top)).size === (i ? 1 : 2), contexte + ' · rangées');
          const nom = tuiles[0].querySelector('b');
          verifier(nom.getBoundingClientRect().height > 1.7 * parseFloat(getComputedStyle(nom).lineHeight), contexte + ' · nom sur deux lignes');
          verifier(tuiles.map(t => t.querySelector('small').textContent).join('|') === '75 %|Éteinte|Allumée|Éteinte', contexte + ' · états');
          for (const [j, tuile] of tuiles.entries()) {
            const ico = tuile.querySelector('svg').getBoundingClientRect();
            const b = tuile.querySelector('b').getBoundingClientRect();
            const etat = tuile.querySelector('small').getBoundingClientRect();
            verifier(ico.left <= b.left && ico.bottom <= b.top + 1 && b.bottom <= etat.top + 1, contexte + ' · empilement');
            verifier(etat.bottom <= rects[j].bottom, contexte + ' · état dans la tuile : ' + (etat.bottom - rects[j].bottom));
          }
          verifier(!carte.querySelector('.frise-titre, .lumieres-frise, .lumieres-reglages'), contexte + ' · aucun historique ni réglage');
        }
      }
      donnees.inventaire = [...base, ...base.map(l => ({ ...l, id: l.id + 'bis', nom: l.nom + ' bis' }))];
      const filtre = document.querySelector('#atelier-barre input');
      filtre.dispatchEvent(new Event('input'));
      await stabiliser();
      const moyen = cadres()[0];
      const suivant = moyen.querySelector('button[aria-label="Lumières suivantes"]');
      verifier(getComputedStyle(suivant.parentElement).display !== 'none' && !suivant.disabled, 'pagination disponible');
      suivant.click();
      verifier(moyen.querySelector('.lumiere b').textContent.endsWith(' bis') && suivant.disabled, 'seconde page');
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
  console.log('Atelier Lumières · 4×2, 4×4 et 4×6, clair et sombre, deux lignes et pagination.');
} finally {
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
