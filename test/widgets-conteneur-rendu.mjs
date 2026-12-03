// Recette navigateur des widgets de conteneur : les mesures (CPU, RAM, RX, TX) occupent la hauteur sous le titre,
// de façon équilibrée, sans troncature, en clair et en sombre, à l’échelle de texte normale et maximale.
// Disposition fictive par défaut ; IPORTAIL_DISPOSITION=<copie temporaire> rejoue une disposition réelle non secrète.
// Les mesures des conteneurs sont toujours fictives. Usage : PLAYWRIGHT_MODULE=<…/playwright/index.mjs> node test/widgets-conteneur-rendu.mjs
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { trouverChromium } from '../outils/banc/chromium.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Widgets de conteneur', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
// CONTENEURS_MOTEUR=webkit rejoue la recette dans le moteur de Safari ; Chromium par défaut.
const moteurWebkit = process.env.CONTENEURS_MOTEUR === 'webkit';

// Disposition fictive : les formats où le gabarit des conteneurs affiche ses mesures seules ou en tête.
const WIDGETS = [
  ['ctr-a', 'Exemple A', { conteneur: 'exemple-a' }, 2, 2],
  ['ctr-b', 'Exemple B', { conteneur: 'exemple-b', service: 'sonarr' }, 2, 2],
  ['ctr-c', 'Exemple C', { conteneur: 'exemple-c' }, 2, 2],
  ['ctr-d', 'Exemple D', { conteneur: 'exemple-d' }, 4, 2],
  ['ctr-e', 'Exemple E', { conteneur: 'exemple-e' }, 4, 4],
];
async function dispositionFictive() {
  const base = JSON.parse(await readFile(new URL('./exemples/disposition-conteneurs.json', import.meta.url), 'utf8'));
  base.widgets = Object.fromEntries(WIDGETS.map(([id, label, config]) => [id, { type: 'prive-conteneur', label, config }]));
  // Rangée du haut : petits et moyen ; dessous : le grand.
  const places = { 'ctr-a': [0, 0], 'ctr-b': [2, 0], 'ctr-c': [4, 0], 'ctr-d': [6, 0], 'ctr-e': [0, 2] };
  // La page des conteneurs vient en premier : c’est elle qui s’affiche et lit ses mesures.
  base.pages = [{ id: 'page-conteneurs', prive: true,
    elements: WIDGETS.map(([id, , , w, h]) => ({ id, type: 'widget', col: places[id][0], lig: places[id][1], w, h })) },
  { id: 'page-accueil', elements: [] }];
  return base;
}

const dossier = await mkdtemp(join(tmpdir(), 'iportail-conteneurs-'));
if (process.env.IPORTAIL_DISPOSITION) await cp(process.env.IPORTAIL_DISPOSITION, join(dossier, 'disposition.json'));
else await writeFile(join(dossier, 'disposition.json'), JSON.stringify(await dispositionFictive()));
const disposition = JSON.parse(await readFile(join(dossier, 'disposition.json'), 'utf8'));
const noms = Object.values(disposition.widgets ?? {}).map((w) => w?.config?.conteneur).filter((n) => typeof n === 'string');

const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
const origine = `http://127.0.0.1:${app.admin.address().port}`;
const session = app.auth.creerSession();
const navigateur = moteurWebkit ? await webkit.launch({ headless: true })
  : await chromium.launch({ headless: true, executablePath: await trouverChromium() });
