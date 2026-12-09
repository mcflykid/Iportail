// Recette de régression de l’écran verrouillé sur données fictives.
// Usage : PLAYWRIGHT_MODULE=/chemin/index.mjs node test/ecran-verrouille-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright: { chromium, webkit } } = await exigerNavigateur('Widgets de l’écran verrouillé', { playwright: true });
const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-59-verrou-'));
// Catalogue déjà enregistré : toutes les apps restent actives (un volume neuf n’active que le cœur, sans Calendrier).
await writeFile(join(dossierDonnees, 'modules-catalogue.json'), JSON.stringify({ version: 1, rev: 0, installes: [], desactives: [], migrations: [] }));
let code;
const application = creerApplication({ role: 'unique', dossierDonnees, env: { EXIGER_2FA: '0' }, sources: {}, sourcesPrivees: { lire: async () => ({}) },
  journal(t) { code ??= /15 minutes\) : (\S+)/.exec(t)?.[1]; } });
const demain = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const METEO = { ville: 'Ville fictive', temperature: 9.4, code: 3, jour: true, min: 4, max: 11, heures: [], jours: [] };
const SORTIES = { demo: false, elements: [{ date: demain, heure: '10:00', titre: 'Brocante fictive', detail: '', type: 'sortie' }] };
const NOTIFS = { entrees: [
  { id: 1, titre: 'Alerte fictive très privée', detail: 'Détail privé', date: Date.now() - 60_000, lu: false, gravite: 'info', source: 'portail' },
  { id: 2, titre: 'Deuxième alerte privée', detail: 'Autre détail', date: Date.now() - 90_000, lu: false, gravite: 'info', source: 'portail' }] };
const resultats = [];

