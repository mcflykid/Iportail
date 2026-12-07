// Vérifie le contenu de la carte, y compris les rangées qui pourraient être coupées par un parent.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Densité des widgets', { playwright: true });
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const dossier = await mkdtemp(join(tmpdir(), 'iportail-densite-'));
const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
let navigateur;
try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  const page = await navigateur.newPage();
  const servir = (route, json) => route.fulfill({ json, headers: { 'X-Releve-Age': '26', 'X-Releve-Cycle': '60' } });
  await page.route('**/temoin-densite', route => route.fulfill({ contentType: 'text/html', body:
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
    + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><main></main>' }));
  await page.route('**/admin/api/prive/conteneurs', route => servir(route, { demo: false, elements:
    ['prowlarr', 'sonarr', 'seerr'].map(nom => ({ nom, etat: 'running', sante: 'sain', cpu: .1, memoire: 168000000, rxTotal: 6310000, txTotal: 6480000 })) }));
  await page.route('**/admin/api/prive/service-riche/**', route => {
    const service = new URL(route.request().url()).pathname.split('/').pop();
    const compteurs = service === 'prowlarr' ? [['Captures', 1092], ['Requêtes', 5434], ['Captures échouées', 40], ['Demandes échouées', 2]]
      : service === 'sonarr' ? [['Recherché', 289], ['Manquant', 364], ['En attente', 5], ['Séries', 62]]
        : { aValider: 0, enCours: 25, disponibles: 0, problemes: 0 };
    return servir(route, { demo: false, sante: { alertes: 3, indexeurs: 1 }, compteurs });
  });
  const url = 'http://127.0.0.1:' + app.publique.address().port + '/temoin-densite';
  const captures = new Map();
  const actualiserCanevas = process.argv.includes('--actualiser-canevas');
  for (const [largeur, hauteur] of [[390,844],[820,1180],[1280,800]]) {
    await page.setViewportSize({ width: largeur, height: hauteur });
    for (const theme of ['light','dark']) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(url);
      await page.evaluate(async (largeur) => {
        document.body.classList.toggle('sombre', matchMedia('(prefers-color-scheme: dark)').matches);
        const { fabriquerWidget } = await import('/app/widgets.js');
        const grille = document.querySelector('main');
        const compacte = largeur === 390;
        grille.style.cssText = 'display:grid;grid-template-columns:min(100%, ' + (compacte ? 284 : 364)
          + 'px);grid-auto-rows:' + (compacte ? 136 : largeur === 820 ? 148 : 172) + 'px;';
        for (const service of ['prowlarr', 'sonarr', 'seerr']) {
          grille.append(fabriquerWidget({ type: 'prive-conteneur', label: service[0].toUpperCase() + service.slice(1), config: { conteneur: service, service } }, { w: 4, h: 2 }));
        }
      }, largeur);
      const cartes = page.locator('main > .carte');
      await cartes.first().locator('.metriques-service .metrique').nth(5).waitFor();
      for (const [i, attendues] of [6,4,4].entries()) {
        const carte = cartes.nth(i);
        await carte.locator('.widget-releve').waitFor();
        await carte.locator('.metriques-service .metrique').nth(attendues - 1).waitFor();
        const ecartPastille = await carte.evaluate(c => {
          const centre = e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
          return Math.abs(centre(c.querySelector('header h3')) - centre(c.querySelector('.badge-etat')));
        });
        assert.ok(ecartPastille <= 1, moteur + ' · pastille décalée de ' + ecartPastille + ' px');
        const mesures = await carte.evaluate(c => {
          const pied = c.querySelector('.widget-releve').getBoundingClientRect();
          return [...c.querySelectorAll('.metrique > :is(.lib,b)')].map(e => {
            const range = document.createRange();
            range.selectNodeContents(e);
            const r = range.getBoundingClientRect();
            const cellule = e.parentElement.getBoundingClientRect();
            let bas = pied.top, haut = c.getBoundingClientRect().top;
            for (let p = e; p && p !== c; p = p.parentElement) {
              if (getComputedStyle(p).overflowY !== 'visible') {
                const b = p.getBoundingClientRect();
                haut = Math.max(haut, b.top);
                bas = Math.min(bas, b.bottom);
              }
            }
            return { texte: e.textContent, libelle: e.matches('.lib'), poids: Number(getComputedStyle(e).fontWeight),
              visible: r.height > 0 && r.bottom <= bas + 1.5 && r.top >= haut - 1.5
                && r.left >= cellule.left - 1.5 && r.right <= cellule.right + 1.5 };
          });
        });
        assert.equal(mesures.length, (4 + attendues) * 2);
        const vue = [moteur, largeur, theme, i].join(' · ');
        assert.deepEqual(mesures.filter(m => !m.visible).map(m => m.texte), [], vue + ' : textes coupés');
        assert.deepEqual(mesures.filter(m => m.libelle ? m.poids < 600 : m.poids !== 400).map(m => m.texte),
          [], vue + ' : libellés en gras, données en graisse normale');
      }
      if (actualiserCanevas && largeur === 820) {
        captures.set(theme === 'dark' ? 'sombre' : 'clair', await cartes.first().screenshot({ animations: 'disabled' }));
      }
    }
  }
  await page.goto(new URL('../docs/canevas-apps-widgets.html', import.meta.url).href);
  await page.selectOption('#etat', 'frais');
  const piedModele = page.locator('#widgets .releve').first();
  assert.match((await piedModele.innerText()).trim(), /^2\smin$/);
  await page.selectOption('#etat', 'panne');
  assert.equal((await piedModele.innerText()).trim(), 'Indisponible');
  assert.equal(await piedModele.locator('button, [title], [popover]').count(), 0);
  // Captures facultatives, hors du dépôt : CAPTURES=/dossier node test/widgets-densite-rendu.mjs
  if (process.env.CAPTURES) {
    await mkdir(process.env.CAPTURES, { recursive: true });
    for (const [theme, png] of captures) await writeFile(join(process.env.CAPTURES, 'conteneur-moyen-' + theme + '.png'), png);
  }
  console.log(moteur + ' · Prowlarr, Sonarr et Seerr en trois formats d’écran, clair et sombre.');
} finally {
  await navigateur?.close();
  if (app.publique.listening) await new Promise(resolve => app.publique.close(resolve));
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
