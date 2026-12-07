// Recette navigateur des sessions actives (#594) : Réglages > Compte et sécurité > Sessions actives,
// sur un volume fictif avec le vrai routeur. Téléphone, tablette et bureau, en clair et sombre, Chromium et WebKit.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Sessions actives', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-sessions-navigateur-'));
const app = creerApplication({ role: 'prive', dossierDonnees: dossier, env: {}, journal() {} });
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
const AUTRES = [
  { appareil: 'Ordinateur Windows', navigateur: 'Chrome 131', origine: 'tunnel', ip: '203.0.113.9' },
  { appareil: 'iPhone', navigateur: 'Safari 18', origine: 'direct', ip: '2001:db8::1' },
];

try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  for (const moteur of moteurs) {
    const navigateur = await playwright[moteur].launch();
    try {
      for (const [width, height] of formats) for (const colorScheme of ['light', 'dark']) {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 1200, reducedMotion: 'reduce' });
        try {
          app.auth.revoquerAutresSessions('');
          const { jeton } = app.auth.creerSession({ appareil: 'iPad', navigateur: 'Safari 18', origine: 'local', ip: '192.168.1.20' });
          for (const autre of AUTRES) app.auth.creerSession(autre);
          await contexte.addCookies([{ name: app.auth.nomCookie, value: jeton, url: origine, httpOnly: true }]);
          const page = await contexte.newPage();
          await page.route('**/*', route => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
          await page.route(origine + '/admin/api/prive/securite/nouveautes', r => r.fulfill({ json: { lignes: [] } }));
          await page.goto(origine);
          await page.locator('body.session-ouverte').waitFor();
          await page.locator('#dock [data-systeme="reglages"]').click();
          const reglages = page.locator('#reglages[open]');
          await reglages.locator('.compte-portail').click();
          await reglages.getByRole('button', { name: 'Sessions actives' }).click();
          const zone = reglages.locator('.sessions-actives');
          await zone.getByText('Cet appareil').waitFor();
          const revoquer = zone.locator('.sessions-revoquer');
          await compter(revoquer, 2);
          await zone.getByText('Ordinateur Windows').waitFor();
          await zone.getByText('Active à l’instant · Chrome 131 · Tunnel Cloudflare · 203.0.•.•').waitFor();
          assert.equal(await zone.getByText('203.0.113.9').count(), 0);
          const boite = await revoquer.first().boundingBox();
          assert.ok(boite.height >= 44 && boite.width >= 44, 'cible tactile de 44 px');
          assert.equal(await zone.evaluate(n => n.scrollWidth <= n.clientWidth + 1), true, 'pas de débordement horizontal');
          await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))));
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}-liste.png`) });

          // Échap annule et rend le focus au bouton d’origine ; rien n’est révoqué.
          const windows = zone.getByRole('button', { name: 'Révoquer la session Ordinateur Windows' });
          await windows.focus();
          await page.keyboard.press('Enter');
          const feuille = reglages.locator('dialog.ios-feuille-actions[open]');
          await feuille.getByRole('heading', { name: 'Révoquer la session « Ordinateur Windows » ?' }).waitFor();
          assert.equal(await feuille.getByRole('button', { name: 'Annuler' }).evaluate(n => n === document.activeElement), true);
          if (captures && width === 390) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}-confirmation.png`) });
          await page.keyboard.press('Escape');
          await feuille.waitFor({ state: 'detached' });
          assert.equal(await windows.evaluate(n => n === document.activeElement), true);
          await compter(revoquer, 2);

          // Révocation confirmée : la ligne disparaît, le statut l’annonce et le focus va au bouton restant.
          await windows.click();
          await feuille.getByRole('button', { name: 'Révoquer', exact: true }).click();
          await reglages.getByRole('status').getByText('Session « Ordinateur Windows » révoquée.').waitFor();
          await compter(revoquer, 1);
          assert.equal(await zone.getByRole('button', { name: 'Révoquer la session iPhone' }).evaluate(n => n === document.activeElement), true);

          await zone.getByRole('button', { name: 'Révoquer toutes les autres sessions' }).click();
          await feuille.getByRole('heading', { name: 'Révoquer l’autre session ?' }).waitFor();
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
