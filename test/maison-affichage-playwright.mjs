// Recette Maison : jours nommés, noms entiers (pièces, caméras, réglages), pas de défilement sur tablette et bureau, un seul « Enregistrer ».
// Données fictives ; Chromium et WebKit, quatre formats, clair et sombre. PLAYWRIGHT_MODULE désigne l’installation de Playwright.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { demoEnedis } from '../server/prive/sources/enedis.js';
import { DEMO_ENERGIE } from '../web/public/maison-energie.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
const { playwright: P } = await exigerNavigateur('Affichage de Maison', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'maison-affichage-'));
const linky = demoEnedis(Date.parse('2026-11-24T10:00:00Z'));
const lampes = ['Salle de séjour et coin repas', 'Chambre parentale avec dressing', 'Cuisine', 'Bureau'].flatMap((piece, i) =>
  [1, 2].map((n) => ({ id: `aidot:l${i}${n}`, nom: `Lampe ${n} très longue de ${piece}`, piece, etat: n % 2 ? 'on' : 'off', observeLe: Date.now(), capacites: {} })));
const app = creerApplication({ modulesActifs: ['maison'], dossierDonnees: dossier, role: 'prive', env: {},
  sourcesPrivees: { energieMaison: { lire: () => DEMO_ENERGIE, demarrer() {}, arreter() {} },
    lire: async (nom) => nom === 'enedis' ? linky : nom === 'lumieres' ? { elements: lampes } : { elements: [] } }, journal() {} });
