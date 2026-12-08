// Recette : PLAYWRIGHT_MODULE=/chemin/playwright [MOTEUR=webkit] node test/journal-nouveautes-rendu.mjs [dossier-captures]
// Feuille « Depuis votre dernière visite » et alerte d’altération du Journal, sur données fictives.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { creerApplication } from './serveur-fixture.mjs';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerJournalConnexions } from '../server/prive/journal-connexions.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Feuille « Depuis votre dernière visite »', { playwright: true });
const { chromium, webkit } = PLAYWRIGHT;
const captures = process.argv[2];
const dossier = await mkdtemp(join(tmpdir(), 'journal-nouveautes-'));
const FORMATS = { telephone: { width: 390, height: 844 }, tablette: { width: 1024, height: 768 }, bureau: { width: 1440, height: 900 } };
const contexteReseau = (ip, appareil, navigateur, ville) => ({ ip, appareil, navigateur, systeme: '', origine: 'tunnel',
  pays: 'FR', ville, region: '' });
let app, navigateur, code;

try {
  if (captures) await mkdir(captures, { recursive: true });
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url)));
  disposition.reglages.apparence = 'automatique';
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));
  // Activité fictive venue d’autres appareils : une connexion, des refus, une tentative d’effacement.
  const fichier = join(dossier, 'journal-connexions.sqlite');
  const journal = creerJournalConnexions(fichier, { ancre: creerCoffre({ dossier, env: {} }).journalConnexions });
  const intrus = journal.empreinteAppareil('e'.repeat(64));
  journal.noter('refus', contexteReseau('203.0.113.24', 'Ordinateur Windows', 'Chrome 131', 'Rotterdam'), '', '', 'double');
  journal.noter('refus', contexteReseau('203.0.113.25', 'Ordinateur Windows', 'Chrome 131', 'Rotterdam'), '', '', 'double');
  journal.noter('connexion', contexteReseau('198.51.100.61', 'Ordinateur Windows', 'Firefox 133', 'Lyon'), 'recette', '', 'double', intrus);
  journal.noter('effacement', contexteReseau('198.51.100.61', 'Ordinateur Windows', 'Firefox 133', 'Lyon'), 'recette', '', '', intrus);
  journal.noter('blocage', contexteReseau('192.0.2.77', 'Téléphone Android', 'Chrome 131', 'Bordeaux'), '', '', 'double');
  journal.lire();
  journal.fermer();

  app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
    journal: texte => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
    sourcesPrivees: { async lire() { return { etat: 'ok' }; } } });
  const motDePasse = randomBytes(24).toString('hex');
  assert.equal((await app.auth.installer(code, motDePasse, 'recette')).ok, true);
  await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch({ executablePath: process.env.CHROMIUM_BIN || undefined });

  async function ouvrir(format, theme, { connecte = true, retarder = false } = {}) {
    const contexte = await navigateur.newContext({ viewport: FORMATS[format], colorScheme: theme, hasTouch: format !== 'bureau' });
    if (connecte) {
      const session = app.auth.creerSession();
      await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
    }
    await contexte.route('**/*', route => new URL(route.request().url()).origin === origine
      ? route.continue() : route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const page = await contexte.newPage();
    const erreurs = [];
    page.on('pageerror', e => erreurs.push(e.message));
    if (retarder) await page.route(origine + '/admin/api/prive/securite/nouveautes', async route => {
      await new Promise(fin => setTimeout(fin, 2000));
      await route.continue();
    });
    await page.goto(origine + (connecte ? '/admin/' : '/'));
    return { contexte, page, erreurs };
  }
  const feuilleDe = page => page.locator('dialog.nouveautes-feuille[open]');

  // 1. Chaque format et chaque thème : la feuille tient sans défilement (téléphone excepté), cibles de 44 px.
  for (const format of Object.keys(FORMATS)) {
    for (const theme of ['light', 'dark']) {
      const { contexte, page, erreurs } = await ouvrir(format, theme);
      const feuille = feuilleDe(page);
      await feuille.waitFor();
      await page.waitForTimeout(300);
      assert.equal(await feuille.getByRole('heading', { level: 1 }).textContent(), 'Depuis votre dernière visite');
      assert.equal(await feuille.locator('.nouveaute').count(), 4);
      assert.match(await feuille.locator('.nouveautes-reste').textContent(), /Et 1 autre dans le Journal/);
      assert.match(await feuille.locator('.nouveautes-introduction').textContent(), /1 connexion réussie, 2 tentatives refusées, 1 tentative limitée et 1 tentative d’effacement/);
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'J’ai vu', 'le focus est sur l’action principale');
      const mesures = await feuille.evaluate(d => ({
        deborde: d.scrollHeight > d.clientHeight + 1 || d.scrollWidth > d.clientWidth + 1,
        cibles: [...d.querySelectorAll('button')].map(b => b.getBoundingClientRect().height),
        dans: (() => { const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })(),
      }));
      if (format !== 'telephone') assert.equal(mesures.deborde, false, `${format} ${theme} : pas de défilement`);
      assert.ok(mesures.cibles.every(h => h >= 44), `${format} ${theme} : cibles ${mesures.cibles}`);
      assert.ok(mesures.dans, `${format} ${theme} : la feuille reste dans l’écran`);
      if (captures) await page.screenshot({ path: join(captures, `nouveautes-${format}-${theme}.png`) });
      assert.deepEqual(erreurs, []);
      await contexte.close();
    }
  }

  // Connexion par la carte « Visiteur » de Réglages : retour à l’accueil, un seul élément ouvert (la feuille de sécurité).
  for (const format of Object.keys(FORMATS)) {
    const { contexte, page, erreurs } = await ouvrir(format, 'light', { connecte: false });
    await page.locator('#dock [data-systeme="reglages"]').click();
    await page.locator('dialog.fenetre-visiteur[open] .compte-portail').click();
    const connexion = page.locator('dialog.connexion-carte[open]');
    await connexion.getByLabel('Nom d’utilisateur').fill('recette');
    await connexion.getByLabel('Mot de passe').fill(motDePasse);
    await connexion.getByRole('button', { name: 'Se connecter' }).click();
    await feuilleDe(page).waitFor();
    await page.waitForTimeout(1000);   // laisse à Réglages le temps de s’ouvrir s’il le devait encore
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map(d => d.className)),
      ['nouveautes-feuille'], `${format} : un seul élément ouvert après la connexion`);
    if (captures) await page.screenshot({ path: join(captures, `connexion-${format}.png`) });
    await page.keyboard.press('Escape');
    await feuilleDe(page).waitFor({ state: 'detached' });
    assert.equal(await page.locator('dialog[open]').count(), 0, `${format} : l’accueil, rien d’autre`);
    assert.equal(await page.locator('body.session-ouverte').count(), 1);
    assert.deepEqual(erreurs, []);
    await contexte.close();
  }

  // Une fenêtre déjà ouverte quand la réponse arrive : la feuille attend sa fermeture.
  {
    const { contexte, page } = await ouvrir('tablette', 'light', { retarder: true });
    await page.locator('body.session-ouverte').waitFor();
    await page.locator('#dock [data-systeme="reglages"]').click();
    await page.locator('#reglages[open]').waitFor();
    await page.waitForTimeout(2500);
    assert.equal(await page.locator('dialog.nouveautes-feuille').count(), 0, 'jamais par-dessus une autre fenêtre');
    await page.keyboard.press('Escape');
    await feuilleDe(page).waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 1);
    await contexte.close();
  }

  // 2. Échap ne marque rien comme vu ; « J’ai vu » fait disparaître la feuille pour CET appareil.
  {
    const { contexte, page } = await ouvrir('tablette', 'light');
    await feuilleDe(page).waitFor();
    await page.keyboard.press('Escape');
    await feuilleDe(page).waitFor({ state: 'detached' });
    await page.reload();
    await feuilleDe(page).waitFor();
    const marque = page.waitForResponse(r => r.url().endsWith('/admin/api/prive/securite/nouveautes/vu') && r.status() === 200);
    await feuilleDe(page).getByRole('button', { name: 'J’ai vu' }).click();
    await feuilleDe(page).waitFor({ state: 'detached' });
    await marque;
    await page.reload();
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('dialog.nouveautes-feuille').count(), 0, 'rien de nouveau : rien ne s’affiche');
    await contexte.close();
  }

  // 3. Altération directe du fichier : alerte dans la feuille et en tête de Surveillance, même pour un appareil à jour.
  const base = new DatabaseSync(fichier);
  base.exec("UPDATE connexions SET ip = '203.0.113.99' WHERE evenement = 'connexion'");
  base.close();
  for (const theme of ['light', 'dark']) {
    const { contexte, page } = await ouvrir('bureau', theme);
    const feuille = feuilleDe(page);
    await feuille.waitFor();
    assert.equal(await feuille.locator('.nouveautes-alerte h2').first().textContent(), 'Journal altéré');
    assert.match(await feuille.locator('.nouveautes-alerte').first().textContent(), /modifiée/);
    await page.waitForTimeout(300);
    if (captures) await page.screenshot({ path: join(captures, `nouveautes-altere-bureau-${theme}.png`) });
    await feuille.getByRole('button', { name: 'Ouvrir le Journal' }).click();
    const reglages = page.locator('#reglages[open]');
    const alerte = reglages.locator('.journal-alerte').first();
    await alerte.waitFor();
    assert.match(await alerte.textContent(), /Journal altéré/);
    assert.deepEqual(await reglages.locator('.journal-filtres select').first().locator('option').allTextContents(), ['24 heures', '7 jours']);
    assert.match(await reglages.locator('.journal-prive > .ios-pied').last().textContent(), /Conservé 7 jours, sans effacement possible/);
    assert.equal(await reglages.getByRole('button', { name: /Effacer|Vider|Purger|Supprimer/ }).count(), 0, 'aucun bouton d’effacement');
    if (captures) await page.screenshot({ path: join(captures, `journal-altere-bureau-${theme}.png`) });
    await contexte.close();
  }
  console.log('Recette de la feuille « Depuis votre dernière visite » : réussie.');
} finally {
  await navigateur?.close();
  if (app) { app.admin.closeAllConnections(); await new Promise(resolve => app.admin.close(resolve)); }
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
