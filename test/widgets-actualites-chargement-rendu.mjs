import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';
import { creerApplication } from './serveur-fixture.mjs';
import { creerReponsesWidgetsEditoriaux } from './exemples/widgets-sources-editoriales.mjs';

const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const colorScheme = process.env.IPORTAIL_THEME ?? 'light';
const viewport = { width: Number(process.env.IPORTAIL_LARGEUR ?? 390), height: Number(process.env.IPORTAIL_HAUTEUR ?? 844) };
const { playwright } = await exigerNavigateur('Chargement Actualités', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-actu-attente-'));
const motDePasse = 'mot-de-passe-fixture';
const chemins = ['/api/actualites', '/admin/api/prive/actualites'];
const date = new Date('2026-12-04T12:00:00Z');
// L’ancien Petit est migré en Moyen. Le rendu direct 2 × 2 reste couvert dans widgets-actualites-chargement.test.js.
const formats = [{ nom: 'Petit migré', w: 2, h: 2 }, { nom: 'Moyen', w: 4, h: 2 }];
let application, navigateur, code;
try {
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify({
    widgets: {
      horloge: { type: 'horloge', label: 'Horloge', config: {} },
      'actu-0': { type: 'actualites', label: 'Actualités', config: {} },
      'actu-1': { type: 'actualites', label: 'Actualités', config: {} },
    },
    pages: [{ id: 'page-1', elements: [{ type: 'widget', id: 'horloge', col: 0, lig: 0, w: 2, h: 2 }] }, ...formats.map(({ w, h }, i) => ({
      id: 'page-' + (i + 2), prive: true, elements: [{ type: 'widget', id: 'actu-' + i, col: 0, lig: 0, w, h }],
    }))],
  }));
  application = creerApplication({
    dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
  });
  assert.equal((await application.auth.installer(code, motDePasse, 'fixture-actualites')).ok, true);
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  navigateur = await playwright[moteur].launch({ args: moteur === 'chromium' ? argumentsChromium() : [] });

  for (const [i, { nom }] of formats.entries()) {
    for (const surface of i === 0 ? ['accueil'] : ['accueil', 'galerie']) {
      const page = await navigateur.newPage({ viewport, colorScheme, reducedMotion: 'reduce', serviceWorkers: 'block' });
      try {
        await page.clock.install({ time: date });
        const requetes = [];
        const debloquer = new AbortController();
        // Une réponse reste en vol jusqu'à la commande de la recette, indépendamment de la vitesse du Mac.
        await page.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (url.origin !== origine) return route.abort();
          if (!chemins.includes(url.pathname)) {
            if (/^\/(?:admin\/api\/prive\/|api\/(?:meteo|vitrine|sorties|medias))/.test(url.pathname)) {
              return route.fulfill({ status: 503, json: { erreur: 'Source fictive hors scénario' } });
            }
            return route.continue();
          }
          if (debloquer.signal.aborted) return route.abort().catch(() => {});
          const choix = await new Promise(resolve => {
            const annuler = () => resolve('annulation');
            debloquer.signal.addEventListener('abort', annuler, { once: true });
            requetes.push(phase => {
              debloquer.signal.removeEventListener('abort', annuler);
              resolve(phase);
            });
          });
          if (choix === 'annulation') return route.abort().catch(() => {});
          const reponse = creerReponsesWidgetsEditoriaux({
            maintenant: date.getTime(), panne: choix === 'panne', reprise: choix === 'reprise',
          })(url, 'GET');
          await route.fulfill({
            ...reponse, headers: { ...reponse.headers, 'X-Releve-Age': '180', 'X-Releve-Cycle': '120' },
          });
        });
        try {
          await page.goto(origine);
          await page.evaluate(async motDePasse => {
            const connexion = await fetch('/admin/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ utilisateur: 'fixture-actualites', motDePasse }) });
            if (!connexion.ok) throw new Error('Connexion fictive refusée');
            sessionStorage.setItem('nexus-privees', '1');
          }, motDePasse);
          await page.reload();
          await page.locator('body.session-ouverte').waitFor();
          await page.locator(colorScheme === 'dark' ? 'body.sombre' : 'body:not(.sombre)').waitFor();
          let carte, erreur, commande;
          if (surface === 'accueil') {
            const section = page.locator(`#pages [data-page-id="page-${i + 2}"].privee`);
            const cible = await section.getAttribute('data-p');
            await page.locator(`#points [data-page-cible="${cible}"]`).click();
            carte = section.locator(`.carte[data-id="actu-${i}"]`);
            erreur = carte.getByText('Actualités indisponibles', { exact: true });
            commande = carte.getByRole('button', { name: 'Ouvrir l’app Actualités' });
          } else {
            await page.locator('#cadenas').click();
            await page.locator('.menu-pinceau').click();
            await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
            const panneau = page.locator('#panneau');
            await panneau.locator('.galerie-ligne').filter({ hasText: 'Actualités' }).click();
            const slide = panneau.locator('.galerie-slide[aria-hidden="false"]');
            await panneau.getByRole('button', { name: 'Taille Moyen', exact: true }).waitFor();
            await slide.and(panneau.locator(`[aria-label*="· ${nom} ·"]`)).waitFor();
            carte = slide.locator('.galerie-widget-apercu > .carte.actu');
            erreur = slide.locator('.galerie-etat-source');
            commande = panneau.getByRole('button', { name: 'Fermer' });
          }
          await carte.locator('.actu-liste[aria-busy="true"]').waitFor();
          await carte.and(page.locator('.actu-moyen')).waitFor();
          assert.equal(await carte.locator('.actu-attente').count(), 3);
          assert.equal(await carte.locator('.actu-attente :is(a, button, [tabindex])').count(), 0);
          await commande.focus();
          const focus = () => commande.evaluate(element => element === document.activeElement);
          assert.equal(await focus(), true);
          await page.keyboard.press('Tab');
          assert.equal(await focus(), false);
          if (moteur === 'chromium') await page.keyboard.press('Shift+Tab');
          else await commande.focus();
          assert.equal(await focus(), true);
          const mesure = () => carte.evaluate(element => {
            const cadre = element.getBoundingClientRect();
            const boite = noeud => {
              const { x, y, width, height } = noeud.getBoundingClientRect();
              return [x - cadre.x, y - cadre.y, width, height];
            };
            return { cadre: boite(element), titre: boite(element.querySelector('h3')),
              liste: boite(element.querySelector('.actu-liste')), lignes: [...element.querySelectorAll('.actu-lien')].map(boite) };
          });
          const attendreLecture = async nombre => {
            for (let i = 0; i < 80 && requetes.length < nombre; i++) await new Promise(resolve => setTimeout(resolve, 50));
            assert.equal(requetes.length, nombre);
          };
          await attendreLecture(1);
          assert.equal(await carte.locator('.actu-attente').evaluateAll(lignes =>
            lignes.every(ligne => ligne.getAnimations({ subtree: true }).length === 0)), true);
          const attente = await mesure();
          requetes[0]('panne');
          await erreur.waitFor();
          assert.equal(await carte.locator('.actu-attente').count(), 0);
          assert.equal(await focus(), true);
          const panne = await mesure();
          await page.clock.fastForward(241_000);
          await attendreLecture(2);
          requetes[1]('reprise');
          await carte.locator('.actu-titre').first().filter({ hasText: /^Retour de collecte/ }).waitFor();
          await erreur.waitFor({ state: 'hidden' });
          assert.equal(await focus(), true);
          const reprise = await mesure();
          const deplacements = Object.fromEntries(['cadre', 'titre', 'liste'].map(zone => [
            zone, reprise[zone].map((valeur, n) => valeur - attente[zone][n]),
          ]));
          console.log(JSON.stringify({ moteur, colorScheme, viewport, surface, nom, attente, panne, reprise, deplacements }));
          for (const [zone, ecarts] of Object.entries(deplacements)) {
            assert.ok(ecarts.every(ecart => Math.abs(ecart) <= 1), zone + ' a bougé : ' + ecarts.join(', '));
          }
          // La prochaine collecte reste bloquée alors que le dernier relevé est affiché.
          await page.clock.fastForward(121_000);
          await attendreLecture(3);
          await carte.locator('.actu-titre').first().filter({ hasText: /^Retour de collecte/ }).waitFor();
          assert.equal(await carte.locator('.actu-attente').count(), 0);
          assert.equal(await focus(), true);
          requetes[2]('disponible');
          await carte.locator('.actu-titre').first().filter({ hasText: /^Éclairage des quais/ }).waitFor();
          assert.equal(await focus(), true);
        } finally {
          debloquer.abort();
        }
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await navigateur?.close();
  application?.admin.close();
  await rm(dossier, { recursive: true, force: true });
}
