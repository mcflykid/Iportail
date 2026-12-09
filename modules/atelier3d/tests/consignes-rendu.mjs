// Recette locale des consignes : chauffe (#213) et ventilation (#214). PLAYWRIGHT_MODULE pointe vers une installation Playwright, MOTEUR=webkit
// pour Safari. Le portail réel sert l’interface ; les réponses de l’Atelier sont fictives et aucun ordre n’est émis.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';

// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: { chromium, webkit } } = await exigerNavigateur('Consignes de l’Atelier', { playwright: true });
const navigateur = await (process.env.MOTEUR === 'webkit' ? webkit : chromium).launch();
const dossierDonnees = await mkdtemp(join(tmpdir(), 'atelier3d-chauffe-'));
const app = creerApplication({ dossierDonnees, modulesActifs: ['atelier3d'], role: 'tout', env: { DEV: '1' }, journal() {} });
const session = app.auth.creerSession();
const id = 'a'.repeat(32);
// Captures facultatives, hors du dépôt : ATELIER3D_CAPTURES=/chemin/temporaire.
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
        let commandesActives = true, prevolRefuse = true, retard = null, enImpression = false;
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin === origine) return route.continue();
          sorties.push(url.hostname || url.protocol);
          return route.abort();
        });
        await page.route('**/recette-chauffe', route => route.fulfill({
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
            etat: 'disponible', commandes_actives: commandesActives, imprimante: id,
            imprimantes: [{ id, nom: 'Kobra S1 fictive' }], version: '0.2.33', ace: { boitiers: [] },
            machine: { statut: mesure(enImpression ? 'en_cours' : 'au_repos'), buse_c: mesure(24), plateau_c: mesure(22), ventilateur_piece_pct: mesure(0),
              eclairage: mesure('eteint'), ...(enImpression && { mode_vitesse_libelle: mesure('Standard') }) },
            // Seule la buse annonce ses bornes : le plateau reste « limite inconnue », sans valeur inventée.
            limites_chauffe: { repos: { target_nozzle_temp: [0, 260] }, impression: {} },
            // Seul le ventilateur de pièce est relevé : les deux autres ne sont pas proposés.
            limites_ventilation: { repos: { fan_speed_pct: [0, 100] }, impression: {} },
            limites_eclairage: { repos: { light_status: [0, 1] }, impression: { light_status: [0, 1] } },
            // Le projet n’annonce que Silencieux (0) et Sport (2) : Standard n’est pas proposé.
            limites_vitesse: { repos: {}, impression: enImpression ? { print_speed_mode: [0, 2] } : {} },
            modes_vitesse: enImpression ? [{ valeur: 0, libelle: 'Silencieux' }, { valeur: 2, libelle: 'Sport' }] : [],
          } });
          if (requete.method() === 'GET') return route.fulfill({ json: action === 'commandes/journal' ? { journal: [] } : {} });
          assert.equal(requete.headers()['x-csrf'], csrf);
          const corps = requete.postDataJSON();
          ecritures.push([action, corps]);
          if (action === 'commandes/chauffer/preparer') {
            assert.deepEqual(corps, { reference: { cible: 'buse', valeur: 210 } });
            // Premier essai : l’interrupteur serveur est coupé, le portail répond 403.
            if (prevolRefuse) { prevolRefuse = false; return route.fulfill({ status: 403, json: { ok: false } }); }
            if (retard) await retard;
            return route.fulfill({ json: { jeton: 'd'.repeat(32), imprimante: id } });
          }
          if (action === 'commandes/ventiler/preparer') {
            assert.deepEqual(corps, { reference: { cible: 'piece', valeur: 40 } });
            return route.fulfill({ json: { jeton: 'e'.repeat(32), imprimante: id } });
          }
          if (action === 'commandes/eclairer/preparer') {
            assert.deepEqual(corps, { reference: { cible: 'lumiere', valeur: 1 } });
            return route.fulfill({ json: { jeton: 'f'.repeat(32), imprimante: id } });
          }
          if (action === 'commandes/regler-vitesse/preparer') {
            assert.deepEqual(corps, { reference: { cible: 'mode', valeur: 2 } });
            return route.fulfill({ json: { jeton: '9'.repeat(32), imprimante: id } });
          }
          if (action === 'commandes/confirmer') {
            if (corps.jeton === '9'.repeat(32)) assert.deepEqual(corps, { jeton: '9'.repeat(32), saisie: 'VITESSE' });
            else if (corps.jeton === 'f'.repeat(32)) assert.deepEqual(corps, { jeton: 'f'.repeat(32), saisie: 'ÉCLAIRER' });
            else if (corps.jeton === 'e'.repeat(32)) assert.deepEqual(corps, { jeton: 'e'.repeat(32), saisie: 'VENTILER' });
            else assert.deepEqual(corps, { jeton: 'd'.repeat(32), saisie: 'CHAUFFER' });
            return route.fulfill({ json: { resultat: 'acceptee' } });
          }
          return route.fulfill({ status: 403, json: { ok: false } });
        });
        await page.goto(origine + '/recette-chauffe');
        await page.evaluate(async ({ csrf, versionWeb }) => {
          const { setCsrf } = await import('/app/connexion.js' + versionWeb);
          setCsrf(csrf);
          const source = document.querySelector('#ouvrir');
          const { ouvrirApp } = await import('/app/modules/atelier3d/atelier3d.js' + versionWeb);
          source.addEventListener('click', () => ouvrirApp({ source, autorise: () => true }));
        }, { csrf, versionWeb });
        await page.getByRole('button', { name: 'Ouvrir', exact: true }).click();

        // Les réglages de la Kobra sont rangés dans la feuille « Commandes », ouverte depuis la carte de l’imprimante.
        const ouvrirCommandes = page.locator('section[aria-labelledby="atelier3d-kobra"]').getByRole('button', { name: /^Commandes/ });
        await ouvrirCommandes.click();
        const carte = page.getByRole('dialog', { name: 'Commandes de l’imprimante' });
        const chauffe = carte.getByRole('button', { name: 'Chauffe de la buse et du plateau', exact: true });
        await chauffe.waitFor();
        assert.equal(await chauffe.getAttribute('title'), 'Chauffe de la buse et du plateau');
        const [l, h] = await chauffe.evaluate(n => [n.offsetWidth, n.offsetHeight]);
        assert.ok(l >= 44 && h >= 44, `bouton Chauffe de 44 px au moins : ${l} × ${h}`);
        const reglages = carte.locator('.atelier3d-reglages-machine');
        assert.deepEqual(await reglages.locator('button').allTextContents(), ['Chauffe', 'Ventilation', 'Éclairage', 'Vitesse']);
        assert.deepEqual(await reglages.evaluate(n => ['y', 'x'].map(axe =>
          new Set([...n.children].map(b => Math.round(b.getBoundingClientRect()[axe]))).size)), [2, 2], 'réglages en grille 2 × 2');

        await chauffe.click();
        const feuille = page.getByRole('dialog', { name: 'Chauffe', exact: true });
        await feuille.waitFor();
        await feuille.getByText(/limites annoncées par l’imprimante au repos/).waitFor();
        const buse = feuille.getByLabel('Buse (°C)');
        const plateau = feuille.getByLabel('Plateau (°C)');
        const prechaufferBuse = feuille.getByRole('button', { name: 'Préchauffer la buse', exact: true });
        assert.equal(await plateau.isDisabled(), true);
        assert.equal(await plateau.getAttribute('placeholder'), 'Limite inconnue');
        assert.equal(await feuille.getByRole('button', { name: 'Préchauffer le plateau', exact: true }).isDisabled(), true);
        assert.deepEqual([await buse.getAttribute('min'), await buse.getAttribute('max')], ['0', '260']);
        await buse.fill('300');
        assert.equal(await prechaufferBuse.isDisabled(), true, 'au-delà de la limite annoncée');
        await buse.fill('210');
        assert.equal(await prechaufferBuse.isDisabled(), false);
        assert.equal(await feuille.evaluate(n => n.scrollWidth <= n.clientWidth), true, 'aucun débordement de la feuille');
        const mise = await feuille.evaluate(n => ({
          entete: new Set([...n.querySelector('header').children].map(e => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); })).size,
          champs: [...n.querySelectorAll('input')].map(e => e.offsetHeight),
        }));
        assert.equal(mise.entete, 1, 'titre et « Terminé » sur une ligne');
        assert.ok(mise.champs.every(h => h >= 44), `champs de 44 px au moins : ${mise.champs}`);
        const nomCapture = `${process.env.MOTEUR ?? 'chromium'}-${width}-${colorScheme}`;
        if (captures) await page.screenshot({ path: join(captures, `feuille-${nomCapture}.png`) });

        await prechaufferBuse.click();
        await feuille.getByText('Chauffe indisponible. Actualisez le suivi ou vérifiez les limites annoncées.', { exact: true }).waitFor();
        assert.equal(await feuille.isVisible(), true, 'le refus 403 reste dans la feuille');
        assert.deepEqual(ecritures.map(([a]) => a), ['commandes/chauffer/preparer']);

        await prechaufferBuse.click();
        const confirmation = page.getByRole('dialog', { name: 'Préchauffer ?' });
        await confirmation.getByText('Kobra S1 fictive · Buse · 210 °C au repos', { exact: true }).waitFor();
        assert.equal(await feuille.isVisible(), false, 'la feuille cède la place à la confirmation');
        const valider = confirmation.getByRole('button', { name: 'Préchauffer', exact: true });
        assert.equal(await valider.isDisabled(), true);
        if (captures) await page.screenshot({ path: join(captures, `confirmation-${nomCapture}.png`) });
        await confirmation.getByRole('button', { name: 'Annuler', exact: true }).click();
        await confirmation.waitFor({ state: 'hidden' });
        assert.equal(await chauffe.evaluate(n => n === document.activeElement), true, 'focus rendu au bouton Chauffe');
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, 0, 'annuler n’envoie rien');

        await chauffe.click();
        await prechaufferBuse.click();
        await confirmation.getByLabel(/Saisissez « CHAUFFER »/).fill('chauffer');
        assert.equal(await valider.isDisabled(), true, 'saisie exacte exigée');
        await confirmation.getByLabel(/Saisissez « CHAUFFER »/).fill('CHAUFFER');
        await valider.click();
        await feuille.getByText('Demande de chauffe reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, 1);
        await feuille.getByRole('button', { name: 'Terminé', exact: true }).click();
        await feuille.waitFor({ state: 'hidden' });
        assert.equal(await chauffe.evaluate(n => n === document.activeElement), true, 'Terminé rend le focus');

        // Prévol lent puis « Terminé » : la réponse tardive n’ouvre aucune confirmation.
        let liberer;
        retard = new Promise(ok => { liberer = ok; });
        await chauffe.click();
        await prechaufferBuse.click();
        await feuille.getByText('Vérification des limites annoncées…', { exact: true }).waitFor();
        await feuille.getByRole('button', { name: 'Terminé', exact: true }).click();
        await feuille.waitFor({ state: 'hidden' });
        const prevols = ecritures.length;
        liberer();
        retard = null;
        await page.waitForTimeout(400);
        assert.equal(ecritures.length, prevols, 'aucune nouvelle requête après la fermeture');
        assert.equal(await page.getByRole('dialog', { name: 'Préchauffer ?' }).count(), 0, 'pas de confirmation après la fermeture');
        assert.equal(await page.locator('dialog[open]').count(), 2, 'seules la fenêtre de l’Atelier et la feuille Commandes restent ouvertes');


        // Ventilation : seul le ventilateur relevé est proposé, saisie VENTILER.
        const ventilation = carte.getByRole('button', { name: 'Ventilation de la pièce, auxiliaire et du caisson', exact: true });
        const [lv, hv] = await ventilation.evaluate(n => [n.offsetWidth, n.offsetHeight]);
        assert.ok(lv >= 44 && hv >= 44, `bouton Ventilation de 44 px au moins : ${lv} × ${hv}`);
        await ventilation.click();
        const feuilleVentilation = page.getByRole('dialog', { name: 'Ventilation', exact: true });
        await feuilleVentilation.waitFor();
        assert.deepEqual(await feuilleVentilation.locator('label:visible').allTextContents(), ['Ventilateur de pièce (%)']);
        const piece = feuilleVentilation.getByLabel('Ventilateur de pièce (%)');
        const reglerPiece = feuilleVentilation.getByRole('button', { name: 'Régler le ventilateur de pièce', exact: true });
        await piece.fill('101');
        assert.equal(await reglerPiece.isDisabled(), true, 'au-delà de 100 %');
        await piece.fill('40');
        await reglerPiece.click();
        const confirmationVentilation = page.getByRole('dialog', { name: 'Régler la ventilation ?' });
        await confirmationVentilation.getByText('Kobra S1 fictive · Ventilateur de pièce · 40 % au repos', { exact: true }).waitFor();
        await confirmationVentilation.getByLabel(/Saisissez « VENTILER »/).fill('VENTILER');
        await confirmationVentilation.getByRole('button', { name: 'Régler la ventilation', exact: true }).click();
        await feuilleVentilation.getByText('Demande de ventilation reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, 2);
        await feuilleVentilation.getByRole('button', { name: 'Terminé', exact: true }).click();
        assert.equal(await ventilation.evaluate(n => n === document.activeElement), true, 'Terminé rend le focus à Ventilation');

        // Éclairage : deux boutons à valeur fixe, état relevé affiché, saisie ÉCLAIRER.
        const eclairage = carte.getByRole('button', { name: 'Éclairage de l’enceinte', exact: true });
        await eclairage.click();
        const feuilleEclairage = page.getByRole('dialog', { name: 'Éclairage', exact: true });
        await feuilleEclairage.getByText('État relevé : éteint.', { exact: true }).waitFor();
        assert.equal(await feuilleEclairage.locator('input').count(), 0, 'aucun champ numérique pour un interrupteur');
        const allumer = feuilleEclairage.getByRole('button', { name: 'Allumer l’éclairage', exact: true });
        const eteindre = feuilleEclairage.getByRole('button', { name: 'Éteindre l’éclairage', exact: true });
        for (const bouton of [allumer, eteindre]) {
          const [lb, hb] = await bouton.evaluate(n => [n.offsetWidth, n.offsetHeight]);
          assert.ok(lb >= 44 && hb >= 44, `bouton d’éclairage de 44 px au moins : ${lb} × ${hb}`);
          assert.equal(await bouton.isDisabled(), false);
        }
        assert.equal(await feuilleEclairage.evaluate(n => n.scrollWidth <= n.clientWidth), true, 'aucun débordement de la feuille Éclairage');
        if (captures) await page.screenshot({ path: join(captures, `eclairage-${nomCapture}.png`) });
        await allumer.click();
        const confirmationEclairage = page.getByRole('dialog', { name: 'Changer l’éclairage ?' });
        await confirmationEclairage.getByText('Kobra S1 fictive · Éclairage · allumé au repos', { exact: true }).waitFor();
        const validerEclairage = confirmationEclairage.getByRole('button', { name: 'Changer l’éclairage', exact: true });
        await confirmationEclairage.getByLabel(/Saisissez « ÉCLAIRER »/).fill('ECLAIRER');
        assert.equal(await validerEclairage.isDisabled(), true, 'saisie exacte avec accent');
        await confirmationEclairage.getByLabel(/Saisissez « ÉCLAIRER »/).fill('ÉCLAIRER');
        await validerEclairage.click();
        await feuilleEclairage.getByText('Demande d’éclairage reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, 3);
        await feuilleEclairage.getByRole('button', { name: 'Terminé', exact: true }).click();
        assert.equal(await eclairage.evaluate(n => n === document.activeElement), true, 'Terminé rend le focus à Éclairage');

        // Vitesse : refusée au repos, puis seuls les modes annoncés par le projet en cours, saisie VITESSE.
        // Vitesse : dans la même feuille, sous les relevés de « Ventilation et vitesse ».
        await carte.getByRole('region', { name: 'Ventilation et vitesse' }).getByText('Ventilateur de pièce', { exact: true }).waitFor();
        const vitesse = carte.getByRole('button', { name: 'Mode de vitesse de l’impression', exact: true });
        const [lv2, hv2] = await vitesse.evaluate(n => [n.offsetWidth, n.offsetHeight]);
        assert.ok(lv2 >= 44 && hv2 >= 44, `bouton Vitesse de 44 px au moins : ${lv2} × ${hv2}`);
        await vitesse.click();
        const feuilleVitesse = page.getByRole('dialog', { name: 'Vitesse', exact: true });
        await feuilleVitesse.getByText('La vitesse se règle seulement pendant une impression.', { exact: true }).waitFor();
        assert.equal(await feuilleVitesse.locator('button:visible').count(), 1, 'au repos, seul « Terminé » est proposé');
        await feuilleVitesse.getByRole('button', { name: 'Terminé', exact: true }).click();
        enImpression = true;
        // La feuille Commandes est modale : elle se ferme avant l’actualisation, puis se rouvre.
        await carte.getByRole('button', { name: 'Terminé', exact: true }).click();
        assert.equal(await ouvrirCommandes.evaluate(n => n === document.activeElement), true, 'Terminé rend le focus à Commandes');
        await page.locator('.atelier3d-entete').getByRole('button', { name: 'Actualiser', exact: true }).click();
        await ouvrirCommandes.click();
        await vitesse.click();
        await feuilleVitesse.getByText('Modes annoncés par le projet en cours.', { exact: true }).waitFor();
        await feuilleVitesse.getByText('État relevé : standard.', { exact: true }).waitFor();
        assert.deepEqual(await feuilleVitesse.locator('.atelier3d-actions button:visible').allTextContents(), ['Mode silencieux', 'Mode sport']);
        assert.equal(await feuilleVitesse.evaluate(n => n.scrollWidth <= n.clientWidth), true, 'aucun débordement de la feuille Vitesse');
        if (captures) await page.screenshot({ path: join(captures, `vitesse-${nomCapture}.png`) });
        await feuilleVitesse.getByRole('button', { name: 'Mode sport', exact: true }).click();
        const confirmationVitesse = page.getByRole('dialog', { name: 'Changer la vitesse ?' });
        await confirmationVitesse.getByText('Kobra S1 fictive · Mode de vitesse · sport pendant l’impression', { exact: true }).waitFor();
        await confirmationVitesse.getByLabel(/Saisissez « VITESSE »/).fill('VITESSE');
        await confirmationVitesse.getByRole('button', { name: 'Changer la vitesse', exact: true }).click();
        await feuilleVitesse.getByText('Demande de changement de vitesse reçue par Anycubic.', { exact: true }).waitFor();
        assert.equal(ecritures.filter(([a]) => a === 'commandes/confirmer').length, 4);
        await feuilleVitesse.getByRole('button', { name: 'Terminé', exact: true }).click();
        assert.equal(await vitesse.evaluate(n => n === document.activeElement), true, 'Terminé rend le focus à Vitesse');
        enImpression = false;

        // Interrupteur serveur coupé : aucun bouton de réglage.
        commandesActives = false;
        await carte.getByRole('button', { name: 'Terminé', exact: true }).click();
        await page.locator('.atelier3d-entete').getByRole('button', { name: 'Actualiser', exact: true }).click();
        await ouvrirCommandes.click();
        await chauffe.waitFor({ state: 'hidden' });
        await ventilation.waitFor({ state: 'hidden' });
        await eclairage.waitFor({ state: 'hidden' });
        await vitesse.waitFor({ state: 'hidden' });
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
