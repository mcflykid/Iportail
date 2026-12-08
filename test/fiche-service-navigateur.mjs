// Recette locale avec une installation Playwright existante, hors du portail.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { creerSondesServices } from '../server/prive/sources/supervision-services.js';
import { creerSuiviServices, PAS_SERVICES } from '../server/supervision/services.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Fiche de service', { playwright: true });

const moteur = process.argv[2] ?? 'webkit';
assert.ok(['webkit', 'chromium'].includes(moteur), 'Moteur attendu : webkit ou chromium');
const { expect } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'fiche-service-'));
const images = await mkdtemp(join(tmpdir(), 'fiche-service-captures-'));
const env = { DEV: '1', EXIGER_2FA: '0', SUPERVISION_ACTIVE: '1', SUPERVISION_SERVICES: '["plex"]',
  PLEX_URL: 'https://plex.example' };
const utilisateur = 'recette-service', motDePasse = randomBytes(24).toString('hex');
const widget = 'carte-service-fixture';
const libelle = 'Lectures du cinéma fictif';
const widgetPrive = 'carte-plex-fixture';
const libellePrive = 'Plex de recette';
const cheminFiche = '/admin/api/prive/services-supervises/plex';
let navigateur, application, code;

try {
  const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
  d.reglages.apparence = 'automatique';
  d.reglages.apparenceAuto = { mode: 'systeme' };
  d.reglages.accessibilite = { tailleTexte: 140 };
  // Les connexions entre configurations ne doivent pas chasser l’incident de l’aperçu des trois dernières alertes.
  d.reglages.alertesPortail = { sources: { securite: { autoriser: false } } };
  d.widgets[widget] = { type: 'lecture', label: libelle, config: {} };
  d.widgets[widgetPrive] = { type: 'prive-catalogue', label: libellePrive, config: { service: 'plex' } };
  d.pages = [
    { id: 'recette-service', prive: false, elements: [{ id: widget, type: 'widget', col: 0, lig: 0, w: 4, h: 2 }] },
    { id: 'recette-privee', prive: true, elements: [{ id: widgetPrive, type: 'widget', col: 0, lig: 0, w: 4, h: 2 }] },
  ];
  await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));
  let date = Math.floor(Date.now() / PAS_SERVICES) * PAS_SERVICES - 2 * PAS_SERVICES;
  let statut = 200;
  const appelerHttp = async (url, options) => new Response(null, {
    status: new URL(url).hostname === 'plex.example' && options?.method === 'HEAD' ? statut : 404,
  });
  const suivi = creerSuiviServices({ fichier: join(dossier, 'supervision.sqlite'), horloge: () => date,
    sondes: creerSondesServices({ env, appeler: appelerHttp }), lireSauvegardes: async () => ({}) });
  await suivi.relever();
  const succes = date;
  date += PAS_SERVICES;
  statut = 403;
  await suivi.relever();
  const debutIncident = date;
  date += PAS_SERVICES;
  await suivi.relever();
  application = creerApplication({ dossierDonnees: dossier, env, appelerHttp, horlogeSupervision: () => date,
    journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
  });
  assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);
  application.admin.listen(0, '127.0.0.1');
  await once(application.admin, 'listening');
  const origine = 'http://127.0.0.1:' + application.admin.address().port;
  navigateur = await PLAYWRIGHT[moteur].launch();
  for (const [width, height] of [[1440, 900], [900, 1180], [1024, 768], [390, 844]]) for (const colorScheme of ['light', 'dark']) {
    const tactile = width <= 1024;
    const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: tactile });
    try {
      const page = await contexte.newPage();
      const verifierActualisation = width === 390 && colorScheme === 'dark';
      if (verifierActualisation) await page.clock.install();
      const erreurs = [];
      page.on('pageerror', (erreur) => erreurs.push(erreur.message));
      // La recette du Centre vérifie la feuille de connexion. Ici elle peut fermer
      // le menu de la Fiche service entre le raccourci clavier et son activation.
      await page.route(origine + '/admin/api/prive/securite/nouveautes', route => route.fulfill({ status: 404 }));
      // Garder le même incident fictif pour les formats suivants. Le dernier vérifie la vraie disparition de l’aperçu.
      if (!verifierActualisation) {
        await page.route(origine + '/admin/api/prive/notifications/centre/lire', (route) => route.fulfill({ json: {} }));
      }
      await page.route(/\/(?:api\/widget|admin\/api\/prive)\/lecture$/, route => route.fulfill({ json: { lectures: [{
        titre: 'Une lecture fictive', resolution: '1080p', mode: 'transcodage',
        debit: 4200, etat: 'pause', progression: 40,
      }] } }));
      await page.goto(origine);
      const connexion = await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      })).status, { utilisateur, motDePasse });
      assert.equal(connexion, 200);
      await page.reload();
      await expect(page.locator('body')).toHaveClass(/session-ouverte/);
      const carte = page.locator('#pages [data-type="widget"][data-id="' + widget + '"]');
      await expect(carte).toBeVisible();
      const pastilles = carte.locator('.lec-pastille');
      await expect(pastilles).toHaveText(['1080p', 'Transcodage', '4,2 Mbit/s', 'En pause']);
      assert.ok(await pastilles.evaluateAll((elements) => {
        const lignes = elements.map(element => element.getBoundingClientRect());
        const cadre = elements[0].parentElement.getBoundingClientRect();
        return lignes.every(rect => rect.top === lignes[0].top && rect.right <= cadre.right + 1);
      }), 'les quatre pastilles Plex tiennent sur la même ligne');
      const commande = page.getByRole('menuitem', { name: 'État du service' });
      if (width < 600) {
        const { x, y, width: largeur, height: hauteur } = await carte.boundingBox();
        const geste = { pointerType: 'touch', isPrimary: true, clientX: x + largeur / 2, clientY: y + hauteur / 2 };
        await carte.dispatchEvent('pointerdown', geste);
        await expect(commande).toBeVisible();
        await carte.dispatchEvent('pointerup', geste);
      } else { await carte.focus(); await page.keyboard.press('Shift+F10'); }
      await expect(commande).toBeInViewport();
      if (width < 600) await commande.tap();
      else { await commande.focus(); await page.keyboard.press('Enter'); }
      const fiche = page.getByRole('dialog', { name: 'État du service' });
      const conseil = fiche.getByRole('heading', { name: 'Première vérification' });
      const acces = fiche.getByRole('button', { name: 'Ouvrir les réglages du service' });
      await expect(fiche.getByRole('heading', { name: 'État du service' })).toBeFocused();
      await expect(fiche.getByRole('heading', { name: 'Plex' })).toBeVisible();
      await expect(fiche.getByText('Refusé', { exact: true })).toBeVisible();
      await expect(fiche.getByText(libelle, { exact: true })).toBeVisible();
      await expect(fiche.locator('time').first()).toHaveAttribute('datetime', new Date(succes).toISOString());
      await expect(fiche.locator('time').nth(1)).toHaveAttribute('datetime', new Date(date).toISOString());
      assert.equal(await fiche.evaluate((e) => getComputedStyle(e).colorScheme), colorScheme);
      assert.ok(await fiche.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      // Incidents récents et maintenance : la pose passe par la session, l'origine et le jeton, puis se lève.
      await expect(fiche.getByRole('heading', { name: 'Incidents récents' })).toBeVisible();
      await expect(fiche.locator('.fiche-service-incidents li').first()).toContainText('en cours depuis');
      const maintenance = fiche.getByRole('button', { name: 'Mettre en maintenance' });
      await expect(maintenance).toBeVisible();
      assert.ok((await maintenance.boundingBox()).height >= 43.9);
      if (tactile) await maintenance.tap(); else { await maintenance.focus(); await page.keyboard.press('Enter'); }
      const lever = fiche.getByRole('button', { name: 'Lever la maintenance' });
      await expect(lever).toBeFocused();
      await expect(fiche.getByText('Alertes suspendues jusqu’à')).toBeVisible();
      // La fin de la maintenance est un vrai <time>, et aucune valeur vide n’est écrite en texte (revue du 8/12/2026).
      await expect(fiche.locator('.fiche-service-maintenance p time')).toHaveCount(1);
      const texteFiche = await fiche.innerText();
      assert.doesNotMatch(texteFiche, /undefined|\[object /, 'ni « undefined » ni « [object … » dans la fiche');
      const fermerFiche = fiche.getByRole('button', { name: 'Fermer l’état du service' });
      await expect(fermerFiche).toBeVisible();
      assert.ok((await fermerFiche.boundingBox()).height >= 43.9, 'Fermer : cible de 44 px');
      assert.ok(await fiche.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      await page.screenshot({ animations: 'disabled', path: join(images, width + 'x' + height + '-' + colorScheme + '.png') });
      if (tactile) await lever.tap(); else await page.keyboard.press('Enter');
      await expect(fiche.getByRole('button', { name: 'Mettre en maintenance' })).toBeFocused();
      if (verifierActualisation) {
        date += PAS_SERVICES;
        statut = 200;
        await suivi.relever();
        await page.clock.fastForward(61_000);
        await expect(fiche.getByText('Disponible', { exact: true })).toBeVisible();
        await expect(conseil).toBeHidden();
        await expect(acces).toBeHidden();
        await expect(fiche.locator('time').first()).toHaveAttribute('datetime', new Date(date).toISOString());
      }
      // « Fermer » de la barre ferme la fiche comme Échap et rend le focus à la carte.
      if (tactile) await fiche.getByRole('button', { name: 'Fermer l’état du service' }).tap();
      else await fiche.getByRole('button', { name: 'Fermer l’état du service' }).click();
      await expect(fiche).toHaveCount(0);
      await expect(carte).toBeFocused();
      await page.locator('#bouton-notifications').click();
      const centre = page.locator('#centre-notifications');
      const idAlerte = await centre.locator('[data-notification][aria-haspopup="dialog"]').first().getAttribute('data-notification');
      assert.match(idAlerte, /^\d+$/);
      const alerte = centre.locator(`[data-notification="${idAlerte}"]`);
      const activerAlerte = async () => {
        if (tactile) await alerte.tap();
        else { await alerte.focus(); await page.keyboard.press('Enter'); }
      };
      await activerAlerte();
      await expect(fiche.getByRole('heading', { name: 'État du service' })).toBeFocused();
      const historique = fiche.getByRole('heading', { name: 'Incident', exact: true }).locator('..');
      await expect(historique.locator('time').first()).toHaveAttribute('datetime', new Date(debutIncident).toISOString());
      await expect(historique.getByText('Non confirmée')).toBeVisible();
      if (verifierActualisation) {
        date += PAS_SERVICES;
        await suivi.relever();
        await page.clock.fastForward(61_000);
        await expect(historique.locator('time').last()).toHaveAttribute('datetime', new Date(date).toISOString());

        // Simuler une réponse partielle sur la fiche déjà ouverte depuis l’alerte.
        let etat = 'refuse';
        await page.route(origine + cheminFiche + '?incident=*', async (route) => {
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...await response.json(), etat, cartes: [widget] } });
        });
        await page.clock.fastForward(61_000);
        await expect(conseil).toBeVisible();
        await expect(acces).toBeHidden();
        etat = 'inconnu';
        await page.clock.fastForward(61_000);
        await expect(fiche.getByText('État inconnu', { exact: true })).toBeVisible();
        await expect(conseil).toBeHidden();
        await expect(acces).toBeHidden();
        await expect(alerte).toHaveCount(0);
      } else {
        await expect(conseil).toBeVisible();
        await expect(fiche.getByText('Vérifiez que les accès du service sont encore valides.')).toBeVisible();
        await expect(acces).toBeVisible();
        assert.ok((await acces.boundingBox()).height >= 43.9);
      }
      assert.ok(await fiche.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
      await page.keyboard.press('Escape');
      await expect(fiche).toHaveCount(0);
      if (verifierActualisation) {
        await expect(centre.getByRole('button', { name: 'Tout afficher dans Notifications' })).toBeFocused();
      } else {
        await expect(alerte).toBeFocused();
        await activerAlerte();
        await expect(acces).toBeVisible();
        if (tactile) await acces.tap();
        else {
          const tabulation = moteur === 'webkit' ? 'Alt+Tab' : 'Tab';
          for (let i = 0; i < 5; i++) {
            await page.keyboard.press(tabulation);
            if (await acces.evaluate((bouton) => document.activeElement === bouton)) break;
          }
          await expect(acces).toBeFocused();
          assert.ok(await acces.evaluate((bouton) => bouton.matches(':focus-visible')));
          await page.keyboard.press('Enter');
        }
        await expect(fiche).toHaveCount(0);
        await expect(page.getByRole('dialog', { name: 'Réglages' }).getByRole('heading', { name: libellePrive, exact: true, level: 2 })).toBeVisible();
      }
      assert.deepEqual(erreurs, []);
      console.log(moteur + ' ' + width + '×' + height + ' ' + colorScheme + ' OK');
    } finally { await contexte.close(); }
  }
  application.publique.listen(0, '127.0.0.1');
  await once(application.publique, 'listening');
  const originePublique = 'http://127.0.0.1:' + application.publique.address().port;
  const pagePublique = await navigateur.newPage();
  await pagePublique.goto(originePublique);
  const cartePublique = pagePublique.locator('#pages [data-type="widget"][data-id="' + widget + '"]');
  await expect(cartePublique).toBeVisible();
  await cartePublique.focus();
  await pagePublique.keyboard.press('Shift+F10');
  await expect(pagePublique.getByRole('menuitem', { name: 'État du service' })).toHaveCount(0);
  await expect(pagePublique.getByText('Première vérification', { exact: true })).toHaveCount(0);
  await expect(pagePublique.getByRole('button', { name: 'Ouvrir les réglages du service', includeHidden: true })).toHaveCount(0);
  assert.equal((await pagePublique.request.get(originePublique + cheminFiche)).status(), 404);
  console.log(moteur + ' rôle public OK');
  console.log('Captures : ' + images);
} finally {
  await navigateur?.close();
  for (const serveur of [application?.admin, application?.publique]) if (serveur?.listening) {
    const fin = once(serveur, 'close');
    serveur.closeAllConnections();
    serveur.close();
    await fin;
  }
  await application?.supervision.arreter();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
