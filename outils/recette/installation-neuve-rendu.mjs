// Installer Chromium et WebKit avec la version de Playwright choisie, puis exécuter
// PLAYWRIGHT_MODULE=/chemin/vers/playwright/index.mjs node outils/recette/installation-neuve-rendu.mjs
// Ce banc utilise l’application Node réelle et un dossier neuf par cas.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../server/index.js';
import { totpCode } from '../../server/auth.js';
import { exigerNavigateur } from '../navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Installation neuve', { playwright: true });

const importe = PLAYWRIGHT;
const playwright = importe.chromium ? importe : importe.default;
const tailles = [
  ['téléphone', { width: 390, height: 844 }, true],
  ['tablette', { width: 820, height: 1180 }, true],
  ['bureau', { width: 1440, height: 900 }, false],
];
const utilisateur = 'recette-initiale';

async function ouvrir(dossierDonnees, journaux, env = {}) {
  const app = creerApplication({ dossierDonnees, env: { ROLE: 'unique', NODE_ENV: 'production', DEV: '1', ...env },
    journal: (message) => journaux.push(message), appelerHttp: async () => { throw new Error('Appel tiers indisponible en recette.'); } });
  await new Promise((ok, erreur) => {
    app.admin.once('error', erreur);
    app.admin.listen(0, '127.0.0.1', ok);
  });
  return {
    origine: 'http://127.0.0.1:' + app.admin.address().port,
    async fermer() {
      app.admin.closeAllConnections();
      await new Promise(ok => app.admin.close(ok));
      await app.supervision.arreter();
      await app.arreterModules();
    },
  };
}

async function verifierLargeur(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'débordement horizontal');
}

