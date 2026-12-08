// Recette #743 : recherche universelle (⌘K / Ctrl+K, bouton tactile, motif combobox/listbox, contenus des apps).
// Chromium et WebKit (Safari), téléphone / tablette / bureau, clair et sombre, avec et sans session.
// Usage : PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs [CHROMIUM_BIN=…] [MOTEUR=chromium|webkit] [CAPTURES=/dossier/hors/depot]
//   node test/recherche-universelle-rendu.mjs
// Sans Playwright, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { creerApplication } from './serveur-fixture.mjs';

process.on('unhandledRejection', (e) => { console.error(e); process.exitCode = 1; });
if (!process.env.PLAYWRIGHT_MODULE) {
  if (process.env.RECETTE_SANS_NAVIGATEUR === '1') {
    console.log('IGNORÉE · Recherche universelle : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié.');
    process.exit(77);
  }
  console.error('ÉCHEC · Recherche universelle : navigateur introuvable. Définir PLAYWRIGHT_MODULE (ou RECETTE_SANS_NAVIGATEUR=1).');
  process.exit(1);
}
const playwright = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const { chromium, webkit } = playwright.chromium ? playwright : playwright.default;

const FORMATS = [['telephone', { width: 390, height: 844 }, true], ['tablette', { width: 1024, height: 1366 }, true], ['bureau', { width: 1366, height: 900 }, false]];
const dossier = await mkdtemp(join(tmpdir(), 'iportail-recherche-universelle-'));
const app = creerApplication({ role: 'tout', dossierDonnees: dossier, env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
let navigateur;
const actif = (page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);

try {
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();
  for (const [nomMoteur, moteur] of [['chromium', chromium], ['webkit', webkit]]) {
    if (process.env.MOTEUR && process.env.MOTEUR !== nomMoteur) continue;
    navigateur = await moteur.launch(nomMoteur === 'chromium' && process.env.CHROMIUM_BIN ? { executablePath: process.env.CHROMIUM_BIN } : {});
    for (const [format, viewport, tactile] of FORMATS) {
      for (const theme of ['light', 'dark']) {
        for (const avecSession of [true, false]) {
          if (!avecSession && (theme === 'dark' || format !== 'bureau')) continue;
          const cas = `${nomMoteur} ${format} ${theme} ${avecSession ? 'session' : 'sans session'}`;
          const contexte = await navigateur.newContext({ viewport, hasTouch: tactile, locale: 'fr-FR', colorScheme: theme });
          try {
            if (avecSession) await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
            const page = await contexte.newPage();
            page.setDefaultTimeout(8000);
            const appelsContenus = [];
            page.on('request', (r) => { if (/\/api\/(prive\/)?recherche/.test(r.url())) appelsContenus.push(r.method() + ' ' + r.url()); });
            await page.goto(origine + '/');
            await page.waitForFunction(() => document.body.classList.contains('pret'));
            const dialogue = page.getByRole('dialog', { name: 'Recherche rapide' });
            const champ = dialogue.getByRole('combobox');
            const ouvrirPar = async (declencher) => {
              await page.waitForFunction(() => document.getElementById('connexion')?.hidden && !document.querySelector('dialog[open]'));
              for (let essai = 0; essai < 3; essai++) {
                await declencher();
                if (await dialogue.waitFor({ timeout: 2000 }).then(() => true, () => false)) return;
              }
              throw new Error(cas + ' : recherche jamais ouverte');
            };
            // 1. Ouverture : bouton visible (tactile), Ctrl+K puis Meta+K au clavier.
            const bouton = page.locator('#ouvrir-recherche');
            assert.ok(await bouton.isVisible(), cas + ' : bouton de recherche visible');
            const boite = await bouton.boundingBox();
            // Le bouton fait 30 px (zone tactile de 44 px par ::after) et la page est réduite à l’échelle sur téléphone.
            assert.ok(boite.width >= 20 && boite.height >= 20, cas + ' : bouton visible et assez grand ' + JSON.stringify(boite));
            if (tactile) await ouvrirPar(() => bouton.tap());
            else {
              await bouton.focus();
              await ouvrirPar(() => page.keyboard.press('Control+k'));
              await page.keyboard.press('Escape');
              await dialogue.waitFor({ state: 'hidden' });
              assert.equal(await actif(page), 'ouvrir-recherche', cas + ' : focus rendu après Échap');
              await ouvrirPar(() => page.keyboard.press('Meta+k'));
            }
            // 2. Rôles : combobox + listbox, option active désignée par aria-activedescendant.
            assert.equal(await champ.getAttribute('aria-autocomplete'), 'list');
            assert.equal(await champ.getAttribute('aria-controls'), 'recherche-liste');
            assert.equal(await dialogue.locator('#recherche-liste').getAttribute('role'), 'listbox');
            // 3. Saisie : apps/réglages locaux, contenu des apps par GET, annonce du nombre.
            await champ.fill('ciel');
            const article = dialogue.getByRole('option', { name: /ciel d’automne/i });
            await article.waitFor();
            assert.equal(await dialogue.locator('.recherche-statut').textContent(), '', cas + ' : pas de « Aucun résultat » quand un article est trouvé');
            assert.equal(await article.getAttribute('target'), '_blank');
            assert.match(await article.getAttribute('rel'), /noopener/);
            assert.ok(appelsContenus.length >= 1 && appelsContenus.every((a) => a.startsWith('GET ')), cas + ' : lecture en GET');
            await page.waitForFunction(() => /^\d+ résultats?$/.test(document.querySelector('.recherche-annonce')?.textContent ?? ''));
            const nombreAnnonce = Number((await dialogue.locator('.recherche-annonce').textContent()).match(/\d+/)[0]);
            const nombreOptions = await dialogue.locator('[role=option]:not(.recherche-plus):not(.recherche-plus-resultats)').count();
            assert.equal(nombreAnnonce, nombreOptions, cas + ' : le nombre annoncé correspond aux options');
            // 3 bis. Contenus privés : la route privée n’est appelée qu’avec une vraie session ; réponse fictive d’un service suivi.
            const appelsPrives = [];
            page.on('request', (r) => { if (r.url().includes('/admin/api/prive/recherche')) appelsPrives.push(r.method()); });
            await page.route('**/admin/api/prive/recherche*', (route) => route.fulfill({ contentType: 'application/json',
              body: JSON.stringify({ resultats: [{ module: 'serveur', type: 'Service', titre: 'Plex', detail: 'Disponible', lien: null, cible: 'plex' }] }) }));
            await champ.fill('plex');
            if (avecSession) {
              const service = dialogue.getByRole('option', { name: /Plex.*Service/ });
              await service.waitFor();
              assert.deepEqual(appelsPrives.filter((m) => m !== 'GET'), [], cas + ' : route privée en GET seulement');
              assert.match(await dialogue.locator('[role=group][aria-label=Services]').textContent(), /Disponible/);
              await page.unroute('**/admin/api/prive/recherche*');
              await champ.fill('ciel');
              await article.waitFor();
            } else {
              await page.waitForTimeout(500);
              assert.equal(appelsPrives.length, 0, cas + ' : aucun appel à la route privée sans session');
              assert.equal(await dialogue.getByRole('option', { name: /Service/ }).count(), 0, cas + ' : aucun service sans session');
            }
            // 4. Clavier : flèches (focus dans le champ), Échap, retour du focus.
            await champ.fill('a');
            const options = dialogue.getByRole('option');
            const total = await options.count();
            assert.ok(total >= 2, cas + ' : au moins deux options pour « a »');
            const idActif = () => champ.getAttribute('aria-activedescendant');
            const premier = await idActif();
            assert.equal(await dialogue.locator('#' + premier).getAttribute('aria-selected'), 'true');
            await page.keyboard.press('ArrowDown');
            const second = await idActif();
            assert.notEqual(second, premier, cas + ' : ArrowDown change l’option active');
            assert.equal(await dialogue.locator('#' + premier).getAttribute('aria-selected'), 'false');
            await page.keyboard.press('ArrowUp');
            assert.equal(await idActif(), premier);
            assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'combobox', cas + ' : le focus reste dans le champ');
            // 5. Sans session : aucun réglage ni élément privé.
            if (!avecSession) {
              await champ.fill('reglages');
              await page.waitForTimeout(400);
              assert.equal(await dialogue.getByRole('option', { name: /Compte et sécurité|Général/ }).count(), 0, cas + ' : pas de réglages sans session');
            }
            if (process.env.CAPTURES && avecSession) {
              await champ.fill('ciel');
              await article.waitFor();
              await page.screenshot({ path: join(process.env.CAPTURES, `recherche-${nomMoteur}-${format}-${theme}.png`) });
            }
            // 6. Échap ferme et rend le focus.
            await page.keyboard.press('Escape');
            await dialogue.waitFor({ state: 'hidden' });
            assert.equal(await actif(page), 'ouvrir-recherche', cas + ' : focus rendu à la fermeture');
            console.log('OK · ' + cas);
          } finally { await contexte.close(); }
        }
      }
    }
    await navigateur.close();
    navigateur = undefined;
  }
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await navigateur?.close();
  await new Promise((ok) => app.admin.close(ok));
  await app.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
