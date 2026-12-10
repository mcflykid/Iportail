// Recette navigateur des jaquettes de l’app Musique, sur un faux serveur Plex de 700 artistes sans album :
// PLAYWRIGHT_MODULE=/chemin/vers/@playwright/test/index.mjs [MOTEURS=chromium|webkit] node modules/musique/tests/jaquettes-rendu.mjs
// Safari ignore loading="lazy" dans une liste qui défile : l’app demandait des centaines de jaquettes d’un coup, saturait les
// connexions du navigateur et laissait un artiste sans album bloqué sur « Lecture des albums… ». Vérifie, connecté puis en
// visiteur : peu de jaquettes à l’ouverture, jamais plus de 4 chez Plex à la fois, la suite au défilement, et les crédits
// sans attente. En visiteur, un défilement lent de toute la liste ne prend jamais plus de 400 jaquettes : le plafond public
// (600 requêtes par adresse et par 10 minutes) laisse toujours de quoi ouvrir un artiste et écouter. Données fictives seulement.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
import { demarrerPlexFictif, JETON } from './plex-fictif.mjs';

const { playwright: PLAYWRIGHT } = await exigerNavigateur('Musique (jaquettes)', { playwright: true });
const { chromium, webkit } = PLAYWRIGHT;
const plex = await demarrerPlexFictif({ nombreux: 700, delaiImage: 200 });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-musique-jaquettes-'));
let code;
const application = creerApplication({ dossierDonnees: dossier, modulesActifs: ['musique'],
  env: { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0', PLEX_URL: plex.url, PLEX_TOKEN: JETON },
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  // Les visiteurs des deux moteurs partagent l’adresse 127.0.0.1 : le long défilement n’est fait qu’une fois.
  let budgetVerifie = false;
  const moteurs = process.env.MOTEURS === 'chromium' ? [chromium] : process.env.MOTEURS === 'webkit' ? [webkit] : [chromium, webkit];
  for (const moteur of moteurs) {
    const navigateur = await moteur.launch();
    try {
      for (const visiteur of [false, true]) {
        const etiquette = `${moteur.name()} ${visiteur ? 'visiteur' : 'connecté'}`;
        const contexte = await navigateur.newContext({ viewport: { width: 1194, height: 834 } });
        try {
          if (!visiteur) await contexte.addCookies([{ name: application.auth.nomCookie, value: application.auth.creerSession().jeton, url: origine, httpOnly: true }]);
          await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
          const page = await contexte.newPage();
          const erreurs = [];
          page.on('pageerror', (e) => erreurs.push(e.message));
          let demandees = 0;
          let refus = 0;
          page.on('request', (r) => { if (r.url().includes('/images/')) demandees++; });
          page.on('response', (r) => { if (r.status() === 429) refus++; });
          await page.goto(origine + (visiteur ? '/' : '/admin/'));
          const fenetre = page.locator('.musique-fenetre[open]');
          await page.waitForFunction(() => document.readyState === 'complete');
          for (let essai = 0; essai < 40 && !(await fenetre.count()); essai++) {
            await page.evaluate(() => dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'musique' } })));
            await page.waitForTimeout(500);
          }
          await fenetre.locator('.mus-artistes > li > button').nth(700).waitFor();
          await page.waitForTimeout(2500);
          const ouverture = demandees;
          assert.ok(ouverture > 0 && ouverture < 80, `${etiquette} : ${ouverture} jaquettes demandées à l’ouverture`);
          // Une fiche avec une compilation et un titre répond sans attendre les jaquettes.
          const debut = Date.now();
          await fenetre.getByRole('button', { name: 'Ensemble Témoin' }).click();
          await fenetre.getByRole('heading', { name: 'Apparaît dans' }).waitFor({ timeout: 5000 });
          await fenetre.locator('.mus-titres-artiste').getByRole('button', { name: /Coda imaginaire/ }).waitFor({ timeout: 5000 });
          const attente = Date.now() - debut;
          // Défilement jusqu’au bas de la liste : les jaquettes devenues visibles arrivent à leur tour.
          await fenetre.locator('.mus-artistes > li').last().scrollIntoViewIfNeeded();
          await page.waitForFunction(() => {
            const liste = document.querySelector('.musique-fenetre[open] .mus-artistes');
            const bas = liste.getBoundingClientRect().bottom;
            const img = [...liste.querySelectorAll('img')].findLast((i) => i.getBoundingClientRect().top < bas);
            return img?.complete && img.naturalWidth > 0;
          }, null, { timeout: 10_000 });
          assert.ok(demandees < 200, `${etiquette} : ${demandees} jaquettes après défilement`);
          assert.ok(plex.images.maximum <= 4, `${etiquette} : ${plex.images.maximum} jaquettes simultanées chez Plex`);
          let budget = '';
          if (visiteur && !budgetVerifie) {
            budgetVerifie = true;
            // Lecture lente de toute la liste, du haut vers le bas : chaque écran reste affiché le temps de ses jaquettes.
            const liste = fenetre.locator('.mus-artistes');
            await liste.evaluate((l) => { l.scrollTop = 0; });
            while (!(await liste.evaluate((l) => { l.scrollBy(0, l.clientHeight); return l.scrollTop + l.clientHeight >= l.scrollHeight - 2; }))) {
              await page.waitForTimeout(800);
            }
            await page.waitForTimeout(1500);
            assert.ok(demandees >= 380 && demandees <= 400, `${etiquette} : ${demandees} jaquettes pour toute la liste (budget de 400)`);
            assert.equal(refus, 0, `${etiquette} : requêtes publiques refusées après un long défilement`);
            // Le plafond public n’est pas atteint : ouvrir un artiste répond encore aussitôt.
            await fenetre.getByRole('button', { name: 'Les Lucioles Fictives' }).click();
            await fenetre.locator('.mus-titres button').first().waitFor({ timeout: 5000 });
            budget = `, ${demandees} pour toute la liste sans refus`;
          }
          assert.deepEqual(erreurs, [], `${etiquette} : erreurs de page`);
          console.log(`ok ${etiquette} : ${ouverture} jaquettes à l’ouverture, ${demandees} après défilement, fiche artiste en ${attente} ms${budget}`);
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  application.admin.close();
  await application.arreterModules?.();
  await plex.arreter();
  await rm(dossier, { recursive: true, force: true });
}
