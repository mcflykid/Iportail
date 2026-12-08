// Recette locale de la boîte de notifications dans l’Historique de l’Atelier (#227). PLAYWRIGHT_MODULE pointe vers une
// installation Playwright, MOTEUR=webkit pour Safari. Le portail réel sert l’interface ; les réponses de l’Atelier sont
// fictives et rien n’est envoyé à Anycubic.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';

const { playwright: { chromium, webkit } } = await exigerNavigateur('Notifications dans l’Historique', { playwright: true });
const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-historique-notifications-'));
const app = creerApplication({ dossierDonnees, modulesActifs: ['atelier3d'], role: 'tout', env: { DEV: '1' }, journal() {} });
const session = app.auth.creerSession();
const [premiere, seconde] = ['a'.repeat(32), 'b'.repeat(32)];
const captures = process.env.ATELIER3D_CAPTURES;
if (captures) await mkdir(captures, { recursive: true });
const mesure = valeur => ({ valeur, horodatage: new Date().toISOString(), source: 'cloud_http', fraicheur: 'fraiche' });
const cle = n => n.toString(16).padStart(32, '0');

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
        const sorties = [], lectures = [];
        let commandesActives = true, imprimante = premiere;
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin === origine) return route.continue();
          sorties.push(url.hostname || url.protocol);
          return route.abort();
        });
        await page.route('**/recette-historique', route => route.fulfill({
          contentType: 'text/html', headers: { 'Content-Security-Policy': politique },
          body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<link rel="stylesheet" href="/app/jetons.css' + versionWeb + '"><link rel="stylesheet" href="/app/style.css' + versionWeb + '">' +
            '<body class="session-ouverte' + (colorScheme === 'dark' ? ' sombre' : '') + '"><main id="pages" tabindex="-1">' +
            '<button id="ouvrir" type="button">Ouvrir</button></main>',
        }));
        await page.route(origine + '/admin/api/prive/atelier3d/**', async route => {
          const requete = route.request();
          const url = new URL(requete.url());
          const action = url.pathname.split('/atelier3d/')[1];
          if (requete.method() === 'GET' && action === 'etat') return route.fulfill({ json: {
            etat: 'disponible', commandes_actives: commandesActives, imprimante, compte_associe: true,
            profil: 'profil_disponible', imprimantes: [{ id: premiere, nom: 'Atelier fictif' }, { id: seconde, nom: 'Seconde' }],
            version: '0.2.33', ace: { boitiers: [] },
            machine: { statut: mesure('au_repos'), buse_c: mesure(24), plateau_c: mesure(22) },
          } });
          if (requete.method() === 'GET' && action === 'notifications') {
            lectures.push(url.searchParams.get('imprimante'));
            const autre = url.searchParams.get('imprimante') !== premiere;
            return route.fulfill({ json: { etat: 'disponible', source: 'slicer', page: 1, suite: false, non_lus: autre ? 0 : 2,
              notifications: autre ? [] : [
                { cle: cle(1), resultat: 'terminee', nom: 'cube.gcode', imprimante: 'Atelier fictif', date: '2026-01-01T08:00:00+00:00', lu: false, code_erreur: null, raison: '' },
                { cle: cle(2), resultat: 'echec', nom: 'vase.gcode', imprimante: 'Atelier fictif', date: null, lu: false, code_erreur: 1201, raison: 'Problème de filament.' },
              ] } });
          }
          if (requete.method() === 'GET' && action === 'historique') {
            return route.fulfill({ json: { etat: 'disponible', impressions: [], suite: false } });
          }
          if (requete.method() === 'GET') return route.fulfill({ json: action === 'commandes/journal' ? { journal: [] } : {} });
          assert.equal(requete.headers()['x-csrf'], csrf);
          return route.fulfill({ status: 403, json: { ok: false } });
        });
        await page.goto(origine + '/recette-historique');
        await page.evaluate(async ({ csrf, versionWeb }) => {
          const { setCsrf } = await import('/app/connexion.js' + versionWeb);
          setCsrf(csrf);
          const source = document.querySelector('#ouvrir');
          const { ouvrirApp } = await import('/app/modules/atelier3d/atelier3d.js' + versionWeb);
          source.addEventListener('click', () => ouvrirApp({ source, autorise: () => true }));
        }, { csrf, versionWeb });
        await page.getByRole('button', { name: 'Ouvrir', exact: true }).click();
        // La barre des rubriques reste sur une ligne et le bouton Historique garde son nom.
        const historique = page.getByRole('button', { name: 'Historique', exact: true });
        // L’actualisation de l’état se fait depuis le Résumé ; le retour dans l’Historique relit la vue affichée.
        const actualiserEtat = async () => {
          await page.getByRole('button', { name: 'Maintenant', exact: true }).click();
          const reponse = page.waitForResponse(r => r.url().endsWith('/atelier3d/etat'));
          await page.locator('.atelier3d-entete').getByRole('button', { name: 'Actualiser', exact: true }).click();
          await reponse;
          await historique.click();
        };
        await historique.click();
        const voirNotifications = page.getByRole('button', { name: /^Notifications/ });
        await voirNotifications.waitFor();
        assert.equal(lectures.length, 0, 'aucune lecture des notifications avant de les afficher');
        await voirNotifications.click();
        const boite = page.getByRole('region', { name: 'Notifications Anycubic', exact: true });
        await boite.getByText('cube.gcode', { exact: true }).waitFor();
        assert.deepEqual(lectures, [premiere]);
        await page.getByRole('button', { name: 'Notifications, 2 non lues', exact: true }).waitFor();
        assert.equal(await voirNotifications.getAttribute('aria-pressed'), 'true');
        assert.equal(await page.getByRole('button', { name: 'Impressions', exact: true }).getAttribute('aria-pressed'), 'false');
        const bascule = page.getByRole('group', { name: 'Contenu de l’historique', exact: true });
        assert.equal(await bascule.evaluate(n => n.offsetHeight < 60), true, 'bascule sur une ligne');
        const segments = page.getByRole('group', { name: 'Rubriques de l’Atelier 3D', exact: true });
        assert.equal(await segments.evaluate(n => n.offsetHeight < 60), true, 'rubriques sur une ligne');
        assert.equal(await boite.getByRole('checkbox').count(), 2);
        const section = page.locator('#atelier3d-historique');
        assert.equal(await section.evaluate(n => n.scrollWidth <= n.clientWidth), true, 'aucun débordement');
        if (captures) await page.screenshot({ path: join(captures, `historique-notifications-${process.env.MOTEUR ?? 'chromium'}-${width}-${colorScheme}.png`) });

        // Commandes coupées : consultation seule.
        commandesActives = false;
        await actualiserEtat();
        await boite.getByRole('checkbox').first().waitFor({ state: 'detached' });
        assert.equal(await boite.getByRole('button', { name: 'Marquer comme lu' }).isVisible(), false);

        // Changement d’imprimante : rien de l’ancienne sélection ne reste affiché.
        imprimante = seconde;
        await actualiserEtat();
        await page.waitForFunction(() => !document.querySelector('.atelier3d-notifications-anycubic .atelier3d-notification'));
        await page.getByRole('button', { name: 'Notifications', exact: true }).waitFor();
        await boite.getByText('Aucune notification.', { exact: true }).waitFor();
        assert.equal(lectures.at(-1), seconde);

        // Retour aux impressions au clavier : le focus reste sur la bascule.
        const voirImpressions = page.getByRole('button', { name: 'Impressions', exact: true });
        await voirImpressions.press('Enter');
        assert.equal(await voirImpressions.evaluate(n => n === document.activeElement), true);
        assert.equal(await boite.isVisible(), false);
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
