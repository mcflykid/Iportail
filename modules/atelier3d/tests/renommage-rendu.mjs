// Recette locale du renommage de l’imprimante (#225). PLAYWRIGHT_MODULE pointe vers une installation Playwright, MOTEUR=webkit
// pour Safari. Le portail réel sert l’interface ; les réponses de l’Atelier sont fictives et rien n’est envoyé à Anycubic.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';

// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: { chromium, webkit } } = await exigerNavigateur('Renommage de l’imprimante', { playwright: true });
const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-renommage-'));
const app = creerApplication({ dossierDonnees, modulesActifs: ['atelier3d'], role: 'tout', env: { DEV: '1' }, journal() {} });
const session = app.auth.creerSession();
const id = 'a'.repeat(32);
const captures = process.env.ATELIER3D_CAPTURES;
if (captures) await mkdir(captures, { recursive: true });
const mesure = valeur => ({ valeur, horodatage: new Date().toISOString(), source: 'cloud_http', fraicheur: 'fraiche' });

try {
  await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const cookie = app.auth.nomCookie + '=' + session.jeton;
  const accueil = await fetch(origine + '/', { headers: { cookie } });
  const politique = accueil.headers.get('Content-Security-Policy');
  const versionWeb = (await accueil.text()).match(/\/app\/main\.js(\?v=[^"]+)/)[1];
  const csrf = app.auth.session({ headers: { cookie } }).csrf;
  for (const [width, height] of [[402, 874], [820, 1180], [1194, 834], [1920, 1080]]) {
    for (const colorScheme of ['light', 'dark']) {
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width <= 1194 });
      try {
        await contexte.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
        const page = await contexte.newPage();
        page.setDefaultTimeout(7500);
        const sorties = [], ecritures = [];
        let commandesActives = true, nom = 'Atelier fictif', retard = null, prevols = 0;
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin === origine) return route.continue();
          sorties.push(url.hostname || url.protocol);
          return route.abort();
        });
        await page.route('**/recette-renommage', route => route.fulfill({
          contentType: 'text/html', headers: { 'Content-Security-Policy': politique },
          body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<link rel="stylesheet" href="/app/jetons.css' + versionWeb + '"><link rel="stylesheet" href="/app/style.css' + versionWeb + '">' +
            '<body class="session-ouverte' + (colorScheme === 'dark' ? ' sombre' : '') + '"><main id="pages" tabindex="-1">' +
            '<button id="ouvrir" type="button">Ouvrir</button></main>',
        }));
        await page.route(origine + '/admin/api/prive/atelier3d/**', async route => {
          const requete = route.request();
          const action = new URL(requete.url()).pathname.split('/atelier3d/')[1];
          if (requete.method() === 'GET' && action === 'etat') return route.fulfill({ json: {
            etat: 'disponible', commandes_actives: commandesActives, imprimante: id, compte_associe: true,
            profil: 'profil_disponible', imprimantes: [{ id, nom }], version: '0.2.33', ace: { boitiers: [] },
            machine: { statut: mesure('au_repos'), buse_c: mesure(24), plateau_c: mesure(22) },
          } });
          if (requete.method() === 'GET') return route.fulfill({ json: action === 'commandes/journal' ? { journal: [] } : {} });
          assert.equal(requete.headers()['x-csrf'], csrf);
          const corps = requete.postDataJSON();
          ecritures.push([action, corps]);
          if (action === 'imprimante/renommer/preparer') {
            prevols++;
            if (retard) await retard;
            // Premier essai : nom identique, refusé par le lecteur (409).
            if (corps.nom === nom) return route.fulfill({ status: 409, json: { ok: false } });
            return route.fulfill({ json: { jeton: 'd'.repeat(32), ancien: nom, nom: corps.nom } });
          }
          if (action === 'imprimante/renommer') {
            assert.deepEqual(corps, { jeton: 'd'.repeat(32) });
            nom = 'Atelier du garage';
            return route.fulfill({ json: { etat: 'acceptee' } });
          }
          return route.fulfill({ status: 403, json: { ok: false } });
        });
        await page.goto(origine + '/recette-renommage');
        await page.evaluate(async ({ csrf, versionWeb }) => {
          const { setCsrf } = await import('/app/connexion.js' + versionWeb);
          setCsrf(csrf);
          const source = document.querySelector('#ouvrir');
          const { ouvrirApp } = await import('/app/modules/atelier3d/atelier3d.js' + versionWeb);
          source.addEventListener('click', () => ouvrirApp({ source, autorise: () => true }));
        }, { csrf, versionWeb });
        await page.getByRole('button', { name: 'Ouvrir', exact: true }).click();
        await page.getByRole('button', { name: 'Réglages', exact: true }).click();
        const reglages = page.getByRole('region', { name: 'Réglages', exact: true });
        // Le nom choisi dans le compte apparaît dans le choix de l’imprimante.
        await reglages.locator('option:checked').filter({ hasText: 'Atelier fictif' }).waitFor({ state: 'attached' });
        const ouvrir = reglages.getByRole('button', { name: 'Renommer l’imprimante', exact: true });
        await ouvrir.waitFor();
        const [l, h] = await ouvrir.evaluate(n => [n.offsetWidth, n.offsetHeight]);
        assert.ok(l >= 44 && h >= 44, `bouton Renommer de 44 px au moins : ${l} × ${h}`);

        await ouvrir.click();
        const feuille = page.getByRole('dialog', { name: 'Renommer l’imprimante', exact: true });
        await feuille.waitFor();
        const champ = feuille.getByLabel('Nouveau nom', { exact: true });
        const verifier = feuille.getByRole('button', { name: 'Vérifier', exact: true });
        assert.equal(await champ.evaluate(n => n === document.activeElement), true, 'le champ reçoit le focus');
        assert.equal(await champ.getAttribute('maxlength'), '64');
        assert.equal(await verifier.isDisabled(), true, 'nom vide');
        await champ.fill('   ');
        assert.equal(await verifier.isDisabled(), true, 'espaces seuls');
        await champ.fill('Atelier fictif');
        await verifier.click();
        await feuille.getByText(/Renommage indisponible : nom identique/).waitFor();
        assert.equal(await feuille.evaluate(n => n.scrollWidth <= n.clientWidth), true, 'aucun débordement');

        // Prévol lent puis « Terminé » : la réponse tardive n’ouvre pas l’étape de confirmation.
        let liberer;
        retard = new Promise(ok => { liberer = ok; });
        await champ.fill('  Atelier du garage ');
        await verifier.click();
        await feuille.getByText('Lecture du nom actuel dans le catalogue…', { exact: true }).waitFor();
        await feuille.getByRole('button', { name: 'Terminé', exact: true }).click();
        await feuille.waitFor({ state: 'hidden' });
        assert.equal(await ouvrir.evaluate(n => n === document.activeElement), true, 'Terminé rend le focus');
        liberer();
        retard = null;
        await page.waitForTimeout(300);
        await ouvrir.click();
        await feuille.waitFor();
        assert.equal(await feuille.getByRole('button', { name: 'Renommer', exact: true }).isVisible(), false, 'réponse caduque ignorée');

        await champ.fill('  Atelier du garage ');
        await verifier.click();
        assert.deepEqual(ecritures.at(-1), ['imprimante/renommer/preparer', { nom: 'Atelier du garage' }]);
        await feuille.getByText('Atelier fictif', { exact: true }).waitFor();
        await feuille.getByText('Atelier du garage', { exact: true }).waitFor();
        // #895 : bouton rouge, sans mot à taper ; le focus va au choix sûr « Modifier le nom ».
        const renommer = feuille.getByRole('button', { name: 'Renommer', exact: true });
        const modifier = feuille.getByRole('button', { name: 'Modifier le nom', exact: true });
        assert.equal(await modifier.evaluate(n => n === document.activeElement), true, 'le focus va à « Modifier le nom »');
        assert.equal(await renommer.isDisabled(), false);
        assert.equal(await feuille.locator('input:visible').count(), 0, 'aucun champ de saisie à l’étape de confirmation');
        assert.notEqual(await renommer.evaluate(n => getComputedStyle(n).color),
          await modifier.evaluate(n => getComputedStyle(n).color), 'le bouton Renommer est rouge');
        if (captures) await page.screenshot({ path: join(captures, `renommage-${process.env.MOTEUR ?? 'chromium'}-${width}-${colorScheme}.png`) });
        const boutons = await feuille.locator('button:visible').evaluateAll(liste => liste.map(n => [n.textContent, n.offsetHeight]));
        assert.ok(boutons.every(([, hauteur]) => hauteur >= 44), `boutons de 44 px : ${JSON.stringify(boutons)}`);
        const terminer = feuille.getByRole('button', { name: 'Terminé', exact: true });
        assert.equal(await terminer.evaluate(n => n.getClientRects().length === 1 && n.scrollWidth <= n.clientWidth &&
          n.offsetHeight < 60), true, '« Terminé » sur une seule ligne');
        await renommer.click();
        await feuille.getByText('Nom modifié et confirmé par le catalogue Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'imprimante/renommer').length, 1);
        await feuille.getByRole('button', { name: 'Terminé', exact: true }).click();
        // La relecture affiche le nouveau nom.
        await reglages.locator('option:checked').filter({ hasText: 'Atelier du garage' }).waitFor({ state: 'attached' });

        // Interrupteur serveur coupé : plus de bouton.
        commandesActives = false;
        // « Actualiser » est rangé dans Réglages › Avancé.
        await reglages.getByRole('button', { name: 'Voir le détail', exact: true }).click();
        await reglages.getByRole('button', { name: 'Actualiser', exact: true }).click();
        await ouvrir.waitFor({ state: 'hidden' });
        assert.ok(prevols >= 3);
        assert.deepEqual(sorties, []);
        console.log(`${process.env.MOTEUR ?? 'chromium'} ${width} × ${height} ${colorScheme} · OK`);
      } finally { await contexte.close(); }
    }
  }
} finally {
  await navigateur.close();
  await app.arreterModules();
  await new Promise(ok => { app.admin.close(ok); app.admin.closeAllConnections(); });
  await rm(dossierDonnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
