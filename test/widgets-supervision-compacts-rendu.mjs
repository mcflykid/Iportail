import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const cartes = [
  { titre: 'CPU', type: 'prive-stats-cpu', valeurs: ['100 %'], courbes: ['CPU'] },
  { titre: 'RAM', type: 'prive-stats-memoire', valeurs: ['100 %'], courbes: ['RAM'] },
  { titre: 'Température CPU', type: 'prive-stats-temperature-cpu', valeurs: ['47,5 °C'], courbes: ['Température CPU'] },
  { titre: 'LAN', type: 'prive-stats-reseau', valeurs: ['987,6 Mo/s', '123,4 Mo/s'], courbes: ['Réception', 'Émission'] },
  { titre: 'DOCKER', type: 'prive-conteneurs-sante', valeurs: ['123 / 128'], courbes: [] },
];
const fin = Date.now() - 60_000;
const historique = (noms, unite, precedent, actuel) => ({
  pasMs: 300_000,
  dateDernierReleve: fin,
  series: noms.map(nom => ({ nom, unite })),
  points: [{ date: fin - 300_000, valeurs: precedent }, { date: fin, valeurs: actuel }],
});
const reponses = {
  '/admin/api/prive/supervision/cpu': historique(['CPU'], '%', [87], [100]),
  '/admin/api/prive/supervision/memoire': historique(['RAM'], '%', [95], [100]),
  '/admin/api/prive/supervision/temperatures': historique(['Processeur', 'Disque fictif'], '°C', [44, 35], [47.5, 36]),
  '/admin/api/prive/supervision/reseau': historique(['Réception', 'Émission'], 'o/s',
    [781_000_000, 98_200_000], [987_600_000, 123_400_000]),
  '/admin/api/prive/conteneurs-resume': {
    elements: Array.from({ length: 128 }, (_, i) => ({
      nom: 'conteneur-fictif-' + i, etat: i < 123 ? 'running' : 'exited', sante: 'aucune',
    })),
  },
};

