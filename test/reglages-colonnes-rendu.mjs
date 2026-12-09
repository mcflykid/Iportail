// Recette locale : PLAYWRIGHT_MODULE désigne une installation existante, hors du portail.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Alignement des colonnes de Réglages', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-reglages-colonnes-'));
const formats = [[1818, 874, 2], [1825, 874, 2], [1440, 900, 2], [1180, 820, 2], [820, 1180, 1], [390, 844, 1]];
const rubriques = ['general', 'securite', 'apparence', 'multitache', 'accessibilite', 'accueil', 'recherche'];
const ecarts = [];
let app;

try {
  const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  disposition.reglages.apparence = 'automatique';
  disposition.reglages.apparenceAuto = { mode: 'systeme' };
  disposition.reglages.accessibilite = { tailleTexte: 80 };
  disposition.reglages.intensiteVerre = 90;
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
      for (const [width, height, nombre] of formats) for (const colorScheme of ['light', 'dark']) {
        const profil = `${moteur} ${width}×${height} ${colorScheme}`;
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme,
          reducedMotion: 'reduce', hasTouch: width < 600 });
        try {
          const page = await contexte.newPage();
          const erreurs = [];
          page.on('pageerror', (erreur) => erreurs.push(erreur.message));
          await page.route('**/*', (route) => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
          await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
            (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
          // Rechargement après la fin des premières requêtes : sinon WebKit signale chaque requête coupée comme une erreur.
          await page.goto(origine, { waitUntil: 'networkidle' });
          const connexion = await page.request.post(origine + '/admin/api/connexion', { data: { utilisateur, motDePasse },
            headers: { Origin: origine } });
          assert.equal(connexion.status(), 200);
          await page.reload();
          await page.locator('body.session-ouverte').waitFor();
          assert.equal(await page.locator('body').evaluate((n) => n.classList.contains('sombre')), colorScheme === 'dark');
          await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--echelle-texte').trim() === '0.8');
          await page.locator('#dock [data-systeme="reglages"]').click();
          const fenetre = page.locator('#reglages.app-plein-ecran[open]');
          await fenetre.waitFor();
          const colonnes = fenetre.locator('.ios-detail-contenu > .ios-colonnes');
          const activer = (bouton) => width < 600 ? bouton.tap() : bouton.click();
          const mesurer = async (rubrique, sansTitre = false) => {
            const groupes = await colonnes.locator(':scope > .ios-groupe').evaluateAll((noeuds) => noeuds.map((groupe) => {
              const { left } = groupe.getBoundingClientRect();
              const premier = groupe.querySelector(':scope > .ios-titre-groupe, :scope > .ios-liste');
              return { x: Math.round(left), haut: premier.getBoundingClientRect().top,
                position: groupe.offsetTop, taille: groupe.offsetHeight, marge: parseFloat(getComputedStyle(groupe).marginBlockEnd),
                titre: premier.classList.contains('ios-titre-groupe'),
                cadre: [groupe.getBoundingClientRect().top, groupe.getBoundingClientRect().height] };
            }));
            const premiers = [...new Set(groupes.map((g) => g.x))].map((x) => groupes.find((g) => g.x === x));
            assert.equal(premiers.length, nombre, profil + ' · ' + rubrique);
            if (sansTitre) assert.ok(premiers.every((g) => !g.titre), profil + ' · groupes sans titre');
            const hautColonnes = await colonnes.evaluate((n) => n.getBoundingClientRect().top);
            assert.ok(Math.abs(premiers[0].haut - hautColonnes) <= 1, profil + ' · ' + rubrique + ' · départ sous le bandeau');
            if (nombre === 1) {
              for (let i = 1; i < groupes.length; i++) {
                const precedent = groupes[i - 1];
                // « Écran d’accueil et Dock » et Accessibilité sont resserrés en colonne unique pour tenir sur l’écran
                // (fenetre-reglages.css, polices plus hautes sous Linux).
                const attendu = rubrique === 'accueil' ? 14 : rubrique === 'accessibilite' ? 12 : 22;
                assert.ok(Math.abs(precedent.marge - attendu) <= 1, profil + ' · ' + rubrique + ' · marge basse');
                // Espace affiché, ramené à l’échelle de la fenêtre : sous WebKit, offsetTop et offsetHeight s’arrondissent mal.
                const espace = (groupes[i].cadre[0] - precedent.cadre[0] - precedent.cadre[1]) * precedent.taille / precedent.cadre[1];
                assert.ok(Math.abs(espace - attendu) <= 1, profil + ' · ' + rubrique + ' · espacement vertical de ' + espace + ' px');
              }
            } else {
              const ecart = Math.round(premiers[1].haut - premiers[0].haut);
              if (Math.abs(ecart) > 1) {
                const constat = `${profil} · ${rubrique} · ${ecart} px`;
                console.log(constat);
                ecarts.push(constat);
              }
            }
          };
          for (const rubrique of rubriques) {
            const bouton = rubrique === 'securite' ? '.compte-portail' : `#ios-groupes [data-destination="${rubrique}"]`;
            await activer(fenetre.locator(bouton));
            await colonnes.waitFor();
            if (rubrique === 'general') {
              await colonnes.getByText('Informations', { exact: true }).waitFor();
              const groupesSansTitre = colonnes.locator('.ios-groupe').filter({ hasNot: page.locator('.ios-titre-groupe') });
              assert.equal(await groupesSansTitre.count(), 1, profil + ' · Général · groupe sans titre');
            }
            await mesurer(rubrique);
            if (rubrique === 'multitache') {
              await colonnes.locator('.ios-titre-groupe').evaluateAll((titres) => titres.forEach((titre) => titre.remove()));
              await mesurer(rubrique + ' sans titre', true);
            }
            if (width < 600) await activer(fenetre.locator('.ios-retour').first());
          }
          assert.deepEqual(erreurs, [], profil);
          console.log(profil + ' · ' + rubriques.length + ' rubriques mesurées');
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
  assert.deepEqual(ecarts, [], 'écarts entre le premier élément visible de chaque colonne');
} finally {
  await app?.arreterModules?.();
  if (app?.admin.listening) {
    app.admin.closeAllConnections();
    await new Promise((resolve) => app.admin.close(resolve));
  }
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