try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  application.admin.listen(0, '127.0.0.1'); await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  const etat = async (page) => (await page.request.get(origine + '/admin/api/etat')).json();
  const dispositionPrivee = (page) => page.request.get(origine + '/admin/api/disposition');
  const cheminOuvrir = '**/admin/api/prive/securite/deverrouiller';

  async function contexte(navigateur, options) {
    const ctx = await navigateur.newContext({ reducedMotion: 'reduce', ...options });
    await ctx.addCookies([{ name: application.auth.nomCookie, value: application.auth.creerSession().jeton, url: origine, httpOnly: true }]);
    await ctx.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origine) return route.abort();
      if (url.pathname === '/api/actualites') return route.fulfill({ json: { elements: [{ titre: 'Une actualité publique fictive' }] } });
      if (url.pathname === '/api/meteo') return route.fulfill({ json: METEO });
      if (url.pathname === '/api/widget/sorties') return route.fulfill({ json: SORTIES });
      if (url.pathname === '/admin/api/prive/notifications/non-lues') {
        const response = await route.fetch();
        return response.ok() ? route.fulfill({ response, json: { nonLues: 2 } }) : route.fulfill({ response });
      }
      if (url.pathname === '/admin/api/prive/notifications/centre' && route.request().method() === 'GET') return route.fulfill({ json: NOTIFS });
      if (url.pathname === '/admin/api/prive/conteneurs') return route.fulfill({ json: { elements: [] } });
      return route.continue();
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const erreurs = [];
    page.on('pageerror', (e) => erreurs.push(String(e)));
    await page.goto(origine);
    await page.locator('#bouton-centre-controle:not([hidden])').waitFor();
    await page.getByRole('button', { name: /Centre de notifications.*2 non lues/ }).waitFor();
    assert.equal(await page.locator('#bouton-notifications .badge-notifications').count(), 0);
    return { ctx, page, erreurs };
  }
  const verrou = (page) => page.locator('#ecran-verrouille[open]');
  async function verifierEcran(page, nom) {
    await verrou(page).waitFor();
    await page.locator('#ecran-verrouille .ev-widget').nth(1).waitFor();
    await verrou(page).getByText('2 notifications', { exact: true }).waitFor();
    const texte = await verrou(page).innerText();
    assert.match(texte, /Verrouillé/);
    assert.match(texte, /2 notifications/, nom + ' : nombre de notifications');
    assert.doesNotMatch(texte, /Alerte fictive|Détail privé|Deuxième alerte/, nom + ' : aucun contenu de notification');
    assert.match(texte, /9°/); assert.match(texte, /Brocante fictive/);
    // Opaque : en neuf points de l'écran, rien d'autre que l'écran verrouillé n'est atteignable.
    const dehors = await page.evaluate(() => {
      const d = document.getElementById('ecran-verrouille'), w = innerWidth, h = innerHeight, sorties = [];
      for (const fx of [.05, .5, .95]) for (const fy of [.05, .5, .95]) { const n = document.elementFromPoint(w * fx, h * fy); if (!d.contains(n)) sorties.push(n?.id || n?.tagName); }
      return sorties;
    });
    assert.deepEqual(dehors, [], nom + ' : le portail transparaît');
    // Focus enfermé : plusieurs Tab restent dans l'écran verrouillé.
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => document.getElementById('ecran-verrouille').contains(document.activeElement) || document.activeElement === document.body), nom + ' : focus sorti');
    }
    // Aucun défilement (tablette et bureau).
    const deborde = await page.evaluate(() => { const d = document.getElementById('ecran-verrouille'); return d.scrollHeight - d.clientHeight; });
    assert.ok(deborde <= 1, nom + ` : ${deborde} px de trop`);
  }

  for (const [moteur, liste] of [[chromium, [
    ['bureau-clair', { viewport: { width: 1440, height: 900 }, colorScheme: 'light' }],
    ['bureau-sombre', { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }],
    ['ipad-paysage-clair', { viewport: { width: 1194, height: 834 }, isMobile: true, hasTouch: true, colorScheme: 'light' }],
    ['ipad-portrait-sombre', { viewport: { width: 834, height: 1194 }, isMobile: true, hasTouch: true, colorScheme: 'dark' }],
    ['telephone-sombre', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' }],
  ]], [webkit, [
    ['webkit-bureau-clair', { viewport: { width: 1440, height: 900 }, colorScheme: 'light' }],
    ['webkit-ipad-sombre', { viewport: { width: 1194, height: 834 }, hasTouch: true, colorScheme: 'dark' }],
    ['webkit-telephone-clair', { viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'light' }],
  ]]]) {
    const navigateur = await moteur.launch(moteur === chromium ? { args: argumentsChromium() } : {});
    try {
      for (const [nom, options] of liste) {
        const { ctx, page, erreurs } = await contexte(navigateur, options);
        const tactile = Boolean(options.hasTouch);
        // Déclenchement : tuile Verrouiller du Centre de contrôle (bureau) ou touche V.
        if (nom.includes('bureau')) {
          await page.locator('#bouton-centre-controle').click();
          await page.locator('#centre-controle [data-tuile="verrou"]').click();
        } else await page.locator('body').press('v');
        await verrou(page).waitFor();
        await page.waitForFunction(() => document.activeElement?.textContent === 'Ouvrir');
        await verifierEcran(page, nom);
        const ev = verrou(page);
        assert.equal((await etat(page)).verrouillee, true);
        assert.equal((await dispositionPrivee(page)).status(), 423);
        const personnaliser = ev.getByRole('button', { name: 'Personnaliser' });
        if (tactile) {
          await ev.locator('.ev-heure').evaluate((n) => {
            const e = new Event('touchstart', { bubbles: true });
            Object.defineProperty(e, 'touches', { value: [{ clientX: 120, clientY: 190 }] });
            n.dispatchEvent(e);
          });
        } else {
          await personnaliser.focus();
          await page.keyboard.press('Enter');
        }
        const choix = ev.getByRole('combobox');
        await choix.first().waitFor();
        assert.equal(await choix.count(), 5);
        await page.keyboard.press('Tab');
        assert.equal(await choix.nth(1).evaluate((n) => n === document.activeElement), true);
        await page.keyboard.press('Shift+Tab');
        assert.equal(await choix.first().evaluate((n) => n === document.activeElement), true);
        assert.equal((await dispositionPrivee(page)).status(), 423);
        assert.deepEqual(await choix.first().locator('option').evaluateAll((opts) => opts.map((o) => o.value)),
          ['', 'meteo', 'calendrier', 'horloge', 'actualites']);
        assert.ok(await ev.evaluate((d) => d.scrollHeight - d.clientHeight <= 1));
        await choix.first().selectOption('actualites');
        await ev.getByRole('button', { name: 'Annuler' }).click();
        assert.equal(await personnaliser.evaluate((e) => e === document.activeElement), true);
        await personnaliser.click();
        assert.equal(await choix.first().inputValue(), 'meteo');
        await choix.first().selectOption('actualites');
        await choix.nth(1).selectOption('actualites');
        await choix.nth(3).selectOption('horloge');
        await choix.nth(4).selectOption('meteo');
        await ev.getByRole('button', { name: 'Terminé' }).click();
        await ev.locator('.ev-widget').nth(3).waitFor();
        await ev.locator('.ev-inline').getByText('Une actualité publique fictive').waitFor();
        assert.ok(await ev.evaluate((d) => d.scrollHeight - d.clientHeight <= 1));
        if (!tactile) {
          await page.setViewportSize({ width: 800, height: 320 });
          const ouvrir = ev.getByRole('button', { name: 'Ouvrir', exact: true });
          await ouvrir.evaluate((b) => b.scrollIntoView({ block: 'center' }));
          const atteignable = await ouvrir.evaluate((b) => {
            const r = b.getBoundingClientRect();
            const parent = b.closest('dialog');
            if (r.bottom > innerHeight) return false;
            if (parent.scrollHeight > parent.clientHeight && getComputedStyle(parent).overflowY !== 'auto') return false;
            return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          });
          assert.ok(atteignable, 'Ouvrir doit être atteignable à 800 × 320');
          await page.setViewportSize(options.viewport);
        }
        // Échap ne lève pas le verrou ; un rechargement non plus.
        await page.keyboard.press('Escape');
        assert.equal(await verrou(page).count(), 1, nom + ' : Échap a déverrouillé');
        await page.evaluate(() => sessionStorage.clear());
        await page.reload();
        await ev.waitFor();
        assert.equal((await etat(page)).verrouillee, true);
        assert.equal((await dispositionPrivee(page)).status(), 423);
        await ev.locator('.ev-widget').nth(3).waitFor();
        await ev.locator('.ev-inline').getByText('Une actualité publique fictive').waitFor();
        const titreActualites = ev.locator('.ev-widget-titre').filter({ hasText: 'Actualités' });
        const heure = ev.locator('.ev-widget-heure');
        await titreActualites.waitFor();
        const tailleTexte = (element) => parseFloat(getComputedStyle(element).fontSize);
        assert.ok(await titreActualites.evaluate(tailleTexte) < await heure.evaluate(tailleTexte),
          'le titre Actualités laisse la place aux mesures sur le verrou');
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('iportail-verrou-widgets'))),
          ['actualites', 'actualites', 'calendrier', 'horloge', 'meteo']);
        if (!tactile) {
          await personnaliser.click();
          await choix.nth(1).selectOption('');
          await ev.getByRole('button', { name: 'Terminé' }).click();
          await page.waitForFunction(() => document.querySelectorAll('.ev-widget').length === 3);
          // La rangée reste centrée sous l'heure : aucune place n'est réservée à un emplacement vide.
          const ecart = await ev.evaluate((d) => {
            const cartes = [...d.querySelectorAll('.ev-widget')].map((e) => e.getBoundingClientRect());
            const h = d.querySelector('.ev-heure').getBoundingClientRect();
            return Math.abs((cartes[0].left + cartes.at(-1).right) / 2 - (h.left + h.right) / 2);
          });
          assert.ok(ecart <= 2, nom + ` : widgets décentrés de ${ecart} px`);
        }
        if (!tactile) {
          const refuser = (route) => route.fulfill({ status: 503, json: {} });
          await page.route(cheminOuvrir, refuser);
          await ev.getByRole('button', { name: 'Ouvrir', exact: true }).click();
          await ev.getByRole('alert').getByText('Impossible d’ouvrir le portail. Réessayez.').waitFor();
          assert.equal((await dispositionPrivee(page)).status(), 423);
          await page.unroute(cheminOuvrir, refuser);
        }
        // Ouverture : glissement vers le haut au toucher, Entrée au clavier.
        if (tactile) {
          const glisser = (selecteur) => ev.locator(selecteur).evaluate((cible) => {
            const envoyer = (type, y) => {
              const evenement = new Event(type, { bubbles: true });
              const touches = [{ clientX: 200, clientY: y }];
              Object.defineProperties(evenement, {
                touches: { value: type === 'touchstart' ? touches : [] },
                changedTouches: { value: touches },
              });
              cible.dispatchEvent(evenement);
            };
            envoyer('touchstart', 700);
            envoyer('touchend', 400);
          });
          // Une fenêtre basse déborde : le même mouvement doit pouvoir défiler sans demander l'ouverture.
          const defile = await ev.evaluate((d) => {
            d.style.maxHeight = '180px';
            return d.scrollHeight > d.clientHeight;
          });
          assert.ok(defile, nom + ' : dialogue défilable');
          const ouvertures = [];
          page.on('request', (r) => { if (r.url().endsWith('/securite/deverrouiller')) ouvertures.push(r); });
          await glisser('.ev-centre');
          assert.equal((await dispositionPrivee(page)).status(), 423);
          assert.equal(ouvertures.length, 0);
          await ev.evaluate((d) => { d.style.maxHeight = ''; });
          await glisser('.ev-aide-toucher');
        } else {
          await ev.getByRole('button', { name: 'Ouvrir', exact: true }).focus();
          await page.keyboard.press('Enter');
        }
        await verrou(page).waitFor({ state: 'detached' });
        assert.equal((await etat(page)).verrouillee, false);
        assert.equal((await dispositionPrivee(page)).status(), 200);
        assert.deepEqual(erreurs, [], nom + ' : erreurs JavaScript');
        resultats.push(nom + ' : ok');
        await ctx.close();
      }
    } finally { await navigateur.close(); }
  }
  console.log(resultats.join('\n'));
} finally {
  await application.arreterModules?.();
  await new Promise((resolve) => {
    application.admin.close(resolve);
    application.admin.closeAllConnections();
  });
  await rm(dossierDonnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