const { playwright } = await exigerNavigateur('Supervision compacte', { playwright: true });
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const dossier = await mkdtemp(join(tmpdir(), 'iportail-supervision-compacte-'));
const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
let navigateur;
try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  const page = await navigateur.newPage({ viewport: { width: 390, height: 844 } });
  await page.route('**/temoin-supervision', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
      + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css">'
      + '<body class="pret session-ouverte"><main id="pages"><div id="grille"></div></main>',
  }));
  await page.route('**/admin/api/prive/**', route => {
    const json = reponses[new URL(route.request().url()).pathname];
    return json ? route.fulfill({ json, headers: { 'X-Releve-Age': '60', 'X-Releve-Cycle': '300' } })
      : route.fulfill({ status: 404, json: {} });
  });

  const ecarts = [];
  for (const [theme, fond] of [['light', 'linear-gradient(140deg, #f8fafc, #adc9de)'],
    ['dark', 'linear-gradient(140deg, #101524, #284057)']]) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const echelle of [1, 2]) {
      await page.goto('http://127.0.0.1:' + app.publique.address().port + '/temoin-supervision');
      await page.evaluate(async ({ cartes, echelle, theme, fond }) => {
        document.documentElement.style.setProperty('--echelle-texte', echelle);
        document.body.classList.toggle('sombre', theme === 'dark');
        document.body.style.backgroundImage = fond;
        const { fabriquerWidget } = await import('/app/widgets.js');
        const grille = document.querySelector('#grille');
        grille.style.cssText = 'display:grid;grid-template-columns:repeat(2,132px);grid-auto-rows:172px;gap:12px;padding:12px';
        for (const { type, titre } of cartes) {
          const carte = fabriquerWidget({ type, label: titre, config: { fenetre: '24h' } }, { w: 2, h: 2, rafraichir: false });
          carte.dataset.temoin = titre;
          grille.append(carte);
        }
      }, { cartes, echelle, theme, fond });

      for (const { titre, valeurs, courbes } of cartes) {
        const carte = page.locator('[data-temoin="' + titre + '"]');
        await carte.locator('.viz-heros-valeur').nth(valeurs.length - 1).waitFor();
        const rendu = await carte.evaluate(c => {
          const cadre = c.getBoundingClientRect();
          const visibles = (sel) => [...c.querySelectorAll(sel)].filter(n => n.getClientRects().length
            && getComputedStyle(n).visibility === 'visible' && !n.closest('[hidden], .sr-only'));
          const tenir = (r, limite, axe) => axe === 'x'
            ? r.left >= limite.left - 1 && r.right <= limite.right + 1
            : r.top >= limite.top - 1 && r.bottom <= limite.bottom + 1;
          const entier = (r, n) => {
            if (!(r.width > 0 && r.height > 0 && tenir(r, cadre, 'x') && tenir(r, cadre, 'y'))) return false;
            for (let p = n; p !== c; p = p.parentElement) {
              const style = getComputedStyle(p);
              const limites = p.getBoundingClientRect();
              if ((style.overflowX !== 'visible' && !tenir(r, limites, 'x'))
                || (style.overflowY !== 'visible' && !tenir(r, limites, 'y'))) return false;
            }
            return true;
          };
          const pinceau = document.createElement('canvas').getContext('2d');
          const mesures = visibles('header h3, .viz-heros-valeur').map(n => {
            const range = document.createRange();
            const textes = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
            const fragments = [];
            for (let t = textes.nextNode(); t; t = textes.nextNode()) {
              if (!t.textContent.trim() || t.parentElement.closest('.sr-only, [hidden]')) continue;
              const style = getComputedStyle(t.parentElement);
              pinceau.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
              const zones = [];
              let fin = 0;
              for (const lettre of t.textContent) {
                const debut = fin;
                fin += lettre.length;
                if (!lettre.trim()) continue;
                range.setStart(t, debut);
                range.setEnd(t, fin);
                const encre = pinceau.measureText(lettre);
                // Range mesure la boîte de police. Estimer les limites verticales de l’encre
                // pour distinguer un glyphe coupé des marges hautes et basses de la police.
                for (const zone of range.getClientRects()) {
                  const base = (zone.top + zone.bottom + encre.fontBoundingBoxAscent - encre.fontBoundingBoxDescent) / 2;
                  const top = base - encre.actualBoundingBoxAscent;
                  const bottom = base + encre.actualBoundingBoxDescent;
                  zones.push({ left: zone.left, right: zone.right, width: zone.width, top, bottom, height: bottom - top });
                }
              }
              const elide = style.textOverflow === 'ellipsis' && t.parentElement.scrollWidth > t.parentElement.clientWidth + 1;
              fragments.push({ texte: t.textContent, zones, noeud: t.parentElement, elide });
            }
            return {
              texte: fragments.map(f => f.texte).join('').replace(/\s+/gu, ' ').trim(),
              fragments,
            };
          });
          const obstacles = visibles('button, [role="button"], .widget-releve').map(n => n.getBoundingClientRect());
          const recouvre = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
            && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
          const graphiques = visibles('.viz-courbe');
          // Petit format : la courbe prend toute la largeur utile et, seule, une bonne part de la hauteur (8 décembre 2026).
          const style = getComputedStyle(c);
          const utile = cadre.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          const etroites = graphiques.filter(n => n.getBoundingClientRect().width < utile * .95
            || (graphiques.length === 1 && n.getBoundingClientRect().height < cadre.height * .25)).length;
          // LAN : chaque flèche est sur la ligne de sa valeur, jamais seule à côté de la courbe.
          const orphelines = visibles('.viz-heros-libelle').filter(n => {
            const valeur = n.parentElement.querySelector('.viz-heros-valeur')?.getBoundingClientRect();
            const fleche = n.getBoundingClientRect();
            return !valeur || Math.abs((fleche.top + fleche.bottom) / 2 - (valeur.top + valeur.bottom) / 2) > valeur.height / 2;
          }).length;
          const zones = mesures.flatMap(m => m.fragments.flatMap(f => f.zones));
          return {
            textes: mesures.map(m => m.texte),
            coupes: mesures.filter(m => !m.fragments.length || m.fragments.some(f =>
              f.elide || !f.zones.length || f.zones.some(zone => !entier(zone, f.noeud)))).map(m => m.texte),
            courbes: graphiques.map(n => (n.getAttribute('aria-label') ?? '').split(' : ')[0]),
            courbesCoupees: graphiques.filter(n => !entier(n.getBoundingClientRect(), n) || !n.querySelector('.viz-trait')).length,
            courbesSuperposees: graphiques.filter(n => [...obstacles, ...zones]
              .some(zone => recouvre(n.getBoundingClientRect(), zone))).length,
            valeursSuperposees: mesures.slice(1).filter(m => m.fragments.some(f => f.zones
              .some(zone => obstacles.some(obstacle => recouvre(zone, obstacle))))).length,
            dimensions: [Math.round(cadre.width), Math.round(cadre.height)],
            etroites, orphelines,
          };
        });
        const attendu = {
          textes: [titre, ...valeurs], coupes: [], courbes, courbesCoupees: 0,
          courbesSuperposees: 0, valeursSuperposees: 0, dimensions: [132, 172], etroites: 0, orphelines: 0,
        };
        try {
          assert.deepEqual(rendu, attendu);
        } catch {
          ecarts.push({ moteur, theme, texte: echelle * 100, titre, attendu, rendu });
        }
      }
    }
  }
  assert.deepEqual(ecarts, [], 'Lisibilité des cartes 2 × 2 dans les deux thèmes, à 100 % et à 200 %');
  console.log(moteur + ' · ' + cartes.length * 4 + ' contrôles de cartes 2 × 2 réussis');
} finally {
  await navigateur?.close();
  await new Promise(resolve => app.publique.close(resolve));
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
