// Au clavier, la fermeture des Réglages rend le focus à leur lanceur du Dock.
// PLAYWRIGHT_MODULE=/chemin/playwright node test/dock-reglages-focus-rendu.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Retour du focus au Dock', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-dock-focus-'));
let app;

try {
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  for (const page of disposition.pages) page.elements = page.elements.filter(({ type }) => type !== 'widget');
  disposition.dock = ['plex', 'kavita', 'reglages'];
  Object.assign(disposition.reglages, {
    apparence: 'automatique', apparenceAuto: { mode: 'systeme' },
    dock: { taille: 'petit', agrandir: true, masquer: false, bibliotheque: true, recentes: false },
  });
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(disposition));

  let code;
  app = creerApplication({ dossierDonnees: dossier, env: { DEV: '1', EXIGER_2FA: '0' },
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; } });
  const utilisateur = 'administrateur-fictif';
  const motDePasse = randomBytes(24).toString('hex');
  assert.ok((await app.auth.installer(code, motDePasse, utilisateur)).ok);
  await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;

  for (const moteur of ['chromium', 'webkit']) {
    const options = moteur === 'chromium' ? { executablePath: process.env.CHROMIUM_BIN, args: argumentsChromium() } : {};
    const navigateur = await playwright[moteur].launch(options);
    try {
      for (const mode of ['fenetres', 'plein-ecran']) {
        const contexte = await navigateur.newContext({ viewport: { width: 1440, height: 900 } });
        try {
          await contexte.addInitScript((mode) => localStorage.setItem('nexus-ouverture-apps', mode), mode);
          const page = await contexte.newPage();
          page.setDefaultTimeout(10_000);
          await page.route('**/*', (route) => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
          await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
            (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
          await contexte.addCookies([{ name: app.auth.nomCookie, value: app.auth.creerSession().jeton,
            url: origine, httpOnly: true }]);
          await page.goto(origine);
          await page.locator('body.session-ouverte').waitFor();
          const lanceur = page.locator('#dock [data-systeme="reglages"]');
          await lanceur.waitFor();
          await page.locator('body').evaluate((n) => n.classList.add('dock-masque'));
          await lanceur.focus();
          await lanceur.press('Enter');
          const fenetre = page.locator('#reglages[open]');
          await fenetre.waitFor();
          await page.keyboard.press('Escape');
          await fenetre.waitFor({ state: 'hidden' });
          await page.waitForFunction(() => document.activeElement?.matches('#dock [data-systeme="reglages"]'));
          console.log(`${moteur} ${mode} · focus rendu au Dock`);
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  await app?.arreterModules?.();
  if (app?.admin.listening) {
    app.admin.closeAllConnections();
    await new Promise((resolve) => app.admin.close(resolve));
  }
  await rm(dossier, { recursive: true, force: true });
}
