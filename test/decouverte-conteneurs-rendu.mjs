// Recette navigateur : découverte des conteneurs dans Réglages > Conteneurs (téléphone, tablette, bureau ; clair, sombre ; clavier).
// PLAYWRIGHT_MODULE=/chemin/playwright node test/decouverte-conteneurs-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Découverte des conteneurs', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-decouverte-rendu-'));
const LONG = 'conteneur-tres-long-' + 'x'.repeat(40);
const lignes = ['exemple-web', 'exemple-media', LONG].map((nom) => ({ Id: 'id-' + nom, Names: ['/' + nom], State: 'running', Status: 'Up' }));
const requetes = [];
let app, proxy;

try {
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  for (const page of disposition.pages) page.elements = page.elements.filter(({ type }) => type !== 'widget');
  disposition.dock = ['reglages'];
  assert.ok(Object.values(disposition.widgets).some((w) => w.config?.appareil === 'appletv'), 'le jeu fictif contient une Apple TV');
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));
  const socket = join(dossier, 'proxy.sock');
  proxy = createServer((req, res) => {
    requetes.push(req.method);
    res.setHeader('X-Iportail-Docker-Proxy', '1');
    const liste = req.method === 'GET' && req.url === '/containers/json?all=true';
    res.writeHead(liste ? 200 : 403, { 'Content-Type': 'application/json' }).end(JSON.stringify(liste ? lignes : {}));
  }).listen(socket);
  await once(proxy, 'listening');

  let code;
  app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0', DOCKER_SOCKET: socket },
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; } });
  assert.ok((await app.auth.installer(code, randomBytes(24).toString('hex'), 'administrateur-fictif')).ok);
  await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;

  const formats = [['telephone', 390, 844], ['tablette', 820, 1180], ['bureau', 1440, 900]];
  for (const moteur of ['chromium', 'webkit']) {
    const options = moteur === 'chromium' ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {};
    const navigateur = await playwright[moteur].launch(options);
    try {
      let premier = true;
      for (const [format, width, height] of formats) for (const colorScheme of ['light', 'dark']) {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 1000 });
        try {
          const page = await contexte.newPage();
          page.setDefaultTimeout(10_000);
          await page.route('**/*', (route) => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
          await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
            (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
          await contexte.addCookies([{ name: app.auth.nomCookie, value: app.auth.creerSession().jeton, url: origine, httpOnly: true }]);
          await page.goto(origine);
          await page.locator('body.session-ouverte').waitFor();
          await page.locator('#dock [data-systeme="reglages"]').click();
          await page.locator('#reglages[open]').waitFor();
          await page.locator('[data-destination="conteneurs"]').first().click();
          const web = page.locator('[data-destination="docker-detecte-exemple-web"]');
          await web.waitFor();
          assert.equal(await page.locator('[data-destination^="docker-detecte-"]').count(), 3);
          // Les nouveaux conteneurs passent en tête, avant les conteneurs suivis (#732).
          assert.ok(await page.evaluate(() => {
            const nouveau = document.querySelector('[data-destination="docker-detecte-exemple-web"]');
            return nouveau.closest('.ios-groupe') === document.querySelector('#reglages .reg-conteneurs .ios-groupe');
          }), 'les nouveaux conteneurs forment le premier groupe de la page');
          // Aucun débordement horizontal, noms longs tronqués.
          const debordement = await page.evaluate(() => {
            const liste = document.querySelector('[data-destination="docker-detecte-exemple-web"]').closest('.ios-liste, .ios-bloc, div');
            return liste.scrollWidth - liste.clientWidth;
          });
          assert.ok(debordement <= 1, 'pas de débordement horizontal : ' + debordement);
          // Un appareil ne figure jamais dans Conteneurs (#732).
          assert.equal(await page.locator('#reglages .ios-detail-contenu').getByText('Apple TV').count(), 0);
          // Un nom de conteneur reste du texte.
          assert.equal(await page.locator('#reglages img[onerror], #reglages script').count(), 0);
          if (premier) {
            premier = false;
            // Clavier : Ignorer la première proposition, le focus passe à la suivante, le refus survit au rechargement.
            const ignorer = page.getByRole('button', { name: 'Ignorer exemple-media' });
            await ignorer.focus();
            await ignorer.press('Enter');
            await page.locator('[data-destination="docker-detecte-exemple-media"]').waitFor({ state: 'detached' });
            await page.waitForFunction(() => document.activeElement?.matches('[data-decouverte-ajouter]'));
            assert.equal(await page.locator('[data-destination^="docker-detecte-"]').count(), 2);
            // Ajouter : confirmation puis widget posé, retour de focus dans la liste.
            const ajouter = page.getByRole('button', { name: 'Ajouter exemple-web à l’accueil' });
            await ajouter.focus();
            await ajouter.press('Enter');
            const feuille = page.locator('dialog.ios-feuille-actions[open]');
            await feuille.waitFor();
            await feuille.getByRole('button', { name: 'Ajouter le widget' }).click();
            await feuille.waitFor({ state: 'hidden' });
            await web.waitFor({ state: 'detached' });
            assert.equal(await page.locator('[data-destination="docker-detecte-exemple-web"]').count(), 0);
            assert.ok(await page.locator('[data-destination="docker-reafficher"]').count() === 1);
            await page.locator('[data-destination="docker-reafficher"]').click();
            await page.locator('[data-destination="docker-detecte-exemple-media"]').waitFor();
          }
          await page.screenshot({ animations: 'disabled', path: join(process.env.CAPTURES_DECOUVERTE || dossier, `${moteur}-${format}-${colorScheme}.png`) });
          // Il reste réglable dans « Appareils et services » : liste, sous-page, retour avec focus.
          const rubrique = page.locator('#reglages [data-destination="appareils"]').first();
          if (!(await rubrique.isVisible())) await page.locator('#reglages .ios-retour:visible').first().click();
          await rubrique.click();
          const appletv = page.locator('#reglages [data-destination^="conteneur-"]').filter({ hasText: 'Apple TV' });
          await appletv.waitFor();
          const destination = await appletv.getAttribute('data-destination');
          assert.equal(await page.locator('[data-destination^="docker-detecte-"]').count(), 0);
          assert.ok(await page.evaluate(() => {
            const zone = document.querySelector('#reglages .ios-detail-contenu');
            return zone.scrollWidth - zone.clientWidth <= 1;
          }), 'pas de débordement dans Appareils');
          await page.screenshot({ animations: 'disabled', path: join(process.env.CAPTURES_DECOUVERTE || dossier, `${moteur}-${format}-${colorScheme}-appareils.png`) });
          await appletv.focus();
          await appletv.press('Enter');
          await page.locator('#reglages .ios-hero-conteneur').waitFor();
          await page.locator('#reglages .ios-retour:visible').first().click();
          await page.waitForFunction((id) => document.activeElement?.dataset.destination === id, destination);
          console.log(`${moteur} ${format} ${colorScheme} · propositions, clavier et focus`);
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
  assert.ok(requetes.every((m) => m === 'GET'), 'aucune écriture vers le proxy Docker');
} finally {
  await app?.arreterModules?.();
  await app?.supervision?.arreter?.();
  if (app?.admin.listening) {
    app.admin.closeAllConnections();
    await new Promise((resolve) => app.admin.close(resolve));
  }
  proxy?.closeAllConnections();
  proxy?.close();
  await rm(dossier, { recursive: true, force: true });
}