let verifies = 0;
try {
  for (const schema of ['light', 'dark']) {
    const contexte = await navigateur.newContext({ viewport: { width: 1180, height: 820 }, colorScheme: schema, locale: 'fr-FR' });
    await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
    const page = await contexte.newPage();
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (!url.startsWith(origine)) return route.abort();
      if (url.endsWith('/admin/api/prive/conteneurs')) return route.fulfill({ json: { demo: false, elements: noms.map((nom, i) => ({
        nom, etat: 'running', sante: 'healthy', cpu: 0.4 + i, memoire: 48e6 * (i + 1), rx: 1200 * i, tx: 800 * i, rxTotal: 3.2e9 + i * 1e8, txTotal: 1.1e9 + i * 1e7 })) } });
      return route.continue();
    });
    await page.goto(origine + '/');
    await page.waitForFunction(() => document.body.classList.contains('pret'));
    // Un widget ne lit ses données qu’à l’écran : chaque widget de conteneur est amené en vue (page, puis défilement),
    // et mesuré seulement quand ses propres relevés sont arrivés.
    const cartes = page.locator('.prive-carte.conteneur:has(> .mesures-conteneur)');
    const total = await cartes.count();
    for (let n = 0; n < total; n++) {
      const carte = cartes.nth(n);
      await carte.evaluate((c) => { c.closest('#pages > *')?.scrollIntoView({ block: 'nearest', inline: 'start' }); c.scrollIntoView({ block: 'center', inline: 'nearest' }); });
      await carte.evaluate((c) => new Promise((ok, echec) => {
        const fin = Date.now() + 10_000;
        (function attendre() {
          if ([...c.querySelectorAll(':scope > .mesures-conteneur .metrique > b')].some((b) => /%/.test(b.textContent))) return ok();
          if (Date.now() > fin) return echec(new Error('relevés absents : ' + c.querySelector('h3')?.textContent));
          setTimeout(attendre, 50);
        })();
      }));
      for (const echelle of [1, 1.4]) {
        await page.evaluate((e) => { document.documentElement.style.setProperty('--echelle-texte', String(e)); document.body.classList.toggle('texte-accessibilite', e >= 1.4); }, echelle);
        await page.waitForTimeout(100);
        const m = await carte.evaluate((carte) => {
          const grille = carte.querySelector(':scope > .mesures-conteneur');
          const visible = (n) => n && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().height > 0;
          const point = carte.querySelector(':scope > .badge-etat');
          // Seules les cartes où les mesures du conteneur sont tout le contenu sous le titre (petit format, ou sans service).
          const autres = [...carte.children].filter((n) => n !== grille && n.tagName !== 'HEADER' && !n.classList.contains('badge-etat') && visible(n));
          if (!visible(grille) || autres.length || carte.getBoundingClientRect().width < 20) return null;
          const r = carte.getBoundingClientRect(), cs = getComputedStyle(carte);
          const haut = carte.querySelector(':scope > header').getBoundingClientRect().bottom, bas = r.bottom - parseFloat(cs.paddingBottom);
          const cellules = [...grille.querySelectorAll(':scope > .metrique')].map((m) => m.getBoundingClientRect());
          const rangees = new Set(cellules.map((c) => Math.round(c.top))).size;
          const debut = Math.min(...cellules.map((c) => c.top)), fin = Math.max(...cellules.map((c) => c.bottom));
          const tronques = [...grille.querySelectorAll('.metrique > .lib, .metrique > b')].filter((t) => t.scrollWidth > t.clientWidth + 1).map((t) => t.textContent);
          // Écart réel entre les textes voisins d’une rangée (et non entre les cases) : deux valeurs ne se touchent jamais.
          const encre = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
          const valeurs = [...grille.querySelectorAll(':scope > .metrique > b')].map(encre);
          const ecart = Math.min(Infinity, ...valeurs.flatMap((a) => valeurs.filter((b) => Math.abs(b.top - a.top) < 4 && b.left > a.left).map((b) => b.left - a.right)));
          let etat = null;
          if (point) {
            const p = point.getBoundingClientRect(), lock = carte.querySelector(':scope > .widget-verrou-prive')?.getBoundingClientRect();
            const stylePoint = getComputedStyle(point); // Taille CSS avant le zoom de la grille.
            etat = { dedans: p.left >= r.left && p.right <= r.right && p.top >= r.top && p.bottom <= r.bottom,
              petit: parseFloat(stylePoint.width) <= 11 && parseFloat(stylePoint.height) <= 11, aria: Boolean(point.getAttribute('aria-label')),
              chevaucheVerrou: Boolean(lock && p.left < lock.right && p.right > lock.left && p.top < lock.bottom && p.bottom > lock.top) };
          }
          return { nom: carte.querySelector('h3')?.textContent.trim(), taille: `${Math.round(r.width)}×${Math.round(r.height)}`, cellules: cellules.length, rangees,
            part: (fin - debut) / (bas - haut), videHaut: debut - haut, videBas: bas - fin, tronques, ecart, etat };
        });
        if (!m) continue;
        const ou = `${m.nom} (${m.taille}, ${schema}, échelle ${echelle})`;
        assert.ok(m.cellules >= 2, `${ou} : mesures affichées`);
        assert.deepEqual(m.tronques, [], `${ou} : aucune mesure tronquée`);
        assert.ok(m.ecart >= 6, `${ou} : ${Math.round(m.ecart)} px entre deux valeurs voisines (6 px au moins)`);
        if (m.etat) assert.deepEqual(m.etat, { dedans: true, petit: true, aria: true, chevaucheVerrou: false }, `${ou} : point d’état intérieur, compact, accessible et dégagé du verrou`);
        assert.ok(Math.abs(m.videHaut - m.videBas) <= 8, `${ou} : mesures centrées sous le titre (vide ${Math.round(m.videHaut)} px en haut, ${Math.round(m.videBas)} px en bas)`);
        if (m.rangees >= 2) assert.ok(m.part >= .7, `${ou} : ${m.rangees} rangées qui occupent ${Math.round(m.part * 100)} % de la hauteur sous le titre (70 % au moins)`);
        verifies++;
        // CONTENEURS_CAPTURE_DIR : une capture par widget mesuré, pour juger le rendu à l’œil.
        if (process.env.CONTENEURS_CAPTURE_DIR) await carte.screenshot({ path: join(process.env.CONTENEURS_CAPTURE_DIR,
          `${m.nom.replace(/[^a-z0-9]+/gi, '-')}-${schema}-${echelle}.png`) });
      }
    }
    await contexte.close();
  }
  // Disposition fictive : les cinq widgets sont mesurés, dans deux thèmes et deux échelles.
  if (!process.env.IPORTAIL_DISPOSITION) assert.equal(verifies, WIDGETS.length * 4, 'chaque widget fictif vérifié');
  assert.ok(verifies > 0, 'au moins un widget de conteneur vérifié');
  console.log(`Widgets de conteneur : ${verifies} vérifications de hauteur, d’équilibre et de troncature (clair, sombre, échelles 1 et 1,4).`);
} finally {
  await navigateur.close();
  await new Promise((ok) => app.admin.close(ok));
}
