import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Écran d’accueil et Dock', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-accueil-dock-'));
const formats = [[390, 844, true], [820, 1180, true], [1180, 820, true], [1440, 900, false]];
const titre = 'Écran d’accueil et Dock';
let app;

try {
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  // Les placements restent représentatifs sans déclencher les lecteurs réseau des widgets dynamiques.
  for (const page of disposition.pages) {
    page.elements = page.elements.filter(({ type, id }) => type !== 'widget' || id === 'horloge');
  }
  Object.assign(disposition.reglages, {
    apparence: 'automatique', apparenceAuto: { mode: 'systeme' }, etiquettes: false,
    accueil: { bibliothequeSeulement: true }, icones: { grandes: true, pastilles: false, pastillesBibliotheque: true },
    dock: { taille: 'grand', agrandir: false, masquer: false, bibliotheque: false, recentes: true },
  });
  const fichier = join(dossier, 'disposition.json');
  await writeFile(fichier, JSON.stringify(disposition));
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
      for (const [width, height, hasTouch] of formats) for (const colorScheme of ['light', 'dark']) {
        const profil = `${moteur} ${width}×${height} ${colorScheme}`;
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme,
          reducedMotion: 'reduce', hasTouch });
        try {
          const page = await contexte.newPage();
          page.setDefaultTimeout(12_000);
          const erreurs = [];
          page.on('pageerror', (erreur) => erreurs.push(erreur.message));
          await page.route('**/*', (route) => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
          await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
            (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
          await page.goto(origine);
          const connexion = await page.request.post(origine + '/admin/api/connexion', { data: { utilisateur, motDePasse },
            headers: { Origin: origine } });
          assert.equal(connexion.status(), 200);
          const lireDisposition = async () => {
            const reponse = await page.request.get(origine + '/admin/api/disposition');
            assert.equal(reponse.status(), 200);
            return reponse.json();
          };
          const avant = await lireDisposition();
          await page.reload();
          await page.locator('body.session-ouverte').waitFor();
          assert.equal(await page.locator('body').evaluate((n) => n.classList.contains('sombre')), colorScheme === 'dark');
          const activer = (bouton) => hasTouch ? bouton.tap() : bouton.click();
          const lanceur = page.locator('#dock [data-systeme="reglages"]');
          const fenetre = page.locator('#reglages[open]');
          const panneau = fenetre.locator('.ios-detail-contenu');
          const rubrique = fenetre.locator('#ios-groupes [data-destination="accueil"]');
          const verifierFocus = async (cible) => assert.ok(await cible.evaluate((n) => n === document.activeElement), profil);
          async function capturer(suffixe = '') {
            await page.waitForFunction(() => [...document.querySelectorAll('#reglages .ios-fenetre, #reglages .ios-detail-contenu')]
              .every((n) => Number(getComputedStyle(n).opacity) === 1));
            await fenetre.screenshot({ path: join(process.env.CAPTURES_REGLAGES, profil.replaceAll(' ', '-') + suffixe + '.png') });
          }
          async function ouvrir(requete) {
            await activer(lanceur);
            if (requete) await fenetre.getByRole('searchbox', { name: 'Recherche' }).fill(requete);
            assert.match(await rubrique.innerText(), /Écran d’accueil et Dock/);
            await activer(rubrique);
            await panneau.getByRole('heading', { name: titre }).waitFor();
          }
          await ouvrir();
          assert.equal(await panneau.locator('.ios-colonnes > .ios-groupe').count(), 4, profil);
          assert.equal(await panneau.locator('[data-destination="dock"]').count(), 0, profil);
          const dimensions = await panneau.evaluate((n) => ({
            horizontal: n.scrollWidth - n.clientWidth, vertical: n.scrollHeight - n.clientHeight,
          }));
          assert.ok(dimensions.horizontal <= 1, profil + ' · débordement horizontal : ' + dimensions.horizontal + ' px');
          if (width === 820) assert.ok(dimensions.vertical <= 1, profil + ' · débordement portrait : ' + dimensions.vertical + ' px');
          if (process.env.CAPTURES_REGLAGES) await capturer();
          const pages = panneau.getByRole('button', { name: /^Pages/ });
          await pages.focus();
          await page.keyboard.press('Enter');
          await fenetre.getByRole('heading', { name: 'Pages', exact: true }).first().waitFor();
          await fenetre.locator('.ios-retour').first().press('Enter');
          await verifierFocus(pages);

          const choix = panneau.getByRole('radiogroup', { name: 'Placement des nouvelles apps' });
          const accueil = choix.getByRole('radio', { name: 'Sur l’écran d’accueil' });
          const bibliotheque = choix.getByRole('radio', { name: 'Bibliothèque seulement' });
          const noms = panneau.getByLabel('Afficher les noms des apps', { exact: true });
          const grandes = panneau.getByLabel('Grandes icônes sans noms', { exact: true });
          const taille = panneau.getByRole('slider', { name: 'Taille du Dock' });
          const survol = panneau.getByLabel('Agrandir au survol', { exact: true });
          const rythme = panneau.getByLabel('Rythme d’actualisation des widgets', { exact: true });
          await rythme.selectOption('30');
          assert.equal(await bibliotheque.getAttribute('aria-checked'), 'true', profil);
          const fond = (bouton) => bouton.evaluate((n) => getComputedStyle(n).backgroundColor);
          assert.notEqual(await fond(bibliotheque), await fond(accueil), profil + ' · fond du choix actif');
          assert.equal(await noms.isChecked(), false, profil);
          assert.equal(await grandes.isChecked(), true, profil);
          assert.equal(await survol.isChecked(), false, profil);
          assert.equal(await taille.getAttribute('aria-valuetext'), 'Grand', profil);
          if (width === 390 && process.env.CAPTURES_REGLAGES) {
            await taille.scrollIntoViewIfNeeded();
            await capturer('-dock');
          }
          assert.equal(await accueil.getAttribute('tabindex'), '-1', profil);
          await bibliotheque.focus();
          await page.keyboard.press('ArrowLeft');
          await verifierFocus(accueil);
          assert.equal(await accueil.getAttribute('aria-checked'), 'true', profil);
          await page.keyboard.press('End');
          await verifierFocus(bibliotheque);
          await activer(accueil);
          await activer(panneau.getByText('Grandes icônes sans noms', { exact: true }));
          await activer(panneau.getByText('Agrandir au survol', { exact: true }));
          await taille.press('ArrowLeft');
          await verifierFocus(taille);
          assert.equal(await taille.getAttribute('aria-valuetext'), 'Moyen', profil);

          await page.keyboard.press('Escape');
          await fenetre.waitFor({ state: 'hidden' });
          await page.waitForFunction(() => document.activeElement?.matches('#dock [data-systeme="reglages"]'));
          await page.reload();
          await page.locator('body.session-ouverte').waitFor();
          await ouvrir('dock moyen');
          assert.equal(await accueil.getAttribute('aria-checked'), 'true', profil);
          assert.equal(await grandes.isChecked(), false, profil);
          assert.equal(await survol.isChecked(), true, profil);
          assert.equal(await taille.getAttribute('aria-valuetext'), 'Moyen', profil);
          assert.equal(await rythme.inputValue(), '30', profil);
          const enregistre = await lireDisposition();
          assert.deepEqual(enregistre.pages, avant.pages, profil);
          assert.deepEqual(enregistre.dock, avant.dock, profil);
          assert.equal(enregistre.reglages.etiquettes, false, profil);
          assert.equal(enregistre.reglages.icones.pastilles, false, profil);
          assert.equal(enregistre.reglages.icones.pastillesBibliotheque, true, profil);
          assert.equal(enregistre.reglages.dock.bibliotheque, false, profil);
          assert.equal(enregistre.reglages.dock.recentes, true, profil);
          // Rétablir les réglages de départ pour le contexte suivant.
          await activer(bibliotheque);
          await activer(panneau.getByText('Grandes icônes sans noms', { exact: true }));
          await activer(panneau.getByText('Agrandir au survol', { exact: true }));
          await taille.press('ArrowRight');
          await page.keyboard.press('Escape');
          await fenetre.waitFor({ state: 'hidden' });
          assert.deepEqual(erreurs, [], profil);
          console.log(profil + ' · navigation, recherche, focus, commandes et persistance vérifiés');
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
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