async function recette(navigateur, viewport, hasTouch, colorScheme) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-recette-neuve-'));
  const journaux = [];
  const motDePasse = randomBytes(24).toString('hex');
  let serveur, contexte, etape = 'démarrage';
  try {
    contexte = await navigateur.newContext({ viewport, hasTouch, colorScheme, locale: 'fr-FR', serviceWorkers: 'block' });
    const page = await contexte.newPage();
    const action = hasTouch ? 'tap' : 'click';
    page.setDefaultTimeout(5000);
    etape = 'diagnostic HTTPS';
    serveur = await ouvrir(dossier, journaux, { COOKIE_SECURE: '1' });
    let origine = serveur.origine;
    await page.route('**/*', route => route.request().url().startsWith(origine + '/') ? route.continue() : route.abort());
    assert.equal((await page.goto(origine + '/admin/')).status(), 200);
    await page.getByRole('heading', { name: /HTTPS requis/ }).waitFor();
    assert.equal(await page.locator('form').count(), 0);
    await page.keyboard.press('Tab');
    // Sur macOS, WebKit atteint les liens avec Option-Tab si la navigation clavier complète est désactivée.
    if (process.platform === 'darwin' && navigateur.browserType().name() === 'webkit'
      && await page.evaluate(() => document.activeElement === document.body)) {
      await page.keyboard.press('Alt+Tab');
    }
    assert.equal(await page.getByRole('link', { name: 'l’assistant HTTPS local' }).evaluate(el => el === document.activeElement), true);
    await verifierLargeur(page);
    await serveur.fermer();
    etape = 'démarrage en profil local';
    serveur = await ouvrir(dossier, journaux);
    origine = serveur.origine;
    const amorce = await readFile(join(dossier, 'code-installation'), 'utf8').catch((erreur) => {
      if (erreur.code !== 'ENOENT') throw erreur;
      return null;
    });
    // Compatibilité avec les versions où le code était remis dans les journaux du processus.
    const code = amorce?.trim() ?? journaux.map(ligne => /: ([A-Z0-9]{4}-[A-Z0-9]{4})$/.exec(ligne)?.[1]).find(Boolean);
    assert.ok(code);
    const reglages = page.getByRole('contentinfo', { name: 'Dock' }).getByRole('button', { name: 'Réglages', exact: true });
    etape = 'accueil visiteur';
    assert.equal((await page.goto(origine)).status(), 200);
    assert.equal((await page.request.get(origine + '/admin/api/prive/modules')).status(), 401);
    etape = 'ouvrir Réglages';
    await reglages[action]();
    etape = 'ouvrir la carte Visiteur';
    await page.getByRole('button', { name: /Visiteur/ })[action]();
    etape = 'assistant et compte';
    await page.waitForURL('**/admin/');
    await verifierLargeur(page);
    // Parcours débutant (#646) : étape annoncée, commande du journal visible, repli dépliable au clavier sans débordement.
    await page.getByText('Étape 1 sur 3', { exact: true }).waitFor();
    await page.getByText('docker compose logs portail', { exact: true }).waitFor();
    const repli = page.getByText('Pas de code dans le journal ?', { exact: true });
    await repli.focus();
    await page.keyboard.press('Enter');
    await page.getByText(/^docker compose exec -u 1000 portail cat/).waitFor();
    await verifierLargeur(page);
    // Saisie tolérante : minuscules et sans tiret.
    await page.getByLabel('Code d’installation', { exact: true }).fill(code.replace('-', '').toLowerCase());
    await page.getByLabel(/Nom d’utilisateur/).fill(utilisateur);
    await page.getByLabel(/Nouveau mot de passe/).fill(motDePasse);
    await page.getByLabel('Confirmer le mot de passe', { exact: true }).fill(motDePasse);
    await page.getByRole('button', { name: 'Créer le compte', exact: true })[action]();
    etape = 'double authentification';
    const champ = page.getByLabel('Code à 6 chiffres', { exact: true });
    await champ.waitFor();
    await page.getByText('Étape 2 sur 3', { exact: true }).waitFor();
    assert.ok(await champ.evaluate(el => el === document.activeElement));
    const cle = (await page.locator('.cle').textContent()).replace(/\s/g, '');
    await champ.fill(totpCode(cle, Math.floor(Date.now() / 30_000)));
    await page.getByRole('button', { name: 'Activer', exact: true })[action]();
    const secours = page.locator('.secours li');
    await secours.first().waitFor();
    assert.equal(await secours.count(), 8);
    await page.getByText('Étape 3 sur 3', { exact: true }).waitFor();
    const codeSecours = await secours.first().textContent();
    assert.ok(journaux.every(message => [cle, codeSecours, motDePasse].every(secret => !message.includes(secret))));
    // Seul le code d’installation, temporaire, est écrit dans le journal (#646), et sur sa seule ligne dédiée.
    assert.ok(journaux.every(message => !message.includes(code) || message.includes('Code d’installation : ' + code)));
    await verifierLargeur(page);
    await page.getByRole('button', { name: 'J’ai noté mes codes' })[action]();
    await page.getByRole('link', { name: 'Ouvrir le portail pour se connecter' })[action]();
    etape = 'persistance et connexion';
    await serveur.fermer();
    serveur = await ouvrir(dossier, journaux);
    origine = serveur.origine;
    await page.goto(origine);
    await reglages[action]();
    await page.getByRole('button', { name: /Visiteur/ })[action]();
    const connexion = page.getByRole('dialog', { name: 'Connexion administrateur' });
    await connexion.getByLabel('Nom d’utilisateur').fill(utilisateur);
    await connexion.getByLabel('Mot de passe', { exact: true }).fill(motDePasse);
    await connexion.getByLabel('Code à 6 chiffres ou de secours').fill(codeSecours);
    await connexion.getByRole('button', { name: 'Se connecter', exact: true })[action]();
    // L’accueil n’affiche plus le nom du compte : la fermeture de la fenêtre, puis l’API privée en 200, prouvent la session.
    await connexion.waitFor({ state: 'hidden' });
    etape = 'administration';
    assert.equal((await page.request.get(origine + '/admin/api/prive/modules')).status(), 200);
    // Sans le mode avancé, cette route renvoie vers l’interface courante du portail.
    assert.equal((await page.goto(origine + '/admin/?avance')).status(), 200);
    await page.getByText('Vous êtes connecté.', { exact: true }).waitFor();
    await verifierLargeur(page);
  } catch {
    // Les erreurs des pilotes peuvent contenir les valeurs saisies dans les formulaires.
    throw new Error('Échec de la recette à l’étape « ' + etape + ' ».');
  } finally {
    await contexte?.close();
    await serveur?.fermer();
    await rm(dossier, { recursive: true, force: true });
  }
}

for (const moteur of ['chromium', 'webkit']) {
  const navigateur = await playwright[moteur].launch({ headless: true });
  try {
    for (const [nom, viewport, tactile] of tailles) {
      for (const theme of ['light', 'dark']) {
        await recette(navigateur, viewport, tactile, theme);
        console.log(moteur, nom, theme, 'réussi');
      }
    }
  } finally { await navigateur.close(); }
}
