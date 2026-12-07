// #701 : curseur de taille du texte des Réglages. Bornes, pas, clavier, toucher, valeur affichée et valeur retrouvée après
// rechargement, en clair, sombre, contraste élevé et mouvements réduits. Données fictives.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Taille du texte GH-701', { playwright: true });
const captures = process.env.RECETTE_CAPTURES;   // dossier hors du dépôt, facultatif
const dossier = await mkdtemp(join(tmpdir(), 'taille-texte-701-'));
let app;
try {
  let code;
  app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { EXIGER_2FA: '0', SUPERVISION_ACTIVE: '0' },
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; } });
  assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = `http://127.0.0.1:${app.admin.address().port}`;
  const session = app.auth.creerSession();

  for (const moteur of ['chromium', 'webkit']) {
    const navigateur = await playwright[moteur].launch(moteur === 'chromium'
      ? { executablePath: process.env.CHROMIUM_BIN || undefined, args: argumentsChromium() } : {});
    try {
      for (const [width, height] of [[390, 844], [820, 1180], [1440, 900]]) {
        const tactile = width < 1000;
        const contexte = await navigateur.newContext({ viewport: { width, height }, hasTouch: tactile });
        try {
          await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
          await contexte.route('**/*', (route) => new URL(route.request().url()).origin === origine
            ? route.continue() : route.fulfill({ json: {} }));
          const page = await contexte.newPage();
          const curseur = page.locator('#reglages[open] .taille-texte-rangee input');
          const ouvrir = async () => {
            await page.locator('body.pret.session-ouverte').waitFor();
            await page.evaluate(() => document.querySelector('dialog.nouveautes-feuille[open]')?.close());
            await page.locator('#dock [data-systeme="reglages"]').click();
            await page.locator('#reglages[open] [data-destination="accessibilite"]').first().click();
            await curseur.waitFor();
          };
          // Dans l'administration, les Réglages s'enregistrent à la fermeture de la fenêtre.
          const fermer = async () => {
            const reponse = page.waitForResponse((r) => r.url().endsWith('/admin/api/disposition') && r.request().method() === 'PUT');
            await page.locator('#reglages[open]').press('Escape');
            assert.equal((await reponse).status(), 200);
            await page.locator('#reglages[open]').waitFor({ state: 'hidden' });
          };
          const verifier = async (valeur, nom) => {
            assert.equal(await curseur.inputValue(), String(valeur));
            assert.equal(await page.locator('#reglages .taille-texte-valeur').textContent(), `${nom} · ${valeur} %`);
            assert.equal(await curseur.getAttribute('aria-valuetext'), `${nom}, ${valeur} %`);
            const progression = await curseur.evaluate((n) => Number(n.style.getPropertyValue('--taille-texte-progression')));
            assert.ok(Math.abs(progression - (valeur - 70) / 70) < 1e-9, `remplissage ${progression} pour ${valeur}`);
          };
          await page.goto(origine + '/');
          await ouvrir();
          for (const [colorScheme, contrast, reducedMotion] of [
            ['light', 'no-preference', 'no-preference'], ['dark', 'no-preference', 'no-preference'],
            ['light', 'more', 'reduce'], ['dark', 'more', 'reduce'],
          ]) {
            await page.emulateMedia({ colorScheme, contrast, reducedMotion });
            const ou = `${moteur} ${width} ${colorScheme} contraste=${contrast} mouvement=${reducedMotion}`;
            await curseur.focus();
            await curseur.press('Home');
            await verifier(70, 'Minuscule');
            await curseur.press('ArrowLeft');
            await verifier(70, 'Minuscule');
            await curseur.press('ArrowRight');
            await verifier(71, 'Minuscule');
            await curseur.press('End');
            await verifier(140, 'Accessibilité');
            await curseur.press('ArrowRight');
            await verifier(140, 'Accessibilité');
            await curseur.press('ArrowLeft');
            await verifier(139, 'Accessibilité');
            await curseur.scrollIntoViewIfNeeded();
            const boite = await curseur.boundingBox();
            assert.ok(boite.height >= 43, `${ou} : zone de saisie de ${boite.height} px`);
            const milieu = { x: boite.width / 2, y: boite.height / 2 };
            if (tactile) await curseur.tap({ position: milieu });
            else await curseur.click({ position: milieu });
            const choisi = Number(await curseur.inputValue());
            assert.ok(choisi >= 102 && choisi <= 108, `${ou} : toucher au milieu → ${choisi}`);
            await curseur.press('End');
            const rendu = await curseur.evaluate((n) => ({
              couvert: (() => { const r = n.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.bottom - 2); return e === n ? false : `${e?.tagName}.${e?.className} y=${r.top}..${r.bottom} pos=${getComputedStyle(n).position}`; })(),
              // Espace entre le bas de la valeur et le haut du contour de focus (zone tactile débordante comprise).
              espace: n.getBoundingClientRect().top - (parseFloat(getComputedStyle(n).outlineWidth) + parseFloat(getComputedStyle(n).outlineOffset))
                - n.closest('.taille-texte-controles').querySelector('output').getBoundingClientRect().bottom,
              contour: n.matches(':focus-visible') ? getComputedStyle(n).outlineStyle : 'aucun',
              debord: n.closest('.ios-detail-contenu').scrollWidth - n.closest('.ios-detail-contenu').clientWidth,
            }));
            assert.notEqual(rendu.contour, 'none', `${ou} : focus visible`);
            assert.equal(rendu.couvert, false, `${ou} : le bas du curseur est recouvert par la ligne suivante`);
            assert.ok(rendu.espace >= -0.5, `${ou} : le curseur recouvre la valeur affichée (${rendu.espace} px)`);
            assert.ok(rendu.debord <= 1, `${ou} : débordement ${rendu.debord}`);
            if (captures) await page.screenshot({ path: join(captures, `taille-texte-${moteur}-${width}-${colorScheme}-${contrast}.png`) });
            console.log(ou, 'OK');
          }
          await page.emulateMedia({ colorScheme: 'light', contrast: 'no-preference', reducedMotion: 'no-preference' });
          await curseur.press('Home');
          for (let i = 0; i < 45; i++) await curseur.press('ArrowRight');
          await verifier(115, 'Grand');
          await fermer();
          await page.reload();
          await ouvrir();
          await verifier(115, 'Grand');
          console.log(moteur, width, 'valeur retrouvée après rechargement OK');
          // Remet la valeur par défaut pour le format suivant.
          for (let i = 0; i < 15; i++) await curseur.press('ArrowLeft');
          await verifier(100, 'Standard');
          await fermer();
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  if (app?.admin.listening) { app.admin.closeAllConnections(); await new Promise((resolve) => app.admin.close(resolve)); }
  await app?.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
