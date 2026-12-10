// Recette navigateur des sessions actives (#594) : Réglages > Compte et sécurité > Session > Sessions actives,
// sur un volume fictif avec le vrai routeur. Téléphone, tablette et bureau, en clair et sombre, Chromium et WebKit.
// PLAYWRIGHT_MODULE=/chemin/playwright CHROMIUM_BIN=/chemin/chromium node test/sessions-actives-navigateur.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Sessions actives', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-sessions-navigateur-'));
let code;
const app = creerApplication({ role: 'prive', dossierDonnees: dossier, env: { EXIGER_2FA: '0' },
  journal(message) { code ??= /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(message)?.[1]; } });
const motDePasse = randomBytes(18).toString('hex');
assert.ok((await app.auth.installer(code, motDePasse, 'administrateur-fictif')).ok);
const formats = [[1440, 900], [900, 1180], [390, 844]];
const captures = process.env.CAPTURES_SESSIONS;
const moteurs = (process.env.MOTEURS ?? 'chromium,webkit').split(',');
// Attend qu’un sélecteur compte exactement n éléments (la bibliothèque playwright seule n’a pas d’expect).
async function compter(localisateur, n) {
  for (let essai = 0; essai < 50; essai++) {
    if (await localisateur.count() === n) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(await localisateur.count(), n);
}
const actif = (localisateur) => localisateur.evaluate(n => n === document.activeElement);
const AUTRES = [
  { appareil: 'Ordinateur Windows', navigateur: 'Chrome 131', origine: 'tunnel', ip: '203.0.113.9' },
  { appareil: 'iPhone', navigateur: 'Safari 18', origine: 'direct', ip: '2001:db8::1' },
];

try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  for (const moteur of moteurs) {
    const options = moteur === 'chromium' ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {};
    const navigateur = await playwright[moteur].launch(options);
    try {
      for (const [width, height] of formats) for (const colorScheme of ['light', 'dark']) {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 1200, reducedMotion: 'reduce' });
        try {
          app.auth.revoquerAutresSessions('');
          // Session ouverte sans saisie récente du mot de passe : la fenêtre de 15 minutes est fermée.
          const { jeton } = app.auth.creerSession({ appareil: 'iPad', navigateur: 'Safari 18', origine: 'local' });
          for (const autre of AUTRES) app.auth.creerSession(autre);
          await contexte.addCookies([{ name: app.auth.nomCookie, value: jeton, url: origine, httpOnly: true }]);
          const page = await contexte.newPage();
          page.setDefaultTimeout(10_000);
          await page.route('**/*', route => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
          await page.route(origine + '/admin/api/prive/securite/nouveautes', r => r.fulfill({ json: { lignes: [] } }));
          await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
            (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
          await page.goto(origine);
          await page.locator('body.session-ouverte').waitFor();
          await page.locator('#dock [data-systeme="reglages"]').click();
          const reglages = page.locator('#reglages[open]');
          await reglages.locator('.compte-portail').click();

          // Groupe Session : Sessions actives d’abord, avec le nombre d’appareils, puis Durée et Se déconnecter.
          const groupeSession = reglages.locator('.ios-groupe').filter({ has: page.locator('.ios-titre-groupe', { hasText: /^Session$/ }) });
          await groupeSession.getByText('3 appareils').waitFor();
          const lignes = await groupeSession.locator('.ios-liste > *').evaluateAll(ns => ns.map(n => n.querySelector('.ios-titre')?.textContent ?? n.textContent.trim()));
          assert.deepEqual(lignes, ['Sessions actives', 'Durée de la session', 'Se déconnecter']);
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}-compte.png`) });
          await groupeSession.getByRole('button', { name: /Sessions actives/ }).click();

          const zone = reglages.locator('.sessions-actives');
          await zone.getByText('Cet appareil').waitFor();
          const revoquer = zone.locator('.sessions-revoquer');
          await compter(revoquer, 2);
          await zone.getByText('Active à l’instant · Chrome · Tunnel Cloudflare').waitFor();
          assert.equal(await zone.getByText(/203\.0|2001:db8|192\.168|127\.0/).count(), 0, 'aucune adresse affichée');
          const boite = await revoquer.first().boundingBox();
          assert.ok(boite.height >= 44 && boite.width >= 44, 'cible tactile de 44 px');
          assert.equal(await zone.evaluate(n => n.scrollWidth <= n.clientWidth + 1), true, 'pas de débordement horizontal');
          await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))));
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}-liste.png`) });

          // Au clavier : la feuille demande le mot de passe (fenêtre fermée) ; Échap annule et rend le focus au bouton.
          const windows = zone.getByRole('button', { name: 'Révoquer la session Ordinateur Windows' });
          await windows.focus();
          await page.keyboard.press('Enter');
          const feuille = reglages.locator('dialog.ios-feuille-actions[open]');
          await feuille.getByRole('heading', { name: 'Révoquer la session « Ordinateur Windows » ?' }).waitFor();
          const champ = feuille.getByLabel('Mot de passe administrateur');
          await page.waitForFunction(() => document.activeElement?.matches('dialog[open] input[type=password]'));
          if (captures && width === 390) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}-confirmation.png`) });
          await page.keyboard.press('Escape');
          await feuille.waitFor({ state: 'detached' });
          assert.equal(await actif(windows), true, 'focus rendu après Échap');
          await compter(revoquer, 2);

          // Mot de passe faux : l’alerte le dit, le focus reste sur le champ, rien n’est révoqué.
          await page.keyboard.press('Enter');
          await champ.waitFor();
          await champ.fill('mauvais-mot-de-passe-fictif');
          await page.keyboard.press('Enter');
          await feuille.getByRole('alert').getByText('Mot de passe incorrect.').waitFor();
          assert.equal(await actif(champ), true);
          assert.equal(await champ.inputValue(), '', 'le champ est vidé après envoi');
          await compter(revoquer, 2);

          // Bon mot de passe : la ligne disparaît, le statut l’annonce, le focus va au bouton restant.
          await champ.fill(motDePasse);
          await feuille.getByRole('button', { name: 'Révoquer', exact: true }).click();
          await feuille.waitFor({ state: 'detached' });
          await reglages.getByRole('status').getByText('Session « Ordinateur Windows » révoquée.').waitFor();
          await compter(revoquer, 1);
          await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Révoquer la session iPhone');

          // Fenêtre de 15 minutes ouverte : plus de champ, Annuler a le focus.
          await zone.getByRole('button', { name: 'Révoquer toutes les autres sessions' }).click();
          await feuille.getByRole('heading', { name: 'Révoquer l’autre session ?' }).waitFor();
          assert.equal(await feuille.locator('input[type=password]').isVisible(), false);
          await page.waitForFunction(() => document.activeElement?.matches('dialog[open] button') && document.activeElement.textContent === 'Annuler');
          await feuille.getByRole('button', { name: 'Tout révoquer' }).click();
          await zone.getByText('Aucune autre session ouverte').waitFor();
          await reglages.getByRole('status').getByText('1 session révoquée.').waitFor();
          assert.equal(app.auth.nombreSessions(), 1);
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}-fin.png`) });
          console.log(`Vérifié · ${moteur} ${width} × ${height} ${colorScheme}`);
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
  await app.supervision.arreter();
  await app.arreterModules();
  await rm(dossier, { recursive: true, force: true });
}
