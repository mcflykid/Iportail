// Recette intégrée : PLAYWRIGHT_MODULE=/chemin/playwright node test/reglages-accueil-rendu.mjs [dossier-captures]
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerJournalConnexions, decrireConnexion } from '../server/prive/journal-connexions.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Accueil dans Réglages', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'nexus138-navigateur-'));
const captures = process.argv[2];
let app, serveur;
let code, navigateur;

try {
  if (captures) await mkdir(captures, { recursive: true });
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url)));
  disposition.reglages.apparence = 'automatique';
  for (let i = 0; i < 80; i++) {
    const nom = 'service-fictif-' + i;
    disposition.widgets[nom] = { type: 'prive-conteneur', label: nom, config: { conteneur: nom } };
  }
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));
  // L’ancrage de la chaîne vit dans le coffre du volume, comme sur le serveur.
  const journal = creerJournalConnexions(join(dossier, 'journal-connexions.sqlite'), { ancre: creerCoffre({ dossier, env: {} }).journalConnexions });
  try {
    for (let i = 1; i <= 40; i++) {
      const requete = { socket: { remoteAddress: '192.0.2.' + i }, headers: {} };
      journal.noter('refus', decrireConnexion(requete, {}));
    }
    assert.equal(journal.lire().totaux.refus, 40);
  } finally {
    journal.fermer();
  }
  app = creerApplication({
    dossierDonnees: dossier,
    journal: (texte) => { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
    env: { DEV: '1', EXIGER_2FA: '0' },
    sourcesPrivees: { async lire() { return { etat: 'ok' }; } },
  });
  assert.equal((await app.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok, true);
  serveur = app.admin;
  await new Promise(resolve => serveur.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  const session = app.auth.creerSession();
  navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
  });
  const contexte = await navigateur.newContext({ hasTouch: true });
  await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true }]);
  await contexte.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origine) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    await route.continue();
  });
  let refuserSauvegarde = false;
  await contexte.route('**/admin/api/disposition', async route => {
    if (refuserSauvegarde && route.request().method() === 'PUT') {
      await route.fulfill({ status: 409, json: { erreur: 'Refus fictif' } });
    } else {
      await route.fallback();
    }
  });
  const page = await contexte.newPage();

  const lanceur = page.locator('#dock [data-systeme="reglages"]');
  const reglages = page.locator('#reglages[open]');
  const accueil = reglages.locator('.trait-accueil');
  await page.goto(origine + '/admin/');
  // Les 40 refus fictifs viennent d’autres appareils : la feuille « Depuis votre dernière visite » s’ouvre d’abord.
  const nouveautes = page.locator('dialog.nouveautes-feuille[open]');
  await nouveautes.waitFor();
  await nouveautes.getByRole('button', { name: 'J’ai vu' }).click();
  await nouveautes.waitFor({ state: 'detached' });
  await lanceur.click();
  await reglages.locator('[data-destination="conteneurs"]').click();
  const mesurer = () => accueil.evaluate(b => {
    const r = b.getBoundingClientRect(), s = getComputedStyle(b);
    return { popover: b.matches(':popover-open'), rect: r.toJSON(), bas: s.bottom,
      atteint: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b };
  });
  const defiler = () => reglages.locator('.ios-detail-contenu').evaluate(n => {
    n.scrollTop = n.scrollHeight;
    return n.scrollTop;
  });

  for (const [width, height] of [[1440, 900], [834, 1194], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      await page.waitForFunction(sombre => document.body.classList.contains('sombre') === sombre, colorScheme === 'dark');
      assert.ok(await defiler() > 0);
      const m = await mesurer();
      assert.ok(m.popover && m.atteint && Math.abs(m.rect.bottom + parseFloat(m.bas) - height) < 1);
      if (captures) await page.screenshot({ path: join(captures, `conteneurs-${width}-${colorScheme}.png`) });
    }
  }
  await accueil.tap();
  await reglages.waitFor({ state: 'hidden' });
  await lanceur.click();
  await accueil.press('Enter');
  await reglages.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.matches('#dock [data-systeme="reglages"]'));

  await page.setViewportSize({ width: 1440, height: 900 });
  await lanceur.focus();
  await lanceur.press('Enter');

  await accueil.click();
  await reglages.waitFor({ state: 'hidden' });
  await lanceur.click();
  assert.ok((await mesurer()).atteint);
  await reglages.locator('[data-destination="conteneurs"]').click();
  await reglages.locator('[data-destination="conteneur-ctr-qbittorrent"]').click();
  await reglages.getByRole('button', { name: /^Utilisateur/ }).click();
  const feuille = reglages.locator('.ios-feuille-acces[open]');
  await feuille.waitFor();
  assert.equal((await mesurer()).atteint, false);
  await feuille.locator('.ios-acces-boutons button').first().click();
  await feuille.waitFor({ state: 'hidden' });
  assert.ok((await mesurer()).atteint);
  await reglages.getByLabel('Pages privées', { exact: true }).check();
  await page.setViewportSize({ width: 1440, height: 480 });

  for (const section of ['journal', 'notifications']) {
    await reglages.locator(`[data-destination="${section}"]`).click();
    if (section === 'journal') await reglages.locator('.journal-lignes li').first().waitFor();
    // Le Journal défile dans sa propre liste ; les autres rubriques font défiler le panneau.
    const zone = section === 'journal' ? '.journal-defilement' : '.ios-detail-contenu';
    await page.waitForFunction((selecteur) => {
      const contenu = document.querySelector('#reglages ' + selecteur);
      return contenu && contenu.scrollHeight > contenu.clientHeight;
    }, zone);
    assert.ok(await reglages.locator(zone).evaluate(n => { n.scrollTop = n.scrollHeight; return n.scrollTop; }) > 0, section);
    assert.ok((await mesurer()).atteint, section);
  }
  await reglages.locator('[data-destination="apparence"]').click();
  await reglages.getByLabel('Automatique', { exact: true }).click();
  refuserSauvegarde = true;
  await accueil.click();
  await reglages.getByText('Refus fictif').waitFor();
  assert.ok((await mesurer()).atteint);
  refuserSauvegarde = false;
  await accueil.click();
  await reglages.waitFor({ state: 'hidden' });
  await lanceur.click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'light' });
  await reglages.locator('[data-destination="accueil"]').click();
  await reglages.locator('[data-destination="pages"]').click();
  await page.evaluate(() => {
    document.querySelector('#reglages .carte-page.nouvelle').click();
    document.querySelector('#dock [data-systeme="reglages"]').click();
    document.querySelector('#reglages [data-destination="conteneurs"]').click();
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await defiler() > 0);
  const reprise = await mesurer();
  if (captures) await page.screenshot({ path: join(captures, 'reouverture-rapide.png') });
  assert.ok(reprise.popover && reprise.atteint, JSON.stringify(reprise));

  const pageFenetre = await contexte.newPage();
  await pageFenetre.addInitScript(() => localStorage.setItem('nexus-ouverture-apps', 'fenetres'));
  await pageFenetre.goto(origine + '/admin/');
  await pageFenetre.locator('#dock [data-systeme="reglages"]').click();
  const fenetre = pageFenetre.locator('#reglages[open]:not(.app-plein-ecran)');
  await fenetre.locator('.trait-accueil').click();
  await fenetre.waitFor({ state: 'hidden' });
  await pageFenetre.getByRole('button', { name: 'Restaurer Réglages' }).click();
  await fenetre.locator('.trait-accueil:popover-open').waitFor();
  console.log('Réglages : défilement, activations, focus, sauvegarde et réouvertures vérifiés.');

} finally {
  await navigateur?.close();
  if (serveur?.listening) await new Promise(resolve => serveur.close(resolve));
  await app?.supervision.arreter();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
