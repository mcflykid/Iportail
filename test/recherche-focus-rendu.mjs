// Recette #547 : à la fermeture de la Recherche rapide, le focus revient sur l'élément qui l'a ouverte
// (bouton ou raccourci « / »), avec repli sur le bouton de recherche si cet élément a disparu. Chromium et WebKit (Safari).
// Usage : PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs [CHROMIUM_BIN=…] [MOTEUR=chromium|webkit] [FORMAT=bureau|tablette]
//   node test/recherche-focus-rendu.mjs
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
    console.log('IGNORÉE · Focus de la Recherche rapide : RECETTE_SANS_NAVIGATEUR=1, rien n’a été vérifié.');
    process.exit(77);
  }
  console.error('ÉCHEC · Focus de la Recherche rapide : navigateur introuvable. Définir PLAYWRIGHT_MODULE '
    + '(ou RECETTE_SANS_NAVIGATEUR=1 pour sauter explicitement la recette).');
  process.exit(1);
}
const playwright = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const { chromium, webkit } = playwright.chromium ? playwright : playwright.default;

const dossier = await mkdtemp(join(tmpdir(), 'iportail-recherche-focus-'));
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
    for (const [format, viewport, tactile] of [['bureau', { width: 1366, height: 900 }, false], ['tablette', { width: 1024, height: 1366 }, true]]) {
      if (process.env.FORMAT && process.env.FORMAT !== format) continue;
      const contexte = await navigateur.newContext({ viewport, hasTouch: tactile, locale: 'fr-FR' });
      try {
        await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
        const page = await contexte.newPage();
        page.setDefaultTimeout(8000);
        await page.goto(origine + '/');
        await page.waitForFunction(() => document.body.classList.contains('pret') && document.body.classList.contains('session-ouverte'));
        const recherche = page.getByRole('dialog', { name: 'Recherche rapide' });
        const bouton = page.locator('#ouvrir-recherche');
        // La recherche refuse de s’ouvrir tant que la reprise de session n’est pas finie (écran de connexion visible,
        // verrouillage, autre boîte de dialogue). On attend cette condition plutôt qu’un délai, puis on déclenche
        // explicitement et on vérifie l’ouverture ; un nouvel appui n’a lieu que si rien ne s’est ouvert.
        const etatPage = () => page.evaluate(() => ({ connexionMasquee: Boolean(document.getElementById('connexion')?.hidden),
          dialogues: [...document.querySelectorAll('dialog[open]')].map((d) => d.id || d.className || 'dialog'),
          session: document.body.classList.contains('session-ouverte'), edition: document.body.classList.contains('edition'),
          actif: document.activeElement?.id || document.activeElement?.tagName }));
        const ouvrirPar = async (declencher) => {
          await page.waitForFunction(() => document.getElementById('connexion')?.hidden && !document.querySelector('dialog[open]'));
          for (let essai = 0; essai < 3; essai++) {
            await declencher();
            const ouverte = await recherche.waitFor({ timeout: 2000 }).then(() => true, () => false);
            if (ouverte) return;
            console.log('Nouvel appui : recherche pas encore ouverte', JSON.stringify(await etatPage()));
          }
          throw new Error('Recherche rapide jamais ouverte : ' + JSON.stringify(await etatPage()));
        };
        const contexteMessage = (cas) => `${nomMoteur} ${format} · ${cas}`;
        const fermerPar = async (moyen) => {
          await page.keyboard.type('Guide');
          if (moyen === 'Échap') await page.keyboard.press('Escape');
          else if (tactile) await page.touchscreen.tap(4, viewport.height - 4);
          else await page.mouse.click(4, viewport.height - 4);
          await recherche.waitFor({ state: 'hidden' });
        };
        if (!tactile) {
          for (const moyen of ['Échap', 'clic à l’extérieur']) {
            await ouvrirPar(async () => { await bouton.focus(); await page.keyboard.press('/'); });
            await fermerPar(moyen);
            assert.equal(await actif(page), 'ouvrir-recherche', contexteMessage('raccourci « / », fermeture par ' + moyen));
            await ouvrirPar(async () => { await bouton.focus(); await page.keyboard.press('Enter'); });
            await fermerPar(moyen);
            assert.equal(await actif(page), 'ouvrir-recherche', contexteMessage('bouton au clavier, fermeture par ' + moyen));
          }
          // L'élément d'ouverture disparaît pendant la recherche : repli sur le bouton de recherche, jamais sur la page.
          await page.evaluate(() => {
            const temporaire = Object.assign(document.createElement('button'), { id: 'ouverture-temporaire', textContent: 'Ouverture fictive' });
            document.querySelector('#ecran').append(temporaire);
            temporaire.focus();
          });
          await ouvrirPar(async () => {
            await page.evaluate(() => document.querySelector('#ouverture-temporaire').focus());
            await page.keyboard.press('/');
          });
          await page.evaluate(() => document.querySelector('#ouverture-temporaire').remove());
          await page.keyboard.press('Escape');
          await recherche.waitFor({ state: 'hidden' });
          assert.equal(await actif(page), 'ouvrir-recherche', contexteMessage('élément d’ouverture disparu'));
        } else {
          await ouvrirPar(() => bouton.tap());
          await fermerPar('toucher à l’extérieur');
          assert.equal(await actif(page), 'ouvrir-recherche', contexteMessage('toucher du bouton, fermeture par un toucher à l’extérieur'));
        }
        console.log(contexteMessage('focus rendu à chaque fermeture'));
      } finally { await contexte.close(); }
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
