import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exigerNavigateur } from '../outils/navigateur.mjs';
import { totpCode } from '../server/auth.js';
import { creerCoffre } from '../server/prive/coffre.js';
import { creerPortabiliteCoffre } from '../server/prive/coffre-portable.js';
import { creerApplication } from './serveur-fixture.mjs';

const { playwright } = await exigerNavigateur('Installation et Coffre', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-recette-coffre-'));
const utilisateur = 'administrateur-fictif';
const motDePasse = randomBytes(24).toString('hex');
const phrase = randomBytes(24).toString('hex');
const nomArchive = 'sauvegarde-iportail-fictive-'.repeat(5) + 'complete.ipcoffre';
const captures = process.env.CAPTURES_COFFRE;
const formats = [[390, 844], [820, 1180], [1180, 820], [1440, 900]];

try {
  if (captures) await mkdir(captures, { recursive: true });
  const source = creerCoffre({ dossier: join(dossier, 'source'), env: {} });
  source.ecrire('PLEX_TOKEN', 'donnee-de-recette');
  const { archive } = await creerPortabiliteCoffre(source, {}).exporter(phrase);
  const tampon = Buffer.from(typeof archive === 'string' ? archive : JSON.stringify(archive));

  for (const moteur of ['chromium', 'webkit']) {
    let code;
    const app = creerApplication({ dossierDonnees: join(dossier, moteur), env: { EXIGER_2FA: '1' },
      journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; } });
    let navigateur;
    try {
      await new Promise(resolve => app.admin.listen(0, '127.0.0.1', resolve));
      const origine = 'http://127.0.0.1:' + app.admin.address().port;
      navigateur = await playwright[moteur].launch();
      const installation = await navigateur.newPage({ viewport: { width: 390, height: 844 } });
      await installation.goto(origine + '/admin/');
      let requetes = 0;
      installation.on('request', r => { if (r.url().endsWith('/api/installer')) requetes++; });
      await installation.getByLabel('Code d’installation').fill(code);
      await installation.getByLabel('Nom d’utilisateur').fill(utilisateur);
      await installation.getByLabel('Nouveau mot de passe').fill(motDePasse);
      const confirmation = installation.getByLabel('Confirmer le mot de passe');
      await confirmation.fill(motDePasse + 'x');
      await confirmation.press('Enter');
      await installation.getByRole('alert').getByText('Les mots de passe ne correspondent pas').waitFor();
      assert.equal(await confirmation.evaluate(n => n === document.activeElement), true);
      assert.equal(requetes, 0);
      if (captures) await installation.screenshot({ path: join(captures, moteur + '-installation.png') });
      await confirmation.fill(motDePasse);
      const reponse = installation.waitForResponse(r => r.url().endsWith('/api/installer'));
      await confirmation.press('Enter');
      const { totp } = await (await reponse).json();
      const secondFacteur = installation.getByLabel('Code à 6 chiffres');
      await secondFacteur.fill(totpCode(totp.secret, Math.floor(Date.now() / 30_000)));
      const confirmationTotp = installation.waitForResponse(r => r.url().endsWith('/api/installer/confirmer'));
      await secondFacteur.press('Enter');
      const { secours } = await (await confirmationTotp).json();
      await installation.getByRole('heading', { name: 'Codes de secours' }).waitFor();
      await installation.close();

      let numero = 0;
      for (const [width, height] of formats) for (const colorScheme of ['light', 'dark']) {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme,
          hasTouch: width < 1200, reducedMotion: 'reduce' });
        try {
          const page = await contexte.newPage();
          // Journal de la page, relevé seulement si l’ouverture des Réglages échoue (#761).
          const traces = [];
          page.on('console', m => { if (m.type() === 'error') traces.push('console: ' + m.text().slice(0, 200)); });
          page.on('pageerror', e => traces.push('erreur de page: ' + e.message.slice(0, 200)));
          page.on('requestfailed', r => traces.push('requête échouée: ' + new URL(r.url()).pathname));
          await page.route('**/*', route => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
          await page.goto(origine);
          const connexion = await page.request.post(origine + '/admin/api/connexion', {
            headers: { Origin: origine }, data: { utilisateur, motDePasse, code2fa: secours[numero++] },
          });
          assert.equal(connexion.status(), 200);
          const chargerNouveautes = page.waitForResponse(r => r.url().endsWith('/api/prive/securite/nouveautes'));
          await page.reload();
          await page.locator('body.session-ouverte').waitFor();
          const bilanConnexion = await chargerNouveautes;
          assert.equal(bilanConnexion.status(), 200);
          if ((await bilanConnexion.json()).lignes.length) {
            const feuille = page.locator('dialog.nouveautes-feuille[open]');
            await feuille.getByRole('button', { name: 'J’ai vu' }).click();
            await feuille.waitFor({ state: 'hidden' });
          }
          // L’accueil se redessine pendant l’appui (sur tablette debout, l’échelle se règle par étapes après la
          // connexion) : le Dock doit garder son icône, sinon le navigateur n’émet aucun clic (#761).
          await page.locator('#dock [data-systeme="reglages"]').hover();
          await page.mouse.down();
          const ancienne = await page.locator('#pages .page').first().elementHandle();
          await page.evaluate(() => dispatchEvent(new Event('resize')));
          await page.waitForFunction(noeud => !noeud.isConnected, ancienne);
          await page.mouse.up();
          const reglages = page.locator('#reglages[open]');
          // Échec rare non reproduit en 10 passages à la suite ni sous CPU ralenti (les Réglages ne s’ouvrent pas) : relever l’état.
          await reglages.locator('#ios-groupes [data-destination="coffre"]').click().catch(async (erreur) => {
            console.log('État à l’échec', moteur, width, colorScheme, await page.evaluate(() => JSON.stringify({
              body: document.body.className,
              dialogues: [...document.querySelectorAll('dialog[open]')].map(d => d.id || d.className),
              menu: Boolean(document.querySelector('.menu-contextuel')),
              editeur: Boolean(document.querySelector('link[href*="editeur.css"]')),
            })), JSON.stringify(traces.slice(-20)));
            throw erreur;
          });
          // Restaurer : le second bloc du coffre (Sauvegarder est à côté).
          const coffre = reglages.locator('.coffre-transfert').filter({ has: page.locator('input[type=file]') });
          const verifier = coffre.getByRole('button', { name: 'Vérifier le fichier' });
          const restaurer = coffre.getByRole('button', { name: 'Restaurer le coffre' });
          const bilan = coffre.locator('.coffre-bilan');
          const remplir = async (saisie = motDePasse) => {
            await coffre.getByLabel('Mot de passe actuel').fill(saisie);
            await coffre.getByLabel('Phrase de passe du fichier').fill(phrase);
          };
          assert.equal(await verifier.isDisabled(), true);
          assert.equal(await restaurer.isDisabled(), true);
          await coffre.locator('input[type=file]').setInputFiles({
            name: nomArchive, mimeType: 'application/json', buffer: tampon,
          });
          await coffre.getByText(nomArchive, { exact: true }).waitFor();
          // Les deux blocs (Sauvegarder, Restaurer) occupent ensemble la largeur du panneau, sans débordement.
          assert.equal(await coffre.evaluate(n => {
            const blocs = n.closest('.coffre-blocs'), panneau = n.closest('.ios-detail-col');
            return n.scrollWidth <= n.clientWidth + 1 && blocs.scrollWidth <= blocs.clientWidth + 1 && blocs.clientWidth >= panneau.clientWidth * 0.85;
          }), true, 'Le coffre occupe la largeur du panneau sans débordement');
          if (numero === 1) {
            await remplir('mot-de-passe-invalide');
            await verifier.press('Enter');
            await bilan.getByText('Mot de passe incorrect.').waitFor();
            assert.equal(await bilan.evaluate(n => n === document.activeElement), true);
            if (captures && width === 390) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}-erreur.png`) });
          }
          await remplir();
          await verifier.press('Enter');
          await bilan.getByText(/à restaurer/).waitFor();
          assert.equal(await restaurer.isEnabled(), true);
          await remplir();
          await restaurer.press('Enter');
          await bilan.getByText(/Restauration terminée/).waitFor();
          assert.equal(await restaurer.isDisabled(), true);
          assert.equal(await verifier.isEnabled(), true);
          assert.equal(await bilan.evaluate(n => n === document.activeElement), true);
          assert.equal(await coffre.evaluate(n => n.scrollWidth <= n.clientWidth + 1), true);
          if (captures) await page.screenshot({ path: join(captures, `${moteur}-${width}-${colorScheme}.png`) });
          console.log(`Vérifié · ${moteur} ${width} × ${height} ${colorScheme}`);
        } finally { await contexte.close(); }
      }
    } finally {
      await navigateur?.close();
      app.admin.closeAllConnections();
      await new Promise(resolve => app.admin.close(resolve));
      await app.arreterModules();
    }
  }
} finally { await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
