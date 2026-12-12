// Parcours de l'Horloge sur Chromium et WebKit : onglets au clavier, villes, chronomètre, minuteur, focus.
// PLAYWRIGHT_BROWSER=webkit rejoue sur le moteur de Safari. CAPTURES=<dossier> garde des images.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { trouverChromium } from '../outils/banc/chromium.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
const { playwright } = await exigerNavigateur('Horloge', { playwright: true });

const moteur = process.env.PLAYWRIGHT_BROWSER === 'webkit' ? 'webkit' : 'chromium';
const dossier = await mkdtemp(join(tmpdir(), 'iportail-horloge-'));
const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
const gerer = app.publique.listeners('request')[0];
app.publique.removeListener('request', gerer);
app.publique.on('request', (req, res) => {
  if (req.url === '/temoin') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
    '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/app/apps-apparence.css"><link rel="stylesheet" href="/app/verre-reflets.css"><body><button id="source">Ouvrir</button></body></html>');
  return gerer(req, res);
});
let navigateur;
try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  const origine = `http://127.0.0.1:${app.publique.address().port}`;
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { executablePath: await trouverChromium() } : {});
  for (const [width, height] of [[390, 844], [320, 568], [820, 1180], [1180, 820], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme: theme, hasTouch: width < 900, timezoneId: 'Europe/Paris' });
    const page = await contexte.newPage();
    page.setDefaultTimeout(7000);
    const erreurs = [];
    page.on('pageerror', (e) => erreurs.push(e.message));
    const cas = `${moteur} ${width}×${height} ${theme}`;
    const ouvrir = () => page.evaluate(async (sombre) => {
      document.body.classList.toggle('sombre', sombre);
      const { ouvrirApp } = await import('/app/modules/horloge/horloge.js');
      const source = document.getElementById('source'); source.focus(); ouvrirApp({ source });
    }, theme === 'dark');
    await page.goto(origine + '/temoin');
    await ouvrir();
    const d = page.locator('[data-app-horloge]');
    await d.locator('.horloge-local time').filter({ hasText: ':' }).waitFor();
    await page.waitForTimeout(700);   // fin de l’animation d’ouverture
    const capture = async (nom) => { if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/horloge-${moteur}-${width}-${theme}-${nom}.png` }); };
    const tient = async (nom) => {
      assert.ok(await d.locator('.horloge-contenu').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `largeur ${nom} ${cas}`);
      if (width >= 800 && height >= 800) assert.ok(await d.locator('.horloge-contenu').evaluate((e) => e.scrollHeight <= e.clientHeight + 1), `un écran ${nom} ${cas}`);
      const fenetre = await d.boundingBox();
      for (const onglet of await d.getByRole('tab').all()) {
        const b = await onglet.boundingBox();
        assert.ok(b.x >= fenetre.x - 1 && b.y >= fenetre.y - 1 && b.x + b.width <= fenetre.x + fenetre.width + 1 && b.y + b.height <= fenetre.y + fenetre.height + 1 && b.height >= 43.5, `onglet visible ${nom} ${cas} ${JSON.stringify(b)}`);
      }
      await capture(nom);
    };
    await tient('monde');
    if (width >= 800) {
      const vide = await d.evaluate((e) => e.getBoundingClientRect().bottom - e.querySelector('.horloge-grille').getBoundingClientRect().bottom);
      assert.ok(vide <= 48, `la grille remplit la hauteur : ${vide} px vides ${cas}`);
    }

    // Villes : ajout par recherche, retrait, choix gardé après réouverture.
    const lignes = d.locator('.horloge-grille li');
    assert.equal(await lignes.count(), 9, cas);
    await d.getByRole('button', { name: 'Modifier' }).click();
    await d.getByRole('button', { name: 'Retirer Tokyo' }).click();
    await d.getByRole('button', { name: 'Terminer', exact: true }).click();
    assert.equal(await lignes.count(), 8, cas);
    await d.getByRole('button', { name: 'Ajouter une ville' }).click();
    await d.getByRole('searchbox').fill('toronto');
    await d.getByRole('dialog').getByRole('button', { name: 'Toronto' }).first().click();
    assert.equal(await lignes.count(), 9, cas);
    // La fenêtre d’ajout rend le focus à son bouton en se fermant : attendre sa fermeture complète avant de viser les onglets.
    // L’évènement « close » arrive après close() : il retire la feuille et rend le focus en même temps.
    await page.locator('.horloge-feuille').waitFor({ state: 'detached' });

    // Clavier : flèches entre les onglets.
    await d.getByRole('tab', { name: 'Horloges' }).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await d.getByRole('tab', { name: 'Alarmes' }).getAttribute('aria-selected'), 'true', cas);
    await page.keyboard.press('ArrowRight');
    assert.equal(await d.getByRole('tab', { name: 'Chronomètre' }).getAttribute('aria-selected'), 'true', cas);
    await d.getByRole('button', { name: 'Démarrer' }).click();
    await page.waitForTimeout(250);
    await d.getByRole('button', { name: 'Tour' }).click();
    await d.getByRole('button', { name: 'Arrêter' }).click();
    assert.equal(await d.locator('.horloge-tours tbody tr').count(), 1, cas);
    await tient('chrono');
    await d.getByRole('button', { name: 'Effacer' }).click();

    await d.getByRole('tab', { name: 'Minuteurs' }).click();
    await d.getByRole('button', { name: '3 min' }).click();
    await d.getByRole('button', { name: 'Démarrer' }).click();
    await page.waitForTimeout(1100);
    await d.getByRole('button', { name: 'Pause' }).click();
    assert.notEqual(await d.getByRole('timer').textContent(), '03:00', cas);
    await d.getByRole('button', { name: 'Annuler' }).click();
    assert.deepEqual(await Promise.all(['Heures', 'Minutes', 'Secondes'].map((nom) => d.getByLabel(nom, { exact: true }).inputValue())),
      ['0', '3', '0'], cas);
    await tient('minuteur');

    await d.getByRole('button', { name: 'Fermer l’horloge' }).click();
    await page.waitForFunction(() => !document.querySelector('[data-app-horloge]'));
    await page.waitForFunction(() => document.activeElement?.id === 'source');
    await ouvrir();
    assert.equal(await lignes.count(), 9, `villes gardées ${cas}`);
    assert.equal(await d.locator('[data-fuseau="Asia/Tokyo"]').count(), 0, cas);
    assert.deepEqual(erreurs, [], cas);
    await contexte.close();
  }
  console.log(`Horloge ${moteur} : OK`);
} finally {
  await navigateur?.close();
  app.publique.closeAllConnections();
  await new Promise((ok) => app.publique.close(ok));
  await rm(dossier, { recursive: true, force: true });
}
