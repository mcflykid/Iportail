// Recette locale de la boîte de notifications Anycubic (#227). PLAYWRIGHT_MODULE pointe vers une installation Playwright,
// MOTEUR=webkit pour Safari. Le portail réel sert l’interface ; les réponses de l’Atelier sont fictives et rien n’est envoyé
// à Anycubic. Le module est monté seul ; son raccord dans l’Historique est vérifié par historique-notifications-rendu.mjs.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';

const { playwright: { chromium, webkit } } = await exigerNavigateur('Notifications Anycubic', { playwright: true });
const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-notifications-'));
const app = creerApplication({ dossierDonnees, modulesActifs: ['atelier3d'], role: 'tout', env: { DEV: '1' }, journal() {} });
const session = app.auth.creerSession();
const captures = process.env.ATELIER3D_CAPTURES;
if (captures) await mkdir(captures, { recursive: true });
const cle = n => n.toString(16).padStart(32, '0');
const NOTIFICATIONS = [
  { cle: cle(1), resultat: 'terminee', nom: 'cube.gcode', imprimante: 'Atelier fictif', date: '2026-01-01T08:00:00+00:00', lu: false, code_erreur: null, raison: '' },
  { cle: cle(2), resultat: 'echec', nom: 'vase-<img src=x onerror=alert(1)>.gcode', imprimante: 'Atelier fictif',
    date: '2026-01-01T09:30:00+00:00', lu: true, code_erreur: 1201, raison: 'Problème de filament. Rechargez le filament.' },
  { cle: cle(3), resultat: 'pause', nom: 'support-' + 'tres-long-'.repeat(12) + '.gcode', imprimante: 'Kobra S1',
    date: null, lu: false, code_erreur: null, raison: 'Pause demandée par l’utilisateur' },
];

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
        let liste = NOTIFICATIONS.map(n => ({ ...n })), lectures = 0;
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin === origine) return route.continue();
          sorties.push(url.hostname || url.protocol);
          return route.abort();
        });
        await page.route('**/recette-notifications', route => route.fulfill({
          contentType: 'text/html', headers: { 'Content-Security-Policy': politique },
          body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
            '<link rel="stylesheet" href="/app/jetons.css' + versionWeb + '"><link rel="stylesheet" href="/app/style.css' + versionWeb + '">' +
            '<link rel="stylesheet" href="/app/modules/atelier3d/atelier3d.css' + versionWeb + '">' +
            '<body class="session-ouverte' + (colorScheme === 'dark' ? ' sombre' : '') + '"><main id="pages" tabindex="-1">' +
            '</main><dialog id="fenetre" class="atelier3d-fenetre" aria-label="Historique">' +
            '<div class="atelier3d-contenu"><p id="pastille">Notifications</p><div id="boite"></div></div></dialog>',
        }));
        await page.route(origine + '/admin/api/prive/atelier3d/**', async route => {
          const requete = route.request();
          const action = new URL(requete.url()).pathname.split('/atelier3d/')[1];
          if (requete.method() === 'GET' && action === 'notifications') {
            assert.equal(new URL(requete.url()).search, '?page=1&imprimante=' + 'a'.repeat(32));
            lectures++;
            return route.fulfill({ json: { etat: 'disponible', source: 'slicer', page: 1, notifications: liste,
              non_lus: liste.filter(n => n.lu === false).length, suite: false } });
          }
          assert.equal(requete.headers()['x-csrf'], csrf);
          const corps = requete.postDataJSON();
          ecritures.push([action, corps]);
          if (action === 'notifications/lire') {
            liste = liste.map(n => corps.cles.includes(n.cle) ? { ...n, lu: true } : n);
            return route.fulfill({ json: { etat: 'acceptee' } });
          }
          if (action === 'notifications/effacer/preparer') return route.fulfill({ json: { jeton: 'e'.repeat(32), nombre: corps.cles.length } });
          if (action === 'notifications/effacer') {
            assert.deepEqual(corps, { jeton: 'e'.repeat(32) });
            if (ecritures.filter(([a]) => a === 'notifications/effacer').length === 1) {
              return route.fulfill({ json: { etat: 'occupee' } });
            }
            liste = liste.filter(n => n.cle !== cle(3));
            return route.fulfill({ json: { etat: 'acceptee' } });
          }
          return route.fulfill({ status: 403, json: { ok: false } });
        });
        await page.goto(origine + '/recette-notifications');
        await page.evaluate(async ({ csrf, versionWeb }) => {
          const { setCsrf } = await import('/app/connexion.js' + versionWeb);
          setCsrf(csrf);
          const { creerNotificationsAnycubic, complementNonLus } =
            await import('/app/modules/atelier3d/notifications-anycubic.js' + versionWeb);
          window.commandes = true;
          const boite = creerNotificationsAnycubic(() => window.commandes,
            n => { document.querySelector('#pastille').textContent = 'Notifications' + complementNonLus(n); }, () => 'a'.repeat(32));
          window.boite = boite;
          document.querySelector('#boite').append(boite.element);
          document.querySelector('#fenetre').showModal();
          await boite.lire(1);
        }, { csrf, versionWeb });

        const section = page.getByRole('region', { name: 'Notifications Anycubic', exact: true });
        const items = section.getByRole('list').getByRole('listitem');
        await items.first().waitFor();
        assert.equal(await items.count(), 3);
        assert.equal(await page.locator('#pastille').textContent(), 'Notifications, 2 non lues');
        // Texte Cloud rendu en texte : aucune balise injectée.
        assert.equal(await section.locator('img').count(), 0);
        await section.getByText('vase-<img src=x onerror=alert(1)>.gcode', { exact: true }).waitFor();
        assert.equal(await section.evaluate(n => n.scrollWidth <= n.clientWidth), true, 'aucun débordement');

        const hauteurs = await section.locator('button:visible, select:visible').evaluateAll(l => l.map(n => [n.textContent, n.offsetHeight]));
        assert.ok(hauteurs.every(([, h]) => h >= 44), `contrôles de 44 px : ${JSON.stringify(hauteurs)}`);
        const lecture = section.getByRole('group', { name: 'Lecture', exact: true });
        assert.equal(await lecture.evaluate(n => n.offsetHeight < 60), true, '« Toutes | Non lues » sur une ligne');
        // Filtres locaux.
        await section.getByRole('button', { name: 'Non lues', exact: true }).click();
        assert.equal(await items.count(), 2);
        await section.getByLabel('Résultat', { exact: true }).selectOption('echec');
        await section.getByText('Aucune notification pour ces filtres sur cette page.', { exact: true }).waitFor();
        await section.getByLabel('Résultat', { exact: true }).selectOption('');
        await section.getByRole('button', { name: 'Toutes', exact: true }).click();
        assert.equal(await items.count(), 3);

        // Sélection : cible tactile de 44 px, nom accessible = contenu.
        const caseCube = section.getByRole('checkbox', { name: /cube\.gcode/ });
        const [, hauteur] = await section.locator('.atelier3d-notification-choix').first()
          .evaluate(n => [n.offsetWidth, n.offsetHeight]);
        assert.ok(hauteur >= 44, `fiche sélectionnable de 44 px au moins : ${hauteur}`);
        const marquer = section.getByRole('button', { name: 'Marquer comme lu', exact: true });
        assert.equal(await marquer.isDisabled(), true);
        await caseCube.check();
        await marquer.click();
        await page.locator('#pastille').filter({ hasText: 'Notifications, 1 non lue' }).waitFor();
        assert.deepEqual(ecritures.at(-1), ['notifications/lire', { cles: [cle(1)] }]);

        // Effacement : bouton rouge sans mot à taper (#895), réessai avec le même jeton si le lecteur est occupé.
        await section.getByRole('checkbox', { name: /support-/ }).check();
        if (captures) await page.screenshot({ path: join(captures, `notifications-liste-${process.env.MOTEUR ?? 'chromium'}-${width}-${colorScheme}.png`) });
        await section.getByRole('button', { name: 'Effacer…', exact: true }).click();
        const dialogue = page.getByRole('dialog', { name: 'Effacer des notifications', exact: true });
        await dialogue.waitFor();
        await dialogue.getByText('1 notification sera effacée de votre compte Anycubic. Cette action est définitive.').waitFor();
        const confirmer = dialogue.getByRole('button', { name: 'Effacer les notifications', exact: true });
        const annuler = dialogue.getByRole('button', { name: 'Annuler', exact: true });
        assert.equal(await annuler.evaluate(n => n === document.activeElement), true, 'le focus va au choix sûr « Annuler »');
        assert.equal(await dialogue.locator('input').count(), 0, 'aucun champ de saisie');
        assert.equal(await confirmer.isEnabled(), true);
        assert.notEqual(await confirmer.evaluate(n => getComputedStyle(n).color),
          await annuler.evaluate(n => getComputedStyle(n).color), 'le bouton d’effacement est rouge');
        assert.equal(await dialogue.evaluate(n => n.scrollWidth <= n.clientWidth), true, 'dialogue sans débordement');
        const boutons = await dialogue.locator('button:visible').evaluateAll(l => l.map(n => n.offsetHeight));
        assert.ok(boutons.every(h => h >= 44), `boutons de 44 px : ${boutons}`);
        if (captures) await page.screenshot({ path: join(captures, `notifications-${process.env.MOTEUR ?? 'chromium'}-${width}-${colorScheme}.png`) });
        // Annuler oublie le jeton ; il faut reprendre la préparation.
        await dialogue.getByRole('button', { name: 'Annuler', exact: true }).click();
        await dialogue.waitFor({ state: 'hidden' });
        await section.getByRole('button', { name: 'Effacer…', exact: true }).click();
        await dialogue.waitFor();
        await confirmer.click();
        await dialogue.getByText('Une autre opération est en cours. Réessayez dans quelques secondes.').waitFor();
        assert.equal(await confirmer.isEnabled(), true, 'réessai possible avec le même jeton');
        await confirmer.click();
        await section.getByText('Notifications effacées et confirmées par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'notifications/effacer').length, 2);
        assert.equal(ecritures.filter(([a]) => a === 'notifications/effacer/preparer').length, 2);
        assert.equal(await items.count(), 2);
        assert.equal(await page.locator('#pastille').textContent(), 'Notifications');

        // Commandes coupées : consultation seule, aucune case ni action.
        await page.evaluate(() => { window.commandes = false; window.boite.actualiser(); });
        assert.equal(await section.getByRole('checkbox').count(), 0);
        assert.equal(await section.getByRole('button', { name: 'Marquer comme lu' }).isVisible(), false);
        // Compte dissocié : plus rien de l’ancien compte.
        await page.evaluate(() => window.boite.oublier());
        assert.equal(await items.count(), 0);
        assert.ok(lectures >= 3);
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