const gerer = app.admin.listeners('request')[0];
app.admin.removeListener('request', gerer);
app.admin.on('request', (req, res) => {
  if (req.url !== '/recette') return gerer(req, res);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="session-ouverte"><main id="ecran"></main></body></html>');
});
await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
const origine = 'http://127.0.0.1:' + app.admin.address().port;
const session = app.auth.creerSession();
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="gray"/></svg>';
const cams = ['chambre', 'bureau', 'salle_a_manger_et_cuisine', 'garage'];
const JOUR = /\b(lun|mar|mer|jeu|ven|sam|dim)\./;
// Un nœud est tronqué quand son texte dépasse sa boîte ou qu’il porte des points de suspension.
const tronque = (n) => n.scrollWidth > n.clientWidth + 1 || getComputedStyle(n).textOverflow === 'ellipsis';
for (const [moteur, nav] of Object.entries({ chromium: P.chromium, webkit: P.webkit })) {
  const inst = await nav.launch();
  try {
    for (const [format, width, height] of [['telephone', 390, 844], ['tablette', 768, 1024], ['tablette-paysage', 1024, 768], ['bureau', 1280, 800]]) {
      for (const cs of ['light', 'dark']) {
        const contexte = `${moteur} ${format} ${cs}`;
        const page = await inst.newPage({ viewport: { width, height }, colorScheme: cs, hasTouch: format !== 'bureau' });
        try {
          await page.route('**/admin/api/prive/camera/liste', (r) => r.fulfill({ json: { cameras: cams } }));
          await page.route(/\/admin\/api\/prive\/camera\/(?!liste)[a-z_]+$/, (r) => r.fulfill({ contentType: 'image/svg+xml', body: svg }));
          await page.route(/\/prive\/lumieres\/aidot$/, (r) => r.fulfill({ json: { appareils: [
            { id: 'a1', nom: 'Lampe de la salle de séjour et du coin repas', piece: 'Salle de séjour et coin repas', pieceFournisseur: 'Séjour', piecePersonnalisee: true, adresseRenseignee: true },
            { id: 'a2', nom: 'Lampe 2', piece: 'Cuisine', adresseRenseignee: false }],
          groupes: [{ slug: 'g', nom: 'Groupe de la salle de séjour', piece: 'Séjour', membres: ['a1', 'a2'] }] } }));
          await page.context().addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
          await page.goto(origine + '/recette');
          await page.evaluate(async (cs) => {
            document.body.classList.toggle('sombre', cs === 'dark');
            const { ouvrirMaison } = await import('/app/modules/maison/maison.js');
            await ouvrirMaison({});
          }, cs);
          await page.locator('.maison-piece h2').first().waitFor();
          const mesure = () => page.evaluate((fonction) => {
            const estTronque = new Function('n', 'return (' + fonction + ')(n)');
            const c = document.querySelector('.maison-contenu');
            const noeuds = [...document.querySelectorAll('.maison-piece h2, .maison-piece h2 span, .maison-tuile-texte *, .maison-pastille, .maison-puce *, .maison-camera .camera > header span')];
            return { defile: c.scrollHeight - c.clientHeight, large: c.scrollWidth - c.clientWidth,
              tronques: noeuds.filter((n) => n.checkVisibility() && estTronque(n)).map((n) => n.textContent.trim().slice(0, 40)) };
          }, tronque.toString());
          const verifier = (nom, m, defilementPermis) => {
            assert.equal(m.large, 0, `${contexte} ${nom} déborde en largeur`);
            assert.deepEqual(m.tronques, [], `${contexte} ${nom} : texte tronqué`);
            if (!defilementPermis) assert.equal(m.defile, 0, `${contexte} ${nom} défile de ${m.defile} px`);
          };
          // Pièces : noms entiers, y compris les plus longs. Le téléphone peut défiler.
          const noms = await page.locator('.maison-piece h2').allInnerTexts();
          assert.ok(noms.includes('Salle de séjour et coin repas'), `${contexte} : nom de pièce absent (${noms})`);
          verifier('Maison', await mesure(), format === 'telephone');
          assert.match(await page.locator('.maison-puce[data-puce=energie]').innerText(), JOUR, `${contexte} : jour de la puce non nommé`);
          // Caméras : tout tient sur un écran dès la tablette ; le nom entier de chaque caméra reste lisible.
          await page.getByRole('tab', { name: 'Caméras' }).click();
          await page.locator('.maison-camera .carte').nth(3).waitFor();
          verifier('Caméras', await mesure(), format === 'telephone');
          // Électricité : le bilan nomme chaque jour de la semaine, comme les relevés hebdomadaires.
          await page.getByRole('tab', { name: 'Électricité' }).click();
          await page.locator('.energie-figure').first().waitFor();
          verifier('Électricité', await mesure(), format === 'telephone');
          await page.locator('.energie-avance').click();
          await page.getByRole('button', { name: 'Semaine', exact: true }).click();
          const axe = await page.locator('.energie-panneau .energie-axe span').allInnerTexts();
          assert.equal(axe.length, 7, `${contexte} : l’axe de la semaine doit nommer ses sept jours (${axe})`);
          assert.ok(axe.every((j) => /^(lun|mar|mer|jeu|ven|sam|dim)\.$/.test(j)), `${contexte} : jours non nommés (${axe})`);
          await page.locator('.energie-panneau .energie-valeurs li').first().waitFor({ state: 'attached' });
          assert.match(await page.locator('.energie-panneau .energie-valeurs li').first().textContent(), /^(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) \d/, `${contexte} : date détaillée sans nom de jour`);
          // Réglages : un seul « Enregistrer », aucun texte tronqué.
          await page.getByRole('tab', { name: 'Maison' }).click();
          await page.getByRole('button', { name: 'Réglages de Maison' }).click();
          await page.locator('.maison-feuille[open] .maison-enregistrer').waitFor();
          await page.locator('.maison-feuille[open] details').first().waitFor({ state: 'attached' });
          const reglages = await page.evaluate((fonction) => {
            const estTronque = new Function('n', 'return (' + fonction + ')(n)');
            const f = document.querySelector('.maison-feuille[open]');
            return {
              enregistrer: [...f.querySelectorAll('button, input[type=submit]')].filter((b) => b.checkVisibility() && /enregistr|sauvegard|appliquer|valider/i.test(b.textContent + b.value)).map((b) => b.textContent.trim()),
              tronques: [...f.querySelectorAll('*')].filter((n) => n.checkVisibility() && n.children.length === 0 && n.tagName !== 'INPUT' && estTronque(n)).map((n) => n.textContent.slice(0, 40)),
              large: f.querySelector('.maison-feuille-corps').scrollWidth - f.querySelector('.maison-feuille-corps').clientWidth,
            };
          }, tronque.toString());
          assert.deepEqual(reglages.enregistrer, ['Enregistrer'], `${contexte} : un seul bouton Enregistrer attendu`);
          assert.deepEqual(reglages.tronques, [], `${contexte} réglages : texte tronqué`);
          assert.equal(reglages.large, 0, `${contexte} réglages : débordement`);
        } finally { await page.close(); }
      }
    }
  } finally { await inst.close(); }
}
await rm(dossier, { recursive: true, force: true });
console.log('Maison : jours nommés, noms entiers, sans défilement et un seul Enregistrer en Chromium et WebKit.');
process.exit(0);
