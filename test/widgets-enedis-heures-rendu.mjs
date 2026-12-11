// Recette de rendu de la variante « Heure par heure » (#881), données fictives : trois formats d'écran, clair et sombre,
// Chromium et WebKit. Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute (code 77).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Heure par heure', { playwright: true });
const racine = resolve(new URL('..', import.meta.url).pathname);
const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
const chemin = (url) => url.startsWith('/app/') ? join(racine, 'web/public', url.slice(5)) : url.startsWith('/assets/') ? join(racine, url.slice(1)) : null;

const etiquette = (i) => { const m = (i + 1) * 30; return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const jour = (date, graine) => ({ date, points: Array.from({ length: 48 }, (_, i) => ({
  heure: etiquette(i), w: Math.round(300 + 2400 * Math.abs(Math.sin((i + graine) / 5)) + (i >= 36 && i < 42 ? 2000 : 0)) })) });
const courbe = { ...jour('2026-11-27', 1), intervalleMinutes: 30 };
const semaine = [jour('2026-11-26', 4), courbe];
const base = { jours: [{ date: '2026-11-26', wh: 9000 }, { date: '2026-11-27', wh: 10000 }], semaine, courbe, contrat: { puissance: '6 kVA', creuses: 'HC (22H00-6H00)' } };
const cas = {
  complet: base,
  'sans-contrat': { ...base, contrat: { puissance: '6 kVA' } },
  partiel: { ...base, courbe: { ...courbe, points: courbe.points.filter((_, i) => i < 30 && i % 7 !== 3) } },
  absent: { ...base, courbe: null, courbeEtat: 'non-souscrite' },
};
const formats = [['moyen', 4, 2], ['grand', 4, 4]];

const serveur = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost').pathname;
  if (url === '/temoin') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><style>body{margin:12px}#grille{display:grid;gap:12px;grid-template-columns:minmax(0,364px)}.widget-enedis{width:100%;max-width:100%}</style><body><main id="grille"></main><script type="module">
      import { carteEnedis } from '/app/widget-enedis.js';
      const cas = ${JSON.stringify(cas)};
      for (const [nom, donnees] of Object.entries(cas)) for (const [taille, w, h] of ${JSON.stringify(formats)}) {
        const carte = carteEnedis('Électricité', { w, h, apercu: true, exemple: donnees }, { variante: 'enedis-heures', maintenant: () => Date.parse('2026-11-28T12:00:00Z') });
        carte.id = nom + '-' + taille;
        carte.style.height = h === 2 ? '172px' : '364px';
        document.querySelector('#grille').append(carte);
      }
      window.pret = true;
    </script></body></html>`);
    return;
  }
  const fichier = chemin(url);
  if (!fichier || !fichier.startsWith(racine + '/')) { res.writeHead(404).end(); return; }
  try { res.writeHead(200, { 'Content-Type': types[extname(fichier)] ?? 'application/octet-stream' }).end(await readFile(fichier)); }
  catch { res.writeHead(404).end(); }
});
await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
const origine = `http://127.0.0.1:${serveur.address().port}`;
let controles = 0;
try {
  for (const moteur of [playwright.chromium, playwright.webkit]) {
    if (process.env.MOTEUR && process.env.MOTEUR !== moteur.name()) continue;
    const navigateur = await moteur.launch(process.env.CHROMIUM_BIN && moteur.name() === 'chromium' ? { executablePath: process.env.CHROMIUM_BIN } : {});
    try {
      for (const [ecran, width, height] of [['telephone', 390, 844], ['tablette', 820, 1180], ['tablette-paysage', 1180, 820], ['bureau', 1366, 900]]) {
        for (const colorScheme of ['light', 'dark']) {
          const page = await navigateur.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
          const erreurs = [];
          page.on('pageerror', (e) => erreurs.push(e.message));
          try {
            await page.goto(origine + '/temoin');
            await page.waitForFunction('window.pret === true');
            await page.evaluate((sombre) => document.body.classList.toggle('sombre', sombre), colorScheme === 'dark');
            await page.waitForFunction(() => [...document.styleSheets].every((f) => { try { return f.cssRules.length > 0; } catch { return true; } }));
            const mesures = await page.evaluate(() => [...document.querySelectorAll('.widget-enedis')].map((carte) => {
              const r = carte.getBoundingClientRect(), corps = carte.querySelector('.enedis-corps').getBoundingClientRect();
              const dedans = (n) => { const x = n.getBoundingClientRect(); return x.width === 0 || (x.left >= r.left - 1 && x.right <= r.right + 1 && x.bottom <= r.bottom + 1); };
              const svgHeures = carte.querySelector('.enedis-heures-jour svg');
              return {
                id: carte.id, deborde: corps.bottom > r.bottom + 1, horsCarte: [...carte.querySelectorAll('.enedis-corps *')].some((n) => !dedans(n)),
                barres: carte.querySelectorAll('.enedis-heures-jour svg rect').length,
                creuses: carte.querySelectorAll('rect.creuse').length, pleines: carte.querySelectorAll('rect.pleine').length,
                pointe: carte.querySelectorAll('rect.pointe').length, veille: carte.querySelectorAll('path.veille').length,
                legende: carte.querySelector('.enedis-heures-legende')?.textContent ?? '',
                resume: svgHeures?.getAttribute('aria-label') ?? null, vide: carte.querySelector('.enedis-vide')?.textContent ?? null,
                chiffresRognes: [...carte.querySelectorAll('.enedis-mesure > b')].some((n) => n.scrollWidth > n.clientWidth + 1),
                texte: carte.textContent,
                hauteurGraphique: svgHeures ? svgHeures.getBoundingClientRect().height : 0,
              };
            }));
            const contexte = (m) => `${moteur.name()} · ${ecran} · ${colorScheme} · ${m.id}`;
            assert.equal(mesures.length, 8);
            for (const m of mesures) {
              assert.equal(m.deborde, false, `${contexte(m)} déborde`);
              assert.equal(m.horsCarte, false, `${contexte(m)} contient un élément hors de la carte`);
              assert.equal(m.chiffresRognes, false, `${contexte(m)} chiffre rogné`);
              if (m.id.startsWith('absent')) {
                assert.match(m.vide, /Courbe horaire non activée/, contexte(m));
                assert.equal(m.barres, 0, contexte(m));
                continue;
              }
              assert.ok(m.hauteurGraphique >= 28, `${contexte(m)} graphique trop bas (${m.hauteurGraphique}px)`);
              assert.match(m.resume, /^Consommation heure par heure du 27 nov\.?, total [\d,]+ kWh/, contexte(m));
              assert.equal(m.pointe, 1, contexte(m));
              assert.match(m.texte, /Total du jour/, contexte(m));
              assert.match(m.texte, /Heure la plus chargée/, contexte(m));
              if (m.id.startsWith('complet')) {
                assert.equal(m.barres, 24, contexte(m));
                assert.equal(m.creuses + m.pleines, 24, contexte(m));
                assert.equal(m.creuses, 8, `${contexte(m)} : 22 h–6 h = 8 heures creuses`);
                assert.match(m.resume, /heures creuses distinguées/, contexte(m));
                assert.equal(m.veille, m.id.endsWith('grand') ? 24 : 0, contexte(m));
                assert.equal(/veille/i.test(m.texte), m.id.endsWith('grand'), contexte(m));
              }
              if (m.id.startsWith('sans-contrat')) assert.equal(m.creuses + m.pleines, 0, `${contexte(m)} : aucune distinction sans contrat`);
              if (m.id === 'sans-contrat-grand') assert.equal(m.legende, 'Veille', contexte(m));
              if (m.id.startsWith('partiel')) assert.match(m.texte, /sans relevé complet/, contexte(m));
              controles++;
            }
            assert.deepEqual(erreurs, [], `${moteur.name()} · ${ecran} · ${colorScheme} : erreurs de page`);
            if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/heures-${moteur.name()}-${ecran}-${colorScheme}.png`, fullPage: true });
          } finally { await page.close(); }
        }
      }
    } finally { await navigateur.close(); }
  }
} finally { serveur.close(); }
console.log(`Heure par heure : ${controles} contrôles de rendu passés`);
