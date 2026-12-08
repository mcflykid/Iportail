// Portail complet sur un volume fictif, avec les routes de session et leurs gardes réelles.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Verrou de session', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-verrou-navigateur-'));
const app = creerApplication({ role: 'prive', dossierDonnees: dossier, env: {}, journal() {} });
const ETAT = '/admin/api/etat';
const DISPOSITION = '/admin/api/disposition';
const CENTRE = '/admin/api/prive/notifications/centre';
const NON_LUES = '/admin/api/prive/notifications/non-lues';
const VERROU = '/admin/api/prive/securite/verrouiller';
const OUVRIR = '/admin/api/prive/securite/deverrouiller';
const formats = [[1440, 900], [900, 1180], [390, 844]];
const { expect } = playwright;

async function ajouterPage(onglet) {
  await onglet.locator('#barre').getByRole('button', { name: 'Modifier l’écran d’accueil' }).click();
  await onglet.getByRole('button', { name: 'Modifier les pages' }).click();
  await onglet.getByRole('dialog', { name: 'Modifier les pages' }).getByRole('button', { name: 'Nouvelle page', exact: true }).click();
  await expect(onglet.locator('#barre [role="status"]')).toContainText('Ajoutez une app ou un widget');
}

try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  for (const moteur of ['chromium', 'webkit']) {
    const navigateur = await playwright[moteur].launch();
    try {
      for (const [width, height] of formats) for (const colorScheme of ['light', 'dark']) {
        const contexte = await navigateur.newContext({
          viewport: { width, height }, colorScheme, hasTouch: width < 600, reducedMotion: 'reduce',
        });
        try {
          const { jeton } = app.auth.creerSession();
          await contexte.addInitScript(({ hote, sansCanal }) => {
            if (location.origin !== hote) return;
            sessionStorage.setItem('iportail-verrou', '1');
            if (sansCanal) window.BroadcastChannel = undefined;
          }, { hote: origine, sansCanal: width === 390 && colorScheme === 'dark' });
          await contexte.addCookies([{ name: app.auth.nomCookie, value: jeton, url: origine, httpOnly: true }]);
          const avecEditeur = width === 1440;
          const viaPages = colorScheme === 'dark';
          if (avecEditeur && viaPages) {
            // Le volume est partagé par les scénarios : chaque conflit repart des mêmes valeurs.
            const { csrf } = await contexte.request.get(origine + ETAT).then(r => r.json());
            const data = await contexte.request.get(origine + DISPOSITION).then(r => r.json());
            data.reglages.apparence = 'automatique';
            const rep = await contexte.request.put(origine + DISPOSITION, { data, headers: { Origin: origine, 'X-CSRF': csrf } });
            assert.equal(rep.status(), 200);
          }
          await contexte.route(origine + '/admin/api/prive/securite/nouveautes', r => r.fulfill({ json: { lignes: [] } }));
          await contexte.route(origine + NON_LUES, async r => {
            const reponse = await r.fetch();
            assert.equal(reponse.status(), 200);
            assert.deepEqual(Object.keys(await reponse.json()), ['nonLues']);
            await r.fulfill({ response: reponse, json: { nonLues: 2 } });
          });
          const page = await contexte.newPage(), autre = await contexte.newPage();
          const erreurs = [];
          for (const onglet of [page, autre]) onglet.on('pageerror', e => erreurs.push(e.message));
          await page.goto(origine);
          await autre.goto(origine);
          const accueil = onglet => onglet.locator('body');
          const ecran = onglet => onglet.getByRole('dialog', { name: 'Portail verrouillé' });
          await expect(accueil(page)).toHaveClass(/session-ouverte/);
          await expect(accueil(autre)).toHaveClass(/session-ouverte/);
          await expect(ecran(page)).toHaveCount(0);
          const initial = await contexte.request.get(origine + ETAT).then(r => r.json());
          assert.equal(initial.verrouillee, false);
          const entetes = { Origin: origine, 'X-CSRF': initial.csrf };

          const pagesAccueil = onglet => onglet.locator('#pages > .page[data-page-id]')
            .evaluateAll(pages => pages.map(p => p.dataset.pageId));
          const pagesServeur = async () => (await contexte.request.get(origine + DISPOSITION).then(r => r.json())).pages.map(p => p.id);
          const pagesAvant = avecEditeur ? await pagesServeur() : [];
          let pageBrouillon;
          if (avecEditeur) {
            await autre.locator('#cadenas').click();
            await expect(accueil(autre)).toHaveClass(/(?:^|\s)edition(?:\s|$)/);
            const pagesEditeur = await pagesAccueil(autre);
            if (viaPages) {
              await autre.locator('#barre').getByRole('button', { name: 'Modifier l’écran d’accueil' }).click();
              await autre.getByRole('button', { name: 'Personnaliser', exact: true }).click();
              await autre.getByRole('radio', { name: 'Clair', exact: true }).click();
              await autre.keyboard.press('Escape');
            }
            await ajouterPage(autre);
            const nouvellesPages = (await pagesAccueil(autre)).filter(id => !pagesEditeur.includes(id));
            assert.equal(nouvellesPages.length, 1);
            [pageBrouillon] = nouvellesPages;
          }

          const centre = page.waitForResponse(r => r.url() === origine + CENTRE && r.ok());
          await page.locator('#bouton-notifications').click();
          await centre;
          await page.keyboard.press('Escape');
          const verrou = page.waitForResponse(r => r.url() === origine + VERROU && r.ok());
          if (width === 1440) {
            await page.getByRole('button', { name: 'Centre de contrôle', exact: true }).click();
            await page.getByRole('button', { name: 'Verrouiller le portail' }).click();
          } else await page.keyboard.press('v');
          await verrou;
          await expect(ecran(page)).toBeVisible();
          await expect(ecran(autre)).toBeVisible();
          if (avecEditeur) await expect(accueil(autre)).not.toHaveClass(/(?:^|\s)edition(?:\s|$)/);
          await expect(ecran(page).getByText('2 notifications', { exact: true })).toBeVisible();
          assert.equal((await contexte.request.get(origine + DISPOSITION)).status(), 423);
          assert.equal((await contexte.request.get(origine + ETAT).then(r => r.json())).csrf, initial.csrf);
          await page.keyboard.press('Escape');
          await expect(ecran(page)).toBeVisible();
          const taille = await ecran(page).boundingBox();
          assert.ok(taille.width >= width - 1 && taille.height >= height - 1);
          await page.keyboard.press('Tab');
          assert.ok(await ecran(page).evaluate(d => d.contains(document.activeElement)));

          const lecturesPrivees = [];
          page.on('request', r => {
            if ([origine + DISPOSITION, origine + CENTRE].includes(r.url())) lecturesPrivees.push(r.url());
          });
          await page.reload();
          await expect(ecran(page)).toBeVisible();
          const reprendre = ecran(page).getByRole('button', { name: 'Ouvrir', exact: true });
          await expect(reprendre).toBeFocused();
          await expect(ecran(page).getByText('2 notifications', { exact: true })).toBeVisible();
          assert.deepEqual(lecturesPrivees, []);

          await page.route(origine + OUVRIR, r => {
            const entetes = r.request().headers();
            delete entetes['x-csrf'];
            return r.continue({ headers: entetes });
          }, { times: 1 });
          const refus = page.waitForResponse(r => r.url() === origine + OUVRIR && r.status() === 403);
          await page.keyboard.press('Enter');
          await refus;
          await expect(ecran(page).getByRole('alert')).toHaveText('Impossible d’ouvrir le portail. Réessayez.');
          await expect(reprendre).toBeFocused();
          await expect(ecran(autre)).toBeVisible();
          let retardee, libererDisposition;
          if (avecEditeur) {
            retardee = await contexte.newPage();
            retardee.on('pageerror', e => erreurs.push(e.message));
            await retardee.addInitScript(() => addEventListener('actualiser-verrou', () => { window.signalVerrouRecu = true; }));
            const blocage = new Promise(resolve => { libererDisposition = resolve; });
            await retardee.route(origine + '/api/disposition', async r => { await blocage; await r.continue(); });
            const etatFige = retardee.waitForResponse(r => r.url() === origine + ETAT && r.ok());
            await retardee.goto(origine, { waitUntil: 'domcontentloaded' });
            assert.equal((await (await etatFige).json()).verrouillee, true);
          }
          if (width < 600) {
            // Seul un geste parti de la zone dédiée ouvre : un balayage ailleurs laisse le portail verrouillé.
            const balayer = (cible) => ecran(page).locator(cible).evaluate((d) => {
              d.dispatchEvent(Object.assign(new Event('touchstart', { bubbles: true }), { touches: [{ clientY: 400 }] }));
              d.dispatchEvent(Object.assign(new Event('touchend', { bubbles: true }), { changedTouches: [{ clientY: 250 }] }));
            });
            await balayer('.ev-etat');
            await expect(ecran(page)).toBeVisible();
            await balayer('.ev-aide-toucher');
          } else await page.keyboard.press('Enter');
          await expect(ecran(page)).toHaveCount(0);
          await expect(accueil(page)).toHaveClass(/session-ouverte/);
          await expect(ecran(autre)).toHaveCount(0);
          await expect(accueil(autre)).toHaveClass(/session-ouverte/);
          const ouverte = await contexte.request.get(origine + ETAT).then(r => r.json());
          assert.equal(ouverte.verrouillee, false);
          assert.equal(ouverte.csrf, initial.csrf);
          if (retardee) {
            try { await retardee.waitForFunction(() => window.signalVerrouRecu === true); }
            finally { libererDisposition(); }
            await expect(accueil(retardee)).toHaveClass(/session-ouverte/);
            await expect(ecran(retardee)).toHaveCount(0);
            await retardee.close();

            await autre.locator('#dock [data-systeme="reglages"]').click();
            const reglages = autre.locator('#reglages[open]');
            await reglages.locator('[data-destination="accueil"]').click();
            let ordreAttendu, etiquettesAttendues;
            if (viaPages) {
              await reglages.locator('[data-destination="pages"]').click();
              const reprisePages = reglages.getByRole('button', { name: 'Reprendre les modifications' });
              await expect(reprisePages).toBeVisible();
              const sauvegardes = [];
              const noterSauvegarde = r => {
                if (r.url() === origine + DISPOSITION && r.method() === 'PUT') sauvegardes.push(r.url());
              };
              autre.on('request', noterSauvegarde);
              await autre.keyboard.press('Escape');
              await expect(reglages).toHaveCount(0);
              autre.off('request', noterSauvegarde);
              assert.deepEqual(sauvegardes, [], 'la consultation de Pages n’enregistre rien');
              await autre.locator('#dock [data-systeme="reglages"]').click();
              await reglages.locator('[data-destination="apparence"]').click();
              await reglages.locator('input[name="Choisir une apparence"][value="sombre"]').check();
              await reglages.locator('[data-destination="accueil"]').click();
              const etiquettes = reglages.getByRole('switch', { name: 'Afficher les noms des apps' });
              etiquettesAttendues = !(await etiquettes.isChecked());
              await etiquettes.click();
              assert.equal(await etiquettes.isChecked(), etiquettesAttendues);
              await page.keyboard.press('v');
              await expect(ecran(page)).toBeVisible();
              await expect(ecran(autre)).toBeVisible();
              await reprendre.click();
              await expect(accueil(autre)).toHaveClass(/session-ouverte/);
              await autre.locator('#dock [data-systeme="reglages"]').click();
              await reglages.locator('[data-destination="accueil"]').click();
              await reglages.locator('[data-destination="pages"]').click();
              await reprisePages.click();
              const cartes = reglages.locator('[data-carte-page]');
              const ordre = await cartes.evaluateAll(pages => pages.map(p => p.dataset.cartePage));
              assert.ok(ordre.includes(pageBrouillon));
              await reglages.getByRole('button', { name: 'Reculer la page 1', exact: true }).click();
              ordreAttendu = [ordre[1], ordre[0]];
              assert.deepEqual(await cartes.evaluateAll(pages => pages.slice(0, 2).map(p => p.dataset.cartePage)), ordreAttendu);
              await reglages.getByRole('button', { name: 'Nouvelle page', exact: true }).click();
              assert.ok((await pagesAccueil(autre)).includes(pageBrouillon));
            } else {
              await reglages.getByRole('button', { name: /Modifier l’écran d’accueil/ }).click();
              await expect(autre.locator('#barre [role="status"]')).toHaveText('Modifications reprises.');
              const pagesReprises = await pagesAccueil(autre);
              assert.ok(pagesReprises.includes(pageBrouillon), 'la page exacte du brouillon est revenue');
              await ajouterPage(autre);
              await autre.getByRole('button', { name: 'Annuler la dernière modification' }).click();
              assert.deepEqual(await pagesAccueil(autre), pagesReprises);
            }
            assert.deepEqual(await pagesServeur(), pagesAvant, 'aucune page du brouillon n’a été enregistrée');
            const enregistrement = autre.waitForResponse(r => r.url() === origine + DISPOSITION && r.request().method() === 'PUT');
            await autre.getByRole('button', { name: 'Terminer', exact: true }).click();
            const enregistree = await enregistrement;
            assert.equal(enregistree.status(), 200);
            const dispositionEnvoyee = enregistree.request().postDataJSON();
            const pagesEnvoyees = dispositionEnvoyee.pages.map(p => p.id);
            assert.ok(pagesEnvoyees.includes(pageBrouillon));
            if (ordreAttendu) {
              assert.deepEqual(pagesEnvoyees.slice(0, 2), ordreAttendu);
              assert.equal(dispositionEnvoyee.reglages.apparence, 'clair');
              assert.equal(dispositionEnvoyee.reglages.etiquettes, !etiquettesAttendues);
            }
            await expect(accueil(autre)).not.toHaveClass(/(?:^|\s)edition(?:\s|$)/);
            if (viaPages) {
              await autre.locator('#pages > .page[data-page-id]').first().dispatchEvent('contextmenu', { bubbles: true, button: 2 });
              await autre.getByRole('menuitem', { name: 'Modifier l’écran d’accueil' }).click();
              const conflit = autre.getByRole('dialog', { name: 'Reprendre le brouillon' });
              await expect(conflit).toBeVisible();
              await conflit.getByRole('button', { name: 'Annuler', exact: true }).click();
              await expect(autre.locator('#titre-conflit-brouillon')).toHaveCount(0);
              await autre.locator('#dock [data-systeme="reglages"]').click();
              await expect(reglages).toBeVisible();
              await autre.keyboard.press('Escape');
              await expect(reglages).toHaveCount(0);
              await autre.locator('#cadenas').click();
              await conflit.getByRole('button', { name: 'Garder les valeurs actuelles' }).click();
              await expect(autre.locator('#barre [role="status"]')).toHaveText('Modifications reprises.');
              const secondeSauvegarde = autre.waitForResponse(r => r.url() === origine + DISPOSITION && r.request().method() === 'PUT');
              await autre.getByRole('button', { name: 'Terminer', exact: true }).click();
              const deuxieme = await secondeSauvegarde;
              assert.equal(deuxieme.status(), 200);
              const dispositionRebasee = deuxieme.request().postDataJSON();
              assert.ok(dispositionRebasee.rev > dispositionEnvoyee.rev);
              assert.equal(dispositionRebasee.reglages.apparence, 'clair');
              assert.equal(dispositionRebasee.reglages.etiquettes, etiquettesAttendues);
              await expect(accueil(autre)).not.toHaveClass(/(?:^|\s)edition(?:\s|$)/);
            }

            // Le serveur a émis ce 423 avant la réouverture, mais le navigateur le reçoit après.
            const cheminRetarde = CENTRE + '?retard=1';
            let libererReponse, confirmerReception;
            const reponsePrete = new Promise(resolve => { confirmerReception = resolve; });
            const attenteReponse = new Promise(resolve => { libererReponse = resolve; });
            await page.route(origine + cheminRetarde, async r => {
              const rep = await r.fetch();
              confirmerReception(rep.status());
              await attenteReponse;
              await r.fulfill({ response: rep });
            }, { times: 1 });
            assert.equal((await contexte.request.post(origine + VERROU, { headers: entetes })).status(), 200);
            const lectureRetardee = page.evaluate(async () => {
              const { api } = await import('/app/connexion.js');
              return (await api('prive/notifications/centre?retard=1')).statut;
            });
            let nouvelEtat;
            try {
              assert.equal(await reponsePrete, 423);
              assert.equal((await contexte.request.post(origine + OUVRIR, { headers: entetes })).status(), 200);
              const etatRelu = page.waitForResponse(r => r.url() === origine + ETAT && r.ok());
              await autre.evaluate(async () => (await import('/app/connexion.js')).signalerChangementVerrou());
              assert.equal((await (await etatRelu).json()).verrouillee, false);
              nouvelEtat = page.waitForResponse(r => r.url() === origine + ETAT && r.ok());
            } finally { libererReponse(); }
            assert.equal(await lectureRetardee, 423);
            assert.equal((await (await nouvelEtat).json()).verrouillee, false);
            await expect(accueil(page)).toHaveClass(/session-ouverte/);
            await expect(ecran(page)).toHaveCount(0);
          }

          // Un verrou posé hors de l'interface ne prévient aucun onglet.
          assert.equal((await contexte.request.post(origine + VERROU, { headers: entetes })).status(), 200);
          const retour = await page.evaluate(async () => {
            const { api } = await import('/app/connexion.js');
            return (await api('prive/notifications/centre')).statut;
          });
          assert.equal(retour, 423);
          await expect(ecran(page)).toBeVisible();
          await expect(ecran(autre)).toBeVisible();
          await expect(ecran(page).getByText('2 notifications', { exact: true })).toBeVisible();
          await expect(ecran(autre).getByText('2 notifications', { exact: true })).toBeVisible();
          app.auth.fermer(jeton);
          const expiree = page.waitForResponse(r => r.url() === origine + OUVRIR && r.status() === 401);
          await reprendre.click();
          await expiree;
          await expect(ecran(page)).toHaveCount(0);
          await expect(accueil(page)).not.toHaveClass(/session-ouverte/);
          assert.deepEqual(erreurs, []);
          console.log(moteur, width + '×' + height, colorScheme, '· verrou, rechargement, refus, reprise, 423 et onglets');
        } finally { await contexte.close(); }
      }
    } finally { await navigateur.close(); }
  }
} finally {
  if (app.admin.listening) await new Promise(resolve => { app.admin.close(resolve); app.admin.closeAllConnections(); });
  await app.supervision.arreter();
  await app.arreterModules();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
